export interface AudioEngineCallbacks {
  onTimeUpdate?: (currentTime: number) => void
  onDurationChange?: (duration: number) => void
  onPlay?: () => void
  onPause?: () => void
  onEnded?: () => void
  onCrossfadeTrigger?: (fadeDurationSec: number) => void
  onError?: (message: string) => void
}

export interface TransitionOptions {
  autoPlay?: boolean
  fadeDurationSec?: number
  lufs?: number | null
}

export type DeckId = 'A' | 'B'

export interface AudioEffectDebugNodes {
  audioCtx: AudioContext | null
  sourceNode: MediaElementAudioSourceNode | null
  effectsBusNode: GainNode | null
  dryGainNode: GainNode | null
  convolverNode: ConvolverNode | null
  wetGainNode: GainNode | null
  compressorNode: DynamicsCompressorNode | null
  masterGainNode: GainNode | null
  preservesPitch: boolean
  playbackRate: number
  activeDeckId: DeckId
  deckAGain: number
  deckBGain: number
  deckAPreservesPitch: boolean
  deckBPreservesPitch: boolean
  deckARate: number
  deckBRate: number
  hasDeckASource: boolean
  hasDeckBSource: boolean
}

interface ExtendedAudioElement extends HTMLAudioElement {
  mozPreservesPitch?: boolean
  webkitPreservesPitch?: boolean
}

interface DeckSlot {
  id: DeckId
  audio: HTMLAudioElement
  sourceNode: MediaElementAudioSourceNode | null
  gainNode: GainNode | null
  src: string | null
  lufs: number | null
  pendingSeek: number | null
  isSeeking: boolean
  seekTarget: number | null
  seekLockUntil: number
  seekRetriesLeft: number
  crossfadeTriggered: boolean
  stopTimer: ReturnType<typeof setTimeout> | null
}

const TARGET_LUFS = -14.0
const MIN_GAIN_DB = -18
const MAX_GAIN_DB = 6 // ~1.995x max boost to prevent overloading quiet tracks

export function computeNormalizationGain(
  lufs: number | null | undefined,
  enabled: boolean
): number {
  if (!enabled || lufs == null || !Number.isFinite(lufs)) return 1.0
  if (lufs <= -60 || lufs >= 5) return 1.0
  const deltaDb = Math.max(MIN_GAIN_DB, Math.min(MAX_GAIN_DB, TARGET_LUFS - lufs))
  return Math.pow(10, deltaDb / 20)
}

function isSecondaryWindow(): boolean {
  if (typeof window === 'undefined' || !window.location?.search) return false
  try {
    const mode = new URLSearchParams(window.location.search).get('mode')
    return mode === 'widget' || mode === 'screensaver'
  } catch {
    return false
  }
}

/**
 * Dual-Deck singleton audio engine based on HTML5 Audio + Web Audio API.
 * Deck A & Deck B each own an HTMLAudioElement + MediaElementAudioSourceNode + individual GainNode,
 * converging into a shared effects bus:
 *   DeckA Gain ┐
 *              ├-> EffectsBus -> DryGain + (ConvolverNode -> WetGain) -> Compressor -> MasterGain -> Analyser -> Destination
 *   DeckB Gain ┘
 * Supports speed-aware automatic Crossfade, 150ms manual micro-crossfade, and -14 LUFS loudness normalization.
 */
class AudioEngine {
  private decks: Record<DeckId, DeckSlot> | null = null
  private activeDeckId: DeckId = 'A'
  private audioCtx: AudioContext | null = null
  private effectsBusNode: GainNode | null = null
  private vocalOutNode: GainNode | null = null
  private vocalNormalGainNode: GainNode | null = null
  private vocalMinusGainNode: GainNode | null = null
  private eqFilters: BiquadFilterNode[] = []
  private eqGains: number[] = [0, 0, 0, 0, 0]
  private dryGainNode: GainNode | null = null
  private convolverNode: ConvolverNode | null = null
  private convolverConnected = false
  private wetGainNode: GainNode | null = null
  private compressorNode: DynamicsCompressorNode | null = null
  private spatialPannerNode: StereoPannerNode | null = null
  private spatialLfoNode: OscillatorNode | null = null
  private spatialLfoDepth: GainNode | null = null
  private gainNode: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private bassBuffer: Uint8Array<ArrayBuffer> | null = null
  private callbacks: AudioEngineCallbacks = {}
  private lastTimeEmitAt = 0

  private volume = 0.75
  private masterFadeFactor = 1.0
  private muted = false
  private playbackRate = 1.0
  private reverbPercent = 0
  private spatial8D = false
  private vocalRemoval = 0
  private loudnessNormalization = true
  private crossfadeSeconds = 4
  private rateRampRafId = 0
  private crossfadeTimer: ReturnType<typeof setInterval> | null = null
  private isCrossfading = false
  private crossfadeEndAt = 0

  private applyPitchPreservation(audio: HTMLAudioElement): void {
    const ext = audio as ExtendedAudioElement
    if ('preservesPitch' in ext) ext.preservesPitch = false
    if ('mozPreservesPitch' in ext) ext.mozPreservesPitch = false
    if ('webkitPreservesPitch' in ext) ext.webkitPreservesPitch = false
    audio.defaultPlaybackRate = this.playbackRate
  }

