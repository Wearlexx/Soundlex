export interface AudioEngineCallbacks {
  onTimeUpdate?: (currentTime: number) => void
  onDurationChange?: (duration: number) => void
  onPlay?: () => void
  onPause?: () => void
  onEnded?: () => void
  onError?: (message: string) => void
}

export interface AudioEffectDebugNodes {
  audioCtx: AudioContext | null
  sourceNode: MediaElementAudioSourceNode | null
  dryGainNode: GainNode | null
  convolverNode: ConvolverNode | null
  wetGainNode: GainNode | null
  compressorNode: DynamicsCompressorNode | null
  masterGainNode: GainNode | null
  preservesPitch: boolean
  playbackRate: number
}

interface ExtendedAudioElement extends HTMLAudioElement {
  mozPreservesPitch?: boolean
  webkitPreservesPitch?: boolean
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
 * Persistent singleton audio engine based on HTML5 Audio + Web Audio API.
 * Lives outside React components so playback never interrupts on tab/view switches.
 * Graph: Source -> DryGain + (ConvolverNode -> WetGain) -> DynamicsCompressor -> MasterGain -> Analyser -> Destination.
 * Refuses to instantiate in secondary windows (widget / screensaver) to guarantee
 * a single audio source across the entire app.
 */
class AudioEngine {
  private audio: HTMLAudioElement | null = null
  private audioCtx: AudioContext | null = null
  private sourceNode: MediaElementAudioSourceNode | null = null
  private dryGainNode: GainNode | null = null
  private convolverNode: ConvolverNode | null = null
  private wetGainNode: GainNode | null = null
  private compressorNode: DynamicsCompressorNode | null = null
  private gainNode: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private callbacks: AudioEngineCallbacks = {}
  private currentSrc: string | null = null
  private pendingSeek: number | null = null
  private isSeeking = false
  private seekTarget: number | null = null
  private seekLockUntil = 0
  private seekRetriesLeft = 0
  private volume = 0.75
  private muted = false
  private playbackRate = 1.0
  private reverbPercent = 0
  private rateRampRafId = 0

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

  private createWarmReverbIR(ctx: BaseAudioContext, durationSec = 2.8): AudioBuffer {
    const sampleRate = ctx.sampleRate
    const length = Math.max(1, Math.round(sampleRate * durationSec))
    const buffer = ctx.createBuffer(2, length, sampleRate)
    const fadeInSamples = Math.max(1, Math.round(sampleRate * 0.015))

    let energySum = 0
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch)
      // Deterministic lightweight PRNG per channel for stereo width without harsh spikes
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

        // 2-stage time-varying one-pole low-pass: smoothly darkens the tail to eliminate metallic ringing
        const alpha = 0.32 - 0.22 * normT
        lp1 += alpha * (white - lp1)
        lp2 += alpha * (lp1 - lp2)

