export interface AudioEngineCallbacks {
  onTimeUpdate?: (currentTime: number) => void
  onDurationChange?: (duration: number) => void
  onPlay?: () => void
  onPause?: () => void
  onEnded?: () => void
  onError?: (message: string) => void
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
 * Refuses to instantiate in secondary windows (widget / screensaver) to guarantee
 * a single audio source across the entire app.
 */
class AudioEngine {
  private audio: HTMLAudioElement | null = null
  private audioCtx: AudioContext | null = null
  private sourceNode: MediaElementAudioSourceNode | null = null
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

  private ensureAudio(): HTMLAudioElement | null {
    if (isSecondaryWindow()) return null
    if (this.audio) return this.audio
    if (typeof Audio === 'undefined') return null

    const audio = new Audio()
    audio.preload = 'auto'
    audio.crossOrigin = 'anonymous'
    audio.volume = this.muted ? 0 : this.volume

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
        ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined
    if (!AudioCtxCtor) return

    try {
      const ctx = new AudioCtxCtor()
      const source = ctx.createMediaElementSource(audio)
      const gain = ctx.createGain()
      const analyser = ctx.createAnalyser()

      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.82
      gain.gain.value = this.muted ? 0 : this.volume

      source.connect(gain)
      gain.connect(analyser)
      analyser.connect(ctx.destination)

      // Keep HTMLMediaElement volume at 1 once routed through GainNode
      audio.volume = 1
      audio.muted = false

      this.audioCtx = ctx
      this.sourceNode = source
      this.gainNode = gain
      this.analyser = analyser
    } catch {
      // Fallback to native HTMLAudioElement volume control if Web Audio graph is unavailable
      this.audioCtx = null
      this.sourceNode = null
      this.gainNode = null
      this.analyser = null
    }
  }

  public on(callbacks: AudioEngineCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks }
  }

  public async load(src: string | null, autoPlay = false): Promise<void> {
    const audio = this.ensureAudio()
    if (!audio) return

    if (!src) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      this.currentSrc = null
      this.pendingSeek = null
      this.isSeeking = false
      this.seekTarget = null
      this.seekLockUntil = 0
      this.seekRetriesLeft = 0
      return
    }

    if (this.currentSrc !== src) {
      this.currentSrc = src
      this.pendingSeek = null
      this.isSeeking = false
      this.seekTarget = null
      this.seekLockUntil = 0
      this.seekRetriesLeft = 0
      audio.src = src
      audio.currentTime = 0
      audio.load()
    }

    if (autoPlay) {
      await this.play()
    }
  }

  public async play(): Promise<void> {
    const audio = this.ensureAudio()
    if (!audio || !this.currentSrc) return

    this.ensureWebAudioGraph()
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