  private cancelRateRamp(): void {
    if (this.rateRampRafId && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.rateRampRafId)
      this.rateRampRafId = 0
    }
  }

  private startCrossfadeMonitor(): void {
    if (this.crossfadeTimer) return
    this.crossfadeTimer = setInterval(() => {
      this.checkAutoCrossfade()
    }, 100)
  }

  private stopCrossfadeMonitor(): void {
    if (this.crossfadeTimer) {
      clearInterval(this.crossfadeTimer)
      this.crossfadeTimer = null
    }
  }

  private createWarmReverbIR(ctx: BaseAudioContext, durationSec = 2.8): AudioBuffer {
    const sampleRate = ctx.sampleRate
    const length = Math.max(1, Math.round(sampleRate * durationSec))
    const buffer = ctx.createBuffer(2, length, sampleRate)
    const fadeInSamples = Math.max(1, Math.round(sampleRate * 0.015))

    let energySum = 0
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch)
      let seed = ch === 0 ? 0x13579bdf : 0x2468ace1
      const nextRand = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return (seed / 0xffffffff) * 2 - 1
      }

      let lp1 = 0
      let lp2 = 0
      for (let i = 0; i < length; i++) {
        const normT = i / length
        const t = i / sampleRate
        const fadeIn = i < fadeInSamples ? i / fadeInSamples : 1
        const decay = Math.exp((-3.4 * t) / durationSec) * Math.pow(1 - normT, 1.4)
        const white = nextRand()

        const alpha = 0.32 - 0.22 * normT
        lp1 += alpha * (white - lp1)
        lp2 += alpha * (lp1 - lp2)

        const sample = lp2 * fadeIn * decay
        data[i] = sample
        energySum += sample * sample
      }
    }

    // Per-channel L2 energy norm keeps convolution gain ~0 dB regardless of IR length/sample rate
    const l2Norm = Math.sqrt(energySum / 2)
    if (l2Norm > 1e-6) {
      const targetL2 = 0.85
      const normGain = targetL2 / l2Norm
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch)
        for (let i = 0; i < length; i++) {
          data[i] *= normGain
        }
      }
    }

    return buffer
  }

  public buildWarmReverbIR(ctx: BaseAudioContext, durationSec = 2.8): AudioBuffer {
    return this.createWarmReverbIR(ctx, durationSec)
  }

  private createDeckSlot(id: DeckId): DeckSlot {
    const audio = new Audio()
    audio.preload = 'auto'
    audio.crossOrigin = 'anonymous'
    audio.volume = this.muted ? 0 : this.volume
    this.applyPitchPreservation(audio)
    audio.playbackRate = this.playbackRate

    const slot: DeckSlot = {
      id,
      audio,
      sourceNode: null,
      gainNode: null,
      src: null,
      lufs: null,
      pendingSeek: null,
      isSeeking: false,
      seekTarget: null,
      seekLockUntil: 0,
      seekRetriesLeft: 0,
      crossfadeTriggered: false,
      stopTimer: null
    }

    audio.addEventListener('timeupdate', () => {
      if (slot.id !== this.activeDeckId) return
      if (audio.seeking || (slot.isSeeking && performance.now() < slot.seekLockUntil)) {
        return
      }
      const now = performance.now()
      if (now - this.lastTimeEmitAt >= 200) {
        this.lastTimeEmitAt = now
        this.callbacks.onTimeUpdate?.(audio.currentTime || 0)
      }
      this.checkAutoCrossfade()
    })

    audio.addEventListener('seeked', () => {
      if (slot.id !== this.activeDeckId) return
      const actual = audio.currentTime || 0
      if (
        slot.seekTarget !== null &&
        slot.seekRetriesLeft > 0 &&
        Math.abs(actual - slot.seekTarget) > 2.0
      ) {
        slot.seekRetriesLeft -= 1
        slot.seekLockUntil = performance.now() + 600
        try {
          audio.currentTime = slot.seekTarget
          return
        } catch {
          // Fall through and release seek lock
        }
      }
      slot.isSeeking = false
      slot.seekTarget = null
      slot.seekLockUntil = 0
      slot.seekRetriesLeft = 0
      this.callbacks.onTimeUpdate?.(actual)
      this.resetCrossfadeFlagIfBeforeZone(slot)
    })

    audio.addEventListener('loadedmetadata', () => {
      this.applyPitchPreservation(audio)
      audio.playbackRate = this.playbackRate
      if (slot.id !== this.activeDeckId) return
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        this.callbacks.onDurationChange?.(audio.duration)
      }
      if (slot.pendingSeek !== null) {
        const target = slot.pendingSeek
        slot.pendingSeek = null
        this.seek(target)
      }
    })

    audio.addEventListener('durationchange', () => {
      if (slot.id !== this.activeDeckId) return
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        this.callbacks.onDurationChange?.(audio.duration)
      }
    })

    audio.addEventListener('play', () => {
      if (slot.id !== this.activeDeckId) return
      this.startCrossfadeMonitor()
      this.callbacks.onPlay?.()
    })

    audio.addEventListener('pause', () => {
      if (slot.id !== this.activeDeckId) return
      this.stopCrossfadeMonitor()
      this.callbacks.onPause?.()
    })

    audio.addEventListener('ended', () => {
      if (slot.id !== this.activeDeckId) return
      this.stopCrossfadeMonitor()
      if (!slot.crossfadeTriggered) {
        this.callbacks.onEnded?.()
      }
    })

    audio.addEventListener('error', () => {
      if (slot.id !== this.activeDeckId) return
      const code = audio.error?.code
      const message =
        code === 4
          ? 'Формат аудио не поддерживается или файл недоступен'
          : 'Не удалось воспроизвести аудио'
      this.callbacks.onError?.(message)
    })

    return slot
  }

  private ensureDecks(): Record<DeckId, DeckSlot> | null {
    if (isSecondaryWindow()) return null
    if (this.decks) return this.decks
    if (typeof Audio === 'undefined') return null

    this.decks = {
      A: this.createDeckSlot('A'),
      B: this.createDeckSlot('B')
    }
    return this.decks
  }

  private getActiveDeck(): DeckSlot | null {
    const decks = this.ensureDecks()
    return decks ? decks[this.activeDeckId] : null
  }

  private getStandbyDeck(): DeckSlot | null {
    const decks = this.ensureDecks()
    return decks ? decks[this.activeDeckId === 'A' ? 'B' : 'A'] : null
  }

  private clearDeckStopTimer(deck: DeckSlot): void {
    if (deck.stopTimer) {
      clearTimeout(deck.stopTimer)
      deck.stopTimer = null
    }
  }

  private stopDeckImmediate(deck: DeckSlot): void {
    this.clearDeckStopTimer(deck)
    deck.audio.pause()
    deck.crossfadeTriggered = false
    deck.pendingSeek = null
    deck.isSeeking = false
    deck.seekTarget = null
    deck.seekLockUntil = 0
    deck.seekRetriesLeft = 0
    try {
      deck.audio.currentTime = 0
    } catch {
      // Ignore if media not ready
    }
    if (deck.gainNode && this.audioCtx) {
      const now = this.audioCtx.currentTime
      deck.gainNode.gain.cancelScheduledValues(now)
      deck.gainNode.gain.setValueAtTime(0, now)
    }
  }

  private ensureWebAudioGraph(): void {
    if (isSecondaryWindow()) return
    const decks = this.ensureDecks()
    if (!decks || this.audioCtx) return

    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined
    if (!AudioCtxCtor) return

    try {
      const ctx = new AudioCtxCtor({ latencyHint: 'playback' })
      const effectsBus = ctx.createGain()
      const dryGain = ctx.createGain()
      const convolver = ctx.createConvolver()
      const wetGain = ctx.createGain()
      const compressor = ctx.createDynamicsCompressor()
      const spatialPanner = ctx.createStereoPanner()
      const spatialLfo = ctx.createOscillator()
      const spatialLfoDepth = ctx.createGain()
      const masterGain = ctx.createGain()
      const analyser = ctx.createAnalyser()

      effectsBus.gain.value = 1.0
      convolver.normalize = false
      convolver.buffer = this.createWarmReverbIR(ctx, 2.8)

      compressor.threshold.value = -2
      compressor.knee.value = 6
      compressor.ratio.value = 12
      compressor.attack.value = 0.003
      compressor.release.value = 0.15

      spatialPanner.pan.value = 0
      spatialLfo.type = 'sine'
      spatialLfo.frequency.value = 0.14
      spatialLfoDepth.gain.value = this.spatial8D ? 0.82 : 0
      spatialLfo.connect(spatialLfoDepth)
      spatialLfoDepth.connect(spatialPanner.pan)
      spatialLfo.start()

      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.82
      masterGain.gain.value = this.muted ? 0 : this.volume

      // Build 5-band graphic equalizer chain (60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz)
      const eqSpecs: Array<{ freq: number; type: BiquadFilterType; q?: number }> = [
        { freq: 60, type: 'lowshelf' },
        { freq: 230, type: 'peaking', q: 1.1 },
        { freq: 910, type: 'peaking', q: 1.1 },
        { freq: 3600, type: 'peaking', q: 1.1 },
        { freq: 14000, type: 'highshelf' }
      ]
      const eqFilters = eqSpecs.map((spec, idx) => {
        const f = ctx.createBiquadFilter()
        f.type = spec.type
        f.frequency.value = spec.freq
        if (spec.q) f.Q.value = spec.q
        f.gain.value = this.eqGains[idx] ?? 0
        return f
      })
      for (let i = 0; i < eqFilters.length - 1; i++) {
        eqFilters[i].connect(eqFilters[i + 1])
      }
      eqFilters[eqFilters.length - 1].connect(effectsBus)

      // Connect both decks into the EQ input -> shared effects bus (createMediaElementSource called ONCE per deck!)
      for (const id of ['A', 'B'] as const) {
        const deck = decks[id]
        const source = ctx.createMediaElementSource(deck.audio)
        const deckGain = ctx.createGain()
        deckGain.gain.value =
          id === this.activeDeckId
            ? computeNormalizationGain(deck.lufs, this.loudnessNormalization)
            : 0
        source.connect(deckGain)
        deckGain.connect(eqFilters[0])
        deck.sourceNode = source
        deck.gainNode = deckGain
        deck.audio.volume = 1
        deck.audio.muted = false
      }

      // Vocal minus stage (Mid-Side center cancellation + sub-bass preservation)
      const vocalOut = ctx.createGain()
      const vocalNormalGain = ctx.createGain()
      const vocalMinusGain = ctx.createGain()
      vocalNormalGain.gain.value = 1 - this.vocalRemoval
      vocalMinusGain.gain.value = this.vocalRemoval

      effectsBus.connect(vocalNormalGain)
      vocalNormalGain.connect(vocalOut)

      // Side channel (L - R) removes center-panned vocals while preserving wide instruments
      const splitter = ctx.createChannelSplitter(2)
      const sideSum = ctx.createGain()
      const invertR = ctx.createGain()
      invertR.gain.value = -1
      const sideHighpass = ctx.createBiquadFilter()
      sideHighpass.type = 'highpass'
      sideHighpass.frequency.value = 150
      sideHighpass.Q.value = 0.7
      const sideVocalNotch = ctx.createBiquadFilter()
      sideVocalNotch.type = 'peaking'
      sideVocalNotch.frequency.value = 1100
      sideVocalNotch.Q.value = 0.7
      sideVocalNotch.gain.value = -5
      const sideBoost = ctx.createGain()
      sideBoost.gain.value = 1.45
      const sideInvert = ctx.createGain()
      sideInvert.gain.value = -1
      const sideMerger = ctx.createChannelMerger(2)

      // Preserved mono sub-bass (< 140 Hz) keeps kick drum and bassline without baritone vocal bleed
      const bassLowpass = ctx.createBiquadFilter()
      bassLowpass.type = 'lowpass'
      bassLowpass.frequency.value = 140
      bassLowpass.Q.value = 0.7
      const bassGain = ctx.createGain()
      bassGain.gain.value = 0.9

      effectsBus.connect(splitter)
      splitter.connect(sideSum, 0)
      splitter.connect(invertR, 1)
      invertR.connect(sideSum)
      sideSum.connect(sideHighpass)
      sideHighpass.connect(sideVocalNotch)
      sideVocalNotch.connect(sideBoost)
      sideBoost.connect(sideMerger, 0, 0)
      sideBoost.connect(sideInvert)
      sideInvert.connect(sideMerger, 0, 1)
      sideMerger.connect(vocalMinusGain)

      effectsBus.connect(bassLowpass)
      bassLowpass.connect(bassGain)
      bassGain.connect(vocalMinusGain)

      vocalMinusGain.connect(vocalOut)

      // Shared bus: VocalOut -> Dry + (Convolver -> Wet) -> Compressor -> MasterGain -> Analyser -> Destination
      vocalOut.connect(dryGain)
      dryGain.connect(compressor)

      convolver.connect(wetGain)
      wetGain.connect(compressor)

      compressor.connect(spatialPanner)
      spatialPanner.connect(masterGain)
      masterGain.connect(analyser)
      analyser.connect(ctx.destination)

      this.audioCtx = ctx
      this.eqFilters = eqFilters
      this.effectsBusNode = effectsBus
      this.vocalOutNode = vocalOut
      this.vocalNormalGainNode = vocalNormalGain
      this.vocalMinusGainNode = vocalMinusGain
      this.dryGainNode = dryGain
      this.convolverNode = convolver
      this.convolverConnected = false
      this.wetGainNode = wetGain
      this.compressorNode = compressor
      this.spatialPannerNode = spatialPanner
      this.spatialLfoNode = spatialLfo
      this.spatialLfoDepth = spatialLfoDepth
      this.gainNode = masterGain
      this.analyser = analyser

      this.applyReverbMix(true)
    } catch {
      this.audioCtx = null
      this.effectsBusNode = null
      this.vocalOutNode = null
      this.vocalNormalGainNode = null
      this.vocalMinusGainNode = null
      this.dryGainNode = null
      this.convolverNode = null
      this.wetGainNode = null
      this.compressorNode = null
      this.gainNode = null
      this.analyser = null
      decks.A.sourceNode = null
      decks.A.gainNode = null
      decks.B.sourceNode = null
      decks.B.gainNode = null
    }
  }

  private applyReverbMix(immediate = false): void {
    if (!this.audioCtx || !this.dryGainNode || !this.wetGainNode) return
    const mix = Math.max(0, Math.min(0.8, this.reverbPercent / 100))
    const needsReverb = mix > 0.001
    const reverbSource = this.vocalOutNode ?? this.effectsBusNode
    if (reverbSource && this.convolverNode) {
      if (needsReverb && !this.convolverConnected) {
        try {
          reverbSource.connect(this.convolverNode)
          this.convolverConnected = true
        } catch {
          // Ignore
        }
      } else if (!needsReverb && this.convolverConnected) {
        try {
          reverbSource.disconnect(this.convolverNode)
          this.convolverConnected = false
        } catch {
          // Ignore
        }
      }
    }
    const targetWet = !needsReverb ? 0.0 : mix * 0.58
    const targetDry = !needsReverb ? 1.0 : Math.sqrt(Math.max(0.45, 1.0 - Math.pow(mix * 0.7, 2)))

    if (immediate) {
      this.dryGainNode.gain.value = targetDry
      this.wetGainNode.gain.value = targetWet
    } else {
      const now = this.audioCtx.currentTime
      this.dryGainNode.gain.setTargetAtTime(targetDry, now, 0.035)
      this.wetGainNode.gain.setTargetAtTime(targetWet, now, 0.035)
    }
  }

  private resetCrossfadeFlagIfBeforeZone(deck: DeckSlot): void {
    const dur = deck.audio.duration
    const cur = deck.audio.currentTime
    if (!Number.isFinite(dur) || dur <= 0) return
    if (this.crossfadeSeconds <= 0) {
      deck.crossfadeTriggered = false
      return
    }
    const rate = Math.max(0.5, this.playbackRate)
    const realDur = dur / rate
    const realRemaining = (dur - cur) / rate
    const effectiveFade = Math.min(this.crossfadeSeconds, realDur * 0.45)
    if (realRemaining > effectiveFade + 0.5) {
      deck.crossfadeTriggered = false
    }
  }

  private checkAutoCrossfade(): void {
    if (this.crossfadeSeconds <= 0) return
    const deck = this.getActiveDeck()
    if (!deck || deck.crossfadeTriggered || deck.audio.paused || this.isSeekingActive()) return

    const dur = deck.audio.duration
    const cur = deck.audio.currentTime
    if (!Number.isFinite(dur) || dur <= 2.0 || cur <= 0.5) return

    const rate = Math.max(0.5, this.playbackRate)
    const realDur = dur / rate
    const realRemaining = (dur - cur) / rate
    const effectiveFade = Math.min(this.crossfadeSeconds, realDur * 0.45)

    if (realRemaining <= effectiveFade && realRemaining > 0.08) {
      deck.crossfadeTriggered = true
      const fadeSec = Math.max(0.15, Math.min(effectiveFade, realRemaining))
      this.callbacks.onCrossfadeTrigger?.(fadeSec)
    }
  }

  public setLoudnessNormalization(enabled: boolean): void {
    this.loudnessNormalization = Boolean(enabled)
    const active = this.getActiveDeck()
    if (!active || !active.gainNode || !this.audioCtx) return
    if (this.isCrossfading && performance.now() < this.crossfadeEndAt) return
    const target = computeNormalizationGain(active.lufs, this.loudnessNormalization)
    const now = this.audioCtx.currentTime
    active.gainNode.gain.cancelScheduledValues(now)
    active.gainNode.gain.setTargetAtTime(target, now, 0.04)
  }

  public setCrossfadeSeconds(seconds: number): void {
    this.crossfadeSeconds = Number.isFinite(seconds)
      ? Math.max(0, Math.min(12, seconds))
      : 4
    const active = this.getActiveDeck()
    if (active) {
      this.resetCrossfadeFlagIfBeforeZone(active)
    }
  }

  public updateActiveTrackLufs(lufs: number | null): void {
    const active = this.getActiveDeck()
    if (!active) return
    active.lufs = typeof lufs === 'number' && Number.isFinite(lufs) ? lufs : null
    if (!active.gainNode || !this.audioCtx || !this.loudnessNormalization) return
    if (this.isCrossfading && performance.now() < this.crossfadeEndAt) return
    const target = computeNormalizationGain(active.lufs, true)
    const now = this.audioCtx.currentTime
    active.gainNode.gain.cancelScheduledValues(now)
    active.gainNode.gain.setTargetAtTime(target, now, 0.04)
  }

  public setAudioEffect(speed: number, reverbPercent: number, smoothRate = true): void {
    const nextSpeed = Number.isFinite(speed) ? Math.max(0.7, Math.min(1.4, speed)) : 1.0
    const nextReverb = Number.isFinite(reverbPercent)
      ? Math.max(0, Math.min(80, reverbPercent))
      : 0

    this.playbackRate = nextSpeed
    this.reverbPercent = nextReverb
    this.applyReverbMix(false)

    const decks = this.decks
    if (!decks) return

    const active = decks[this.activeDeckId]
    const list = [decks.A, decks.B]
    for (const d of list) {
      this.applyPitchPreservation(d.audio)
    }
    this.cancelRateRamp()

    const anyPlaying = list.some((d) => !d.audio.paused)
    if (
      smoothRate &&
      typeof window !== 'undefined' &&
      anyPlaying &&
      Math.abs(active.audio.playbackRate - nextSpeed) > 0.005
    ) {
      const startRate = active.audio.playbackRate
      const startTime = performance.now()
      const durationMs = 95
      const step = (now: number): void => {
        const t = Math.min(1, (now - startTime) / durationMs)
        const eased = 1 - Math.pow(1 - t, 3)
        const curRate = startRate + (nextSpeed - startRate) * eased
        for (const d of list) {
          d.audio.playbackRate = curRate
        }
        if (t < 1) {
          this.rateRampRafId = window.requestAnimationFrame(step)
        } else {
          this.rateRampRafId = 0
          for (const d of list) {
            d.audio.playbackRate = nextSpeed
          }
        }
      }
      this.rateRampRafId = window.requestAnimationFrame(step)
    } else {
      for (const d of list) {
        d.audio.playbackRate = nextSpeed
      }
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended' && anyPlaying) {
      void this.audioCtx.resume().catch(() => {
        // Ignore resume failure
      })
    }
  }

  public on(callbacks: AudioEngineCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks }
  }

  public async load(
    src: string | null,
    autoPlay = false,
    lufs: number | null = null
  ): Promise<void> {
    await this.transitionTo(src, { autoPlay, fadeDurationSec: 0, lufs })
  }

  public async transitionTo(
    src: string | null,
    options: TransitionOptions = {}
  ): Promise<void> {
    const decks = this.ensureDecks()
    if (!decks) return

    const autoPlay = options.autoPlay ?? false
    const fadeSec = Number.isFinite(options.fadeDurationSec)
      ? Math.max(0, options.fadeDurationSec ?? 0)
      : 0
    const nextLufs =
      typeof options.lufs === 'number' && Number.isFinite(options.lufs) ? options.lufs : null

    if (!src) {
      this.cancelRateRamp()
      this.stopCrossfadeMonitor()
      this.isCrossfading = false
      this.stopDeckImmediate(decks.A)
      this.stopDeckImmediate(decks.B)
      for (const d of [decks.A, decks.B]) {
        d.audio.removeAttribute('src')
        d.audio.load()
        d.src = null
        d.lufs = null
        this.applyPitchPreservation(d.audio)
        d.audio.playbackRate = this.playbackRate
      }
      return
    }

    const oldDeck = this.getActiveDeck()!
    const standbyDeck = this.getStandbyDeck()!
    const wasPlaying = Boolean(oldDeck.src && !oldDeck.audio.paused)
    const shouldCrossfade = autoPlay && wasPlaying && fadeSec > 0.01

    if (!shouldCrossfade) {
      this.isCrossfading = false
      this.stopDeckImmediate(standbyDeck)
      this.clearDeckStopTimer(oldDeck)

      oldDeck.lufs = nextLufs
      oldDeck.crossfadeTriggered = false
      if (oldDeck.src !== src) {
        this.cancelRateRamp()
        oldDeck.src = src
        oldDeck.pendingSeek = null
        oldDeck.isSeeking = false
        oldDeck.seekTarget = null
        oldDeck.seekLockUntil = 0
        oldDeck.seekRetriesLeft = 0
        oldDeck.audio.src = src
        oldDeck.audio.currentTime = 0
        oldDeck.audio.load()
        this.applyPitchPreservation(oldDeck.audio)
        oldDeck.audio.playbackRate = this.playbackRate
      }

      this.ensureWebAudioGraph()
      if (oldDeck.gainNode && this.audioCtx) {
        const now = this.audioCtx.currentTime
        const targetGain = computeNormalizationGain(oldDeck.lufs, this.loudnessNormalization)
        oldDeck.gainNode.gain.cancelScheduledValues(now)
        oldDeck.gainNode.gain.setValueAtTime(targetGain, now)
      }

      if (autoPlay) {
        await this.play()
      }
      return
    }

    // Dual-deck Crossfade (auto N sec or manual 150ms micro-crossfade)
    this.clearDeckStopTimer(standbyDeck)
    this.clearDeckStopTimer(oldDeck)

    const newDeck = standbyDeck
    this.activeDeckId = newDeck.id
    this.isCrossfading = true
    this.crossfadeEndAt = performance.now() + fadeSec * 1000

    newDeck.src = src
    newDeck.lufs = nextLufs
    newDeck.crossfadeTriggered = false
    newDeck.pendingSeek = null
    newDeck.isSeeking = false
    newDeck.seekTarget = null
    newDeck.seekLockUntil = 0
    newDeck.seekRetriesLeft = 0
    newDeck.audio.src = src
    newDeck.audio.currentTime = 0
    newDeck.audio.load()
    this.applyPitchPreservation(newDeck.audio)
    newDeck.audio.playbackRate = this.playbackRate

    this.ensureWebAudioGraph()
    const targetGain = computeNormalizationGain(newDeck.lufs, this.loudnessNormalization)

    if (newDeck.gainNode && this.audioCtx) {
      const preNow = this.audioCtx.currentTime
      newDeck.gainNode.gain.cancelScheduledValues(preNow)
      newDeck.gainNode.gain.setValueAtTime(0.001, preNow)
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume()
      } catch {
        // Ignore resume failure
      }
    }

    try {
      await newDeck.audio.play()
    } catch {
      this.isCrossfading = false
      this.callbacks.onPause?.()
      return
    }

    if (this.audioCtx && newDeck.gainNode && oldDeck.gainNode) {
      const now = this.audioCtx.currentTime
      this.crossfadeEndAt = performance.now() + fadeSec * 1000

      newDeck.gainNode.gain.cancelScheduledValues(now)
      newDeck.gainNode.gain.setValueAtTime(0.001, now)
      newDeck.gainNode.gain.linearRampToValueAtTime(targetGain, now + fadeSec)

      const oldCur = Math.max(0.001, oldDeck.gainNode.gain.value)
      oldDeck.gainNode.gain.cancelScheduledValues(now)
      oldDeck.gainNode.gain.setValueAtTime(oldCur, now)
      oldDeck.gainNode.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
    }

    const fadeMs = Math.round(fadeSec * 1000) + 60
    oldDeck.stopTimer = setTimeout(() => {
      oldDeck.stopTimer = null
      this.stopDeckImmediate(oldDeck)
      if (this.activeDeckId === newDeck.id) {
        this.isCrossfading = false
      }
    }, fadeMs)

    this.startCrossfadeMonitor()
  }

  public async play(): Promise<void> {
    const deck = this.getActiveDeck()
    if (!deck || !deck.src) return

    this.ensureWebAudioGraph()
    this.applyPitchPreservation(deck.audio)
    deck.audio.playbackRate = this.playbackRate

    if (deck.gainNode && this.audioCtx && !this.isCrossfading) {
      const target = computeNormalizationGain(deck.lufs, this.loudnessNormalization)
      const now = this.audioCtx.currentTime
      deck.gainNode.gain.cancelScheduledValues(now)
      deck.gainNode.gain.setValueAtTime(target, now)
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume()
      } catch {
        // Ignore resume failure
      }
    }

    try {
      await deck.audio.play()
      this.startCrossfadeMonitor()
    } catch {
      this.callbacks.onPause?.()
    }
  }

  public pause(): void {
    this.cancelRateRamp()
    this.stopCrossfadeMonitor()
    this.isCrossfading = false
    const decks = this.decks
    if (!decks) return
    decks[this.activeDeckId].audio.pause()
    const standby = decks[this.activeDeckId === 'A' ? 'B' : 'A']
    if (standby.stopTimer || !standby.audio.paused) {
      this.stopDeckImmediate(standby)
    }
  }

  public seek(seconds: number): void {
    const deck = this.getActiveDeck()
    if (!deck || !Number.isFinite(seconds)) return
    const audio = deck.audio
    const nonNegative = Math.max(0, seconds)
    if (audio.readyState < 1) {
      deck.pendingSeek = nonNegative
      deck.isSeeking = true
      deck.seekTarget = nonNegative
      deck.seekLockUntil = performance.now() + 1500
      deck.seekRetriesLeft = 1
      return
    }
    const clamped =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? Math.min(audio.duration, nonNegative)
        : nonNegative
    deck.isSeeking = true
    deck.seekTarget = clamped
    deck.seekLockUntil = performance.now() + 600
    deck.seekRetriesLeft = 1
    try {
      audio.currentTime = clamped
      deck.pendingSeek = null
      this.resetCrossfadeFlagIfBeforeZone(deck)
    } catch {
      deck.pendingSeek = clamped
    }
  }

  public isSeekingActive(): boolean {
    const deck = this.getActiveDeck()
    if (!deck) return false
    return Boolean(deck.audio.seeking) || (deck.isSeeking && performance.now() < deck.seekLockUntil)
  }

  public getEffectiveCurrentTime(): number {
    const deck = this.getActiveDeck()
    if (!deck) return 0
    if (this.isSeekingActive() && deck.seekTarget !== null) {
      return deck.seekTarget
    }
    return deck.audio.currentTime || 0
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume))
    this.applyGain()
  }

  public setMuted(muted: boolean): void {
    this.muted = muted
    this.applyGain()
  }

  public setMasterFadeFactor(factor: number, rampSec = 0.05): void {
    this.masterFadeFactor = Number.isFinite(factor)
      ? Math.max(0, Math.min(1, factor))
      : 1
    this.applyGain(rampSec)
  }

  public setVocalRemoval(amount: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0))
    this.vocalRemoval = clamped
    if (!this.audioCtx || !this.vocalNormalGainNode || !this.vocalMinusGainNode) return
    const now = this.audioCtx.currentTime
    try {
      this.vocalNormalGainNode.gain.setTargetAtTime(1 - clamped, now, 0.03)
      this.vocalMinusGainNode.gain.setTargetAtTime(clamped, now, 0.03)
    } catch {
      this.vocalNormalGainNode.gain.value = 1 - clamped
      this.vocalMinusGainNode.gain.value = clamped
    }
  }

  public getActiveAudioSrc(): string {
    const deck = this.getActiveDeck()
    return deck?.audio.src || ''
  }

  public async swapSourceUrl(url: string, startTime: number, autoplay: boolean): Promise<void> {
    const deck = this.getActiveDeck()
    if (!deck || !url) return
    this.ensureWebAudioGraph()
    const audio = deck.audio
    const targetTime = Math.max(0, Number.isFinite(startTime) ? startTime : 0)
    audio.src = url
    this.applyPitchPreservation(audio)
    audio.playbackRate = this.playbackRate
    await new Promise<void>((resolve) => {
      const done = (): void => {
        audio.removeEventListener('loadedmetadata', done)
        audio.removeEventListener('canplay', done)
        audio.removeEventListener('error', done)
        resolve()
      }
      audio.addEventListener('loadedmetadata', done, { once: true })
      audio.addEventListener('canplay', done, { once: true })
      audio.addEventListener('error', done, { once: true })
      audio.load()
      setTimeout(done, 5000)
    })
    try {
      if (targetTime > 0 && (!Number.isFinite(audio.duration) || targetTime < audio.duration)) {
        audio.currentTime = targetTime
      }
    } catch {
      // Ignore seek error before ready
    }
    if (autoplay) {
      await audio.play().catch(() => {})
    }
  }

  public setEqBands(gainsDb: number[]): void {
    const next = [0, 1, 2, 3, 4].map((i) => {
      const raw = gainsDb[i]
      return typeof raw === 'number' && Number.isFinite(raw)
        ? Math.max(-10, Math.min(10, raw))
        : 0
    })
    this.eqGains = next
    if (!this.audioCtx || this.eqFilters.length !== 5) return
    const now = this.audioCtx.currentTime
    for (let i = 0; i < 5; i++) {
      this.eqFilters[i].gain.setTargetAtTime(next[i], now, 0.025)
    }
  }

  private applyGain(rampSec = 0.015): void {
    const effective = this.muted ? 0 : this.volume * this.masterFadeFactor
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(effective, this.audioCtx.currentTime, Math.max(0.008, rampSec))
    } else if (this.decks) {
      this.decks[this.activeDeckId].audio.volume = effective
    }
  }

  public getAudioContext(): AudioContext | null {
    return this.audioCtx
  }

  public getMediaElementSource(): MediaElementAudioSourceNode | null {
    return this.getActiveDeck()?.sourceNode ?? null
  }

  public getPlaybackRate(): number {
    return this.playbackRate
  }

  public getActiveDeckId(): DeckId {
    return this.activeDeckId
  }

  public getEffectDebugNodes(): AudioEffectDebugNodes {
    const decks = this.decks
    const active = decks ? decks[this.activeDeckId] : null
    const extActive = active?.audio as ExtendedAudioElement | null
    const extA = decks?.A.audio as ExtendedAudioElement | null
    const extB = decks?.B.audio as ExtendedAudioElement | null
    return {
      audioCtx: this.audioCtx,
      sourceNode: active?.sourceNode ?? null,
      effectsBusNode: this.effectsBusNode,
      dryGainNode: this.dryGainNode,
      convolverNode: this.convolverNode,
      wetGainNode: this.wetGainNode,
      compressorNode: this.compressorNode,
      masterGainNode: this.gainNode,
      preservesPitch: Boolean(extActive?.preservesPitch),
      playbackRate: active?.audio.playbackRate ?? this.playbackRate,
      activeDeckId: this.activeDeckId,
      deckAGain: decks?.A.gainNode?.gain.value ?? 0,
      deckBGain: decks?.B.gainNode?.gain.value ?? 0,
      deckAPreservesPitch: Boolean(extA?.preservesPitch),
      deckBPreservesPitch: Boolean(extB?.preservesPitch),
      deckARate: decks?.A.audio.playbackRate ?? this.playbackRate,
      deckBRate: decks?.B.audio.playbackRate ?? this.playbackRate,
      hasDeckASource: Boolean(decks?.A.sourceNode),
      hasDeckBSource: Boolean(decks?.B.sourceNode)
    }
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser
  }

  public setSpatial8D(enabled: boolean): void {
    this.spatial8D = Boolean(enabled)
    if (this.spatialLfoDepth && this.audioCtx) {
      const now = this.audioCtx.currentTime
      this.spatialLfoDepth.gain.cancelScheduledValues(now)
      this.spatialLfoDepth.gain.setTargetAtTime(this.spatial8D ? 0.82 : 0, now, 0.18)
    }
    if (!this.spatial8D && this.spatialPannerNode && this.audioCtx) {
      this.spatialPannerNode.pan.setTargetAtTime(0, this.audioCtx.currentTime, 0.18)
    }
  }

  public getSpatial8D(): boolean {
    return this.spatial8D
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false
    this.analyser.getByteFrequencyData(target)
    return true
  }

  /**
   * Computes smoothed low-frequency bass energy (20-120 Hz + kick fundamental)
   * normalized to [0..1] from the output bus AnalyserNode (fftSize = 256).
   */
  public getBassEnergy(): number {
    if (!this.analyser || !this.audioCtx) return 0
    const binCount = this.analyser.frequencyBinCount
    if (binCount <= 0) return 0
    if (!this.bassBuffer || this.bassBuffer.length !== binCount) {
      this.bassBuffer = new Uint8Array(binCount)
    }
    this.analyser.getByteFrequencyData(this.bassBuffer)

    const binHz = this.audioCtx.sampleRate / this.analyser.fftSize
    let raw = 0
    if (binHz < 120) {
      const endBin = Math.min(binCount - 1, Math.max(1, Math.ceil(120 / binHz)))
      let sum = 0
      for (let i = 0; i <= endBin; i++) {
        sum += this.bassBuffer[i]
      }
      raw = sum / ((endBin + 1) * 255)
    } else {
      const b0 = this.bassBuffer[0] / 255
      const b1 = binCount > 1 ? this.bassBuffer[1] / 255 : b0
      raw = b0 * 0.7 + b1 * 0.3
    }

    const noiseFloor = 0.06
    const normalized = Math.max(0, Math.min(1, (raw - noiseFloor) / (0.82 - noiseFloor)))
    return Math.pow(normalized, 1.2)
  }

  public getCurrentTime(): number {
    return this.getActiveDeck()?.audio.currentTime ?? 0
  }

  public getDuration(): number {
    const d = this.getActiveDeck()?.audio.duration ?? 0
    return Number.isFinite(d) ? d : 0
  }
}

export const audioEngine = new AudioEngine()