        const sample = lp2 * fadeIn * decay
        data[i] = sample
        energySum += sample * sample
      }
    }

    // Per-channel L2 energy norm (NOT per-sample RMS!) keeps convolution gain at ~0 dB regardless of length/SR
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

  private ensureAudio(): HTMLAudioElement | null {
    if (isSecondaryWindow()) return null
    if (this.audio) return this.audio
    if (typeof Audio === 'undefined') return null

    const audio = new Audio()
    audio.preload = 'auto'
    audio.crossOrigin = 'anonymous'
    audio.volume = this.muted ? 0 : this.volume
    this.applyPitchPreservation(audio)
    audio.playbackRate = this.playbackRate

    audio.addEventListener('timeupdate', () => {
      if (audio.seeking || (this.isSeeking && performance.now() < this.seekLockUntil)) {
        return
      }
      this.callbacks.onTimeUpdate?.(audio.currentTime || 0)
    })
    audio.addEventListener('seeked', () => {
      const actual = audio.currentTime || 0
      if (
        this.seekTarget !== null &&
        this.seekRetriesLeft > 0 &&
        Math.abs(actual - this.seekTarget) > 2.0
      ) {
        this.seekRetriesLeft -= 1
        this.seekLockUntil = performance.now() + 600
        try {
          audio.currentTime = this.seekTarget
          return
        } catch {
          // Fall through and release seek lock
        }
      }
      this.isSeeking = false
      this.seekTarget = null
      this.seekLockUntil = 0
      this.seekRetriesLeft = 0
      this.callbacks.onTimeUpdate?.(actual)
    })
    audio.addEventListener('loadedmetadata', () => {
      this.applyPitchPreservation(audio)
      audio.playbackRate = this.playbackRate
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        this.callbacks.onDurationChange?.(audio.duration)
      }
      if (this.pendingSeek !== null) {
        const target = this.pendingSeek
        this.pendingSeek = null
        this.seek(target)
      }
    })
    audio.addEventListener('durationchange', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        this.callbacks.onDurationChange?.(audio.duration)
      }
    })
    audio.addEventListener('play', () => {
      this.callbacks.onPlay?.()
    })
    audio.addEventListener('pause', () => {
      this.callbacks.onPause?.()
    })
    audio.addEventListener('ended', () => {
      this.callbacks.onEnded?.()
    })
    audio.addEventListener('error', () => {
      const code = audio.error?.code
      const message =
        code === 4
          ? 'Формат аудио не поддерживается или файл недоступен'
          : 'Не удалось воспроизвести аудио'
      this.callbacks.onError?.(message)
    })

    this.audio = audio
    return audio
  }

  private ensureWebAudioGraph(): void {
    if (isSecondaryWindow()) return
    const audio = this.ensureAudio()
    if (!audio || this.audioCtx) return

    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined
    if (!AudioCtxCtor) return

    try {
      const ctx = new AudioCtxCtor()
      const source = ctx.createMediaElementSource(audio)
      const dryGain = ctx.createGain()
      const convolver = ctx.createConvolver()
      const wetGain = ctx.createGain()
      const compressor = ctx.createDynamicsCompressor()
      const masterGain = ctx.createGain()
      const analyser = ctx.createAnalyser()

      convolver.normalize = false
      convolver.buffer = this.createWarmReverbIR(ctx, 2.8)

      compressor.threshold.value = -2
      compressor.knee.value = 6
      compressor.ratio.value = 12
      compressor.attack.value = 0.003
      compressor.release.value = 0.15

      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.82
      masterGain.gain.value = this.muted ? 0 : this.volume

      // Source -> DryGain -> Compressor
      source.connect(dryGain)
      dryGain.connect(compressor)

      // Source -> ConvolverNode -> WetGain -> Compressor
      source.connect(convolver)
      convolver.connect(wetGain)
      wetGain.connect(compressor)

      // Compressor -> MasterGain -> Analyser -> Destination
      compressor.connect(masterGain)
      masterGain.connect(analyser)
      analyser.connect(ctx.destination)

      // Keep HTMLMediaElement volume at 1 once routed through GainNode
      audio.volume = 1
      audio.muted = false

      this.audioCtx = ctx
      this.sourceNode = source
      this.dryGainNode = dryGain
      this.convolverNode = convolver
      this.wetGainNode = wetGain
      this.compressorNode = compressor
      this.gainNode = masterGain
      this.analyser = analyser

      this.applyReverbMix(true)
    } catch {
      // Fallback to native HTMLAudioElement volume control if Web Audio graph is unavailable
      this.audioCtx = null
      this.sourceNode = null
      this.dryGainNode = null
      this.convolverNode = null
      this.wetGainNode = null
      this.compressorNode = null
      this.gainNode = null
      this.analyser = null
    }
  }

  private applyReverbMix(immediate = false): void {
    if (!this.audioCtx || !this.dryGainNode || !this.wetGainNode) return
    const mix = Math.max(0, Math.min(0.8, this.reverbPercent / 100))
    // Low-passed IR has higher gain in bass/mids than white noise; keep wet curve balanced so loudness stays flat 0%..80%
    const targetWet = mix <= 0.001 ? 0.0 : mix * 0.58
    const targetDry = mix <= 0.001 ? 1.0 : Math.sqrt(Math.max(0.45, 1.0 - Math.pow(mix * 0.7, 2)))

    if (immediate) {
      this.dryGainNode.gain.value = targetDry
      this.wetGainNode.gain.value = targetWet
    } else {
      const now = this.audioCtx.currentTime
      this.dryGainNode.gain.setTargetAtTime(targetDry, now, 0.035)
      this.wetGainNode.gain.setTargetAtTime(targetWet, now, 0.035)
    }
  }

  public setAudioEffect(speed: number, reverbPercent: number, smoothRate = true): void {
    const nextSpeed = Number.isFinite(speed) ? Math.max(0.7, Math.min(1.4, speed)) : 1.0
    const nextReverb = Number.isFinite(reverbPercent)
      ? Math.max(0, Math.min(80, reverbPercent))
      : 0

    this.playbackRate = nextSpeed
    this.reverbPercent = nextReverb
    this.applyReverbMix(false)

    const audio = this.audio
    if (!audio) return

    this.applyPitchPreservation(audio)
    this.cancelRateRamp()

    if (
      smoothRate &&
      typeof window !== 'undefined' &&
      !audio.paused &&
      Math.abs(audio.playbackRate - nextSpeed) > 0.005
    ) {
      const startRate = audio.playbackRate
      const startTime = performance.now()
      const durationMs = 95
      const step = (now: number): void => {
        const t = Math.min(1, (now - startTime) / durationMs)
        const eased = 1 - Math.pow(1 - t, 3)
        audio.playbackRate = startRate + (nextSpeed - startRate) * eased
        if (t < 1) {
          this.rateRampRafId = window.requestAnimationFrame(step)
        } else {
          this.rateRampRafId = 0
          audio.playbackRate = nextSpeed
        }
      }
      this.rateRampRafId = window.requestAnimationFrame(step)
    } else {
      audio.playbackRate = nextSpeed
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended' && !audio.paused) {
      void this.audioCtx.resume().catch(() => {
        // Ignore resume failure
      })
    }
  }

  public on(callbacks: AudioEngineCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks }
  }

  public async load(src: string | null, autoPlay = false): Promise<void> {
    const audio = this.ensureAudio()
    if (!audio) return

    if (!src) {
      this.cancelRateRamp()
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      this.applyPitchPreservation(audio)
      audio.playbackRate = this.playbackRate
      this.currentSrc = null
      this.pendingSeek = null
      this.isSeeking = false
      this.seekTarget = null
      this.seekLockUntil = 0
      this.seekRetriesLeft = 0
      return
    }

    if (this.currentSrc !== src) {
      this.cancelRateRamp()
      this.currentSrc = src
      this.pendingSeek = null
      this.isSeeking = false
      this.seekTarget = null
      this.seekLockUntil = 0
      this.seekRetriesLeft = 0
      audio.src = src
      audio.currentTime = 0
      audio.load()
      this.applyPitchPreservation(audio)
      audio.playbackRate = this.playbackRate
    }

    if (autoPlay) {
      await this.play()
    }
  }

  public async play(): Promise<void> {
    const audio = this.ensureAudio()
    if (!audio || !this.currentSrc) return

    this.ensureWebAudioGraph()
    this.applyPitchPreservation(audio)
    audio.playbackRate = this.playbackRate

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume()
      } catch {
        // Ignore resume failure
      }
    }

    try {
      await audio.play()
    } catch {
      this.callbacks.onPause?.()
    }
  }

  public pause(): void {
    this.cancelRateRamp()
    this.audio?.pause()
  }

  public seek(seconds: number): void {
    const audio = this.audio
    if (!audio || !Number.isFinite(seconds)) return
    const nonNegative = Math.max(0, seconds)
    if (audio.readyState < 1) {
      this.pendingSeek = nonNegative
      this.isSeeking = true
      this.seekTarget = nonNegative
      this.seekLockUntil = performance.now() + 1500
      this.seekRetriesLeft = 1
      return
    }
    const clamped =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? Math.min(audio.duration, nonNegative)
        : nonNegative
    this.isSeeking = true
    this.seekTarget = clamped
    this.seekLockUntil = performance.now() + 600
    this.seekRetriesLeft = 1
    try {
      audio.currentTime = clamped
      this.pendingSeek = null
    } catch {
      this.pendingSeek = clamped
    }
  }

  public isSeekingActive(): boolean {
    return Boolean(this.audio?.seeking) || (this.isSeeking && performance.now() < this.seekLockUntil)
  }

  public getEffectiveCurrentTime(): number {
    if (this.isSeekingActive() && this.seekTarget !== null) {
      return this.seekTarget
    }
    return this.audio?.currentTime ?? 0
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume))
    this.applyGain()
  }

  public setMuted(muted: boolean): void {
    this.muted = muted
    this.applyGain()
  }

  private applyGain(): void {
    const effective = this.muted ? 0 : this.volume
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(effective, this.audioCtx.currentTime, 0.015)
    } else if (this.audio) {
      this.audio.volume = effective
    }
  }

  public getAudioContext(): AudioContext | null {
    return this.audioCtx
  }

  public getMediaElementSource(): MediaElementAudioSourceNode | null {
    return this.sourceNode
  }

  public getPlaybackRate(): number {
    return this.playbackRate
  }

  public getEffectDebugNodes(): AudioEffectDebugNodes {
    const ext = this.audio as ExtendedAudioElement | null
    return {
      audioCtx: this.audioCtx,
      sourceNode: this.sourceNode,
      dryGainNode: this.dryGainNode,
      convolverNode: this.convolverNode,
      wetGainNode: this.wetGainNode,
      compressorNode: this.compressorNode,
      masterGainNode: this.gainNode,
      preservesPitch: Boolean(ext?.preservesPitch),
      playbackRate: this.audio?.playbackRate ?? this.playbackRate
    }
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false
    this.analyser.getByteFrequencyData(target)
    return true
  }

  public getCurrentTime(): number {
    return this.audio?.currentTime ?? 0
  }

  public getDuration(): number {
    const d = this.audio?.duration ?? 0
    return Number.isFinite(d) ? d : 0
  }
}

export const audioEngine = new AudioEngine()
