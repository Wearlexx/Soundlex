import { create } from 'zustand'
import type { AudioEffectPreset, AudioEffectState, Track } from '@shared/types'
import { audioEngine } from '@renderer/audio/audioEngine'
import {
  initMediaSession,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPosition
} from '@renderer/audio/mediaSession'
import {
  applyAmbientCssVars,
  DEFAULT_AMBIENT_COLOR,
  extractDominantColor,
  type RgbColor
} from '@renderer/utils/colorExtractor'
import { getTrackAudioUrl, toMediaUrl } from '@renderer/utils/format'

export type RepeatMode = 'off' | 'all' | 'one'

export const AUDIO_EFFECT_PRESETS = {
  normal: { speed: 1.0, reverb: 0 },
  slowed: { speed: 0.85, reverb: 35 },
  nightcore: { speed: 1.22, reverb: 5 }
} as const

const VOLUME_STORAGE_KEY = 'soundwave.volume'
const AMBIENT_STORAGE_KEY = 'soundwave.ambientGlow'
const AUDIO_EFFECT_STORAGE_KEY = 'soundwave.audioEffect'
const LOUDNESS_NORM_STORAGE_KEY = 'soundwave.loudnessNormalization'
const CROSSFADE_STORAGE_KEY = 'soundwave.crossfadeSeconds'

const MANUAL_MICRO_CROSSFADE_SEC = 0.15

function readStoredLoudnessNorm(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    const raw = localStorage.getItem(LOUDNESS_NORM_STORAGE_KEY)
    return raw === null ? true : raw === 'true'
  } catch {
    return true
  }
}

function readStoredCrossfadeSeconds(): number {
  try {
    if (typeof localStorage === 'undefined') return 4
    const raw = localStorage.getItem(CROSSFADE_STORAGE_KEY)
    if (raw === null) return 4
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.round(Math.max(0, Math.min(12, parsed))) : 4
  } catch {
    return 4
  }
}

function clampSpeed(speed: number): number {
  return Math.round(Math.max(0.7, Math.min(1.4, speed)) * 100) / 100
}

function clampReverb(reverb: number): number {
  return Math.round(Math.max(0, Math.min(80, reverb)))
}

function detectPreset(speed: number, reverb: number): AudioEffectPreset {
  for (const key of ['normal', 'slowed', 'nightcore'] as const) {
    const p = AUDIO_EFFECT_PRESETS[key]
    if (Math.abs(speed - p.speed) < 0.005 && Math.abs(reverb - p.reverb) < 0.5) {
      return key
    }
  }
  return 'custom'
}

function readStoredAudioEffect(): AudioEffectState {
  try {
    if (typeof localStorage === 'undefined') {
      return { preset: 'normal', speed: 1.0, reverb: 0 }
    }
    const raw = localStorage.getItem(AUDIO_EFFECT_STORAGE_KEY)
    if (!raw) return { preset: 'normal', speed: 1.0, reverb: 0 }
    const parsed = JSON.parse(raw) as Partial<AudioEffectState>
    const speed =
      typeof parsed.speed === 'number' && Number.isFinite(parsed.speed)
        ? clampSpeed(parsed.speed)
        : 1.0
    const reverb =
      typeof parsed.reverb === 'number' && Number.isFinite(parsed.reverb)
        ? clampReverb(parsed.reverb)
        : 0
    return { preset: detectPreset(speed, reverb), speed, reverb }
  } catch {
    return { preset: 'normal', speed: 1.0, reverb: 0 }
  }
}

function saveStoredAudioEffect(effect: AudioEffectState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUDIO_EFFECT_STORAGE_KEY, JSON.stringify(effect))
    }
  } catch {
    // Ignore storage error
  }
}

function readStoredVolume(): number {
  try {
    if (typeof localStorage === 'undefined') return 0.75
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY)
    if (raw === null) return 0.75
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0.75
  } catch {
    return 0.75
  }
}

function readStoredAmbientEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    const raw = localStorage.getItem(AMBIENT_STORAGE_KEY)
    return raw === null ? true : raw === 'true'
  } catch {
    return true
  }
}

function buildShuffledIndices(length: number, anchorIndex: number): number[] {
  const rest: number[] = []
  for (let i = 0; i < length; i++) {
    if (i !== anchorIndex) rest.push(i)
  }
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return anchorIndex >= 0 && anchorIndex < length ? [anchorIndex, ...rest] : rest
}

interface PlayerState {
  queue: Track[]
  queueLabel: string | null
  shuffledOrder: number[]
  currentIndex: number
  currentTrack: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  shuffle: boolean
  repeat: RepeatMode
  isScreensaverOpen: boolean
  ambientColor: RgbColor
  ambientGlowEnabled: boolean
  audioEffect: AudioEffectState
  loudnessNormalization: boolean
  crossfadeSeconds: number
  audioContext: AudioContext | null
  mediaSourceNode: MediaElementAudioSourceNode | null
  lastError: string | null

  playTrack: (track: Track, contextQueue?: Track[], contextLabel?: string | null) => void
  playQueue: (tracks: Track[], startIndex?: number, contextLabel?: string | null) => void
  togglePlay: () => void
  play: () => void
  pause: () => void
  seek: (seconds: number) => void
  nextTrack: (isAutoEnd?: boolean) => void
  prevTrack: () => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  setEffectPreset: (preset: 'normal' | 'slowed' | 'nightcore') => void
  setEffectParams: (params: { speed?: number; reverb?: number }) => void
  resetEffect: () => void
  setLoudnessNormalization: (enabled: boolean) => void
  setCrossfadeSeconds: (seconds: number) => void
  updateTrackLufs: (trackId: number, lufs: number) => void
  updateTrackWaveform: (trackId: number, waveformJson: string) => void
  setScreensaverOpen: (open: boolean) => void
  setAmbientGlowEnabled: (enabled: boolean) => void
  syncQueueWithLibrary: (tracks: Track[]) => void
}

let engineInitialized = false
let lastPositionSyncAt = 0
let lastNonZeroVolume = readStoredVolume() > 0 ? readStoredVolume() : 0.75

export const usePlayerStore = create<PlayerState>((set, get) => {
  const activateTrack = (
    track: Track,
    autoPlay: boolean,
    fadeDurationSec = MANUAL_MICRO_CROSSFADE_SEC
  ): void => {
    set({
      currentTrack: track,
      currentTime: 0,
      duration: track.duration || 0,
      isPlaying: autoPlay,
      lastError: null
    })

    updateMediaSessionMetadata(track)
    updateMediaSessionPlaybackState(autoPlay ? 'playing' : 'paused')

    const audioUrl = getTrackAudioUrl(track)
    void audioEngine.transitionTo(audioUrl, {
      autoPlay,
      fadeDurationSec: autoPlay ? fadeDurationSec : 0,
      lufs: track.lufs ?? null
    })

    const coverUrl = toMediaUrl(track.cover_path)
    void extractDominantColor(coverUrl).then((color) => {
      if (get().currentTrack?.id === track.id) {
        set({ ambientColor: color })
        applyAmbientCssVars(color)
      }
    })
  }

  const resolveNextAutoTrack = (): { index: number; track: Track } | null => {
    const { queue, currentIndex, repeat, shuffle, shuffledOrder } = get()
    if (queue.length === 0) return null

    if (repeat === 'one' && currentIndex >= 0 && queue[currentIndex]) {
      return { index: currentIndex, track: queue[currentIndex] }
    }

    if (shuffle && shuffledOrder.length === queue.length) {
      const pos = shuffledOrder.indexOf(currentIndex)
      const nextPos = pos + 1
      if (nextPos >= shuffledOrder.length) {
        if (repeat === 'all') {
          const wrappedIndex = shuffledOrder[0]
          return queue[wrappedIndex] ? { index: wrappedIndex, track: queue[wrappedIndex] } : null
        }
        return null
      }
      const nextIndex = shuffledOrder[nextPos]
      return queue[nextIndex] ? { index: nextIndex, track: queue[nextIndex] } : null
    }

    const nextIndex = currentIndex + 1
    if (nextIndex >= queue.length) {
      if (repeat === 'all') {
        return queue[0] ? { index: 0, track: queue[0] } : null
      }
      return null
    }
    return queue[nextIndex] ? { index: nextIndex, track: queue[nextIndex] } : null
  }

  const syncAudioNodeRefs = (): void => {
    const ctx = audioEngine.getAudioContext()
    const src = audioEngine.getMediaElementSource()
    if (ctx !== get().audioContext || src !== get().mediaSourceNode) {
      set({ audioContext: ctx, mediaSourceNode: src })
    }
  }

  const ensureEngineInitialized = (): void => {
    if (engineInitialized) return
    engineInitialized = true

    const initialVolume = get().volume
    const initialEffect = get().audioEffect
    audioEngine.setVolume(initialVolume)
    audioEngine.setMuted(get().isMuted)
    audioEngine.setLoudnessNormalization(get().loudnessNormalization)
    audioEngine.setCrossfadeSeconds(get().crossfadeSeconds)
    audioEngine.setAudioEffect(initialEffect.speed, initialEffect.reverb, false)
    applyAmbientCssVars(get().ambientColor)

    audioEngine.on({
      onTimeUpdate: (time) => {
        set({ currentTime: time })
        const now = Date.now()
        if (now - lastPositionSyncAt > 1000) {
          lastPositionSyncAt = now
          updateMediaSessionPosition(get().duration, time, get().audioEffect.speed)
        }
      },
      onDurationChange: (duration) => {
        set({ duration })
        updateMediaSessionPosition(duration, get().currentTime, get().audioEffect.speed)
      },
      onPlay: () => {
        syncAudioNodeRefs()
        set({ isPlaying: true })
        updateMediaSessionPlaybackState('playing')
      },
      onPause: () => {
        set({ isPlaying: false })
        updateMediaSessionPlaybackState('paused')
      },
      onCrossfadeTrigger: (fadeDurationSec) => {
        const next = resolveNextAutoTrack()
        if (!next) return
        set({ currentIndex: next.index })
        activateTrack(next.track, true, fadeDurationSec)
      },
      onEnded: () => {
        get().nextTrack(true)
      },
      onError: (message) => {
        set({ isPlaying: false, lastError: message })
        updateMediaSessionPlaybackState('paused')
      }
    })

    initMediaSession({
      onPlay: () => get().play(),
      onPause: () => get().pause(),
      onNextTrack: () => get().nextTrack(false),
      onPreviousTrack: () => get().prevTrack(),
      onSeekTo: (time) => get().seek(time),
      onSeekBackward: (offset) => get().seek(get().currentTime - offset),
      onSeekForward: (offset) => get().seek(get().currentTime + offset)
    })
  }

  return {
    queue: [],
    queueLabel: null,
    shuffledOrder: [],
    currentIndex: -1,
    currentTrack: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: readStoredVolume(),
    isMuted: false,
    shuffle: false,
    repeat: 'off',
    isScreensaverOpen: false,
    ambientColor: DEFAULT_AMBIENT_COLOR,
    ambientGlowEnabled: readStoredAmbientEnabled(),
    audioEffect: readStoredAudioEffect(),
    loudnessNormalization: readStoredLoudnessNorm(),
    crossfadeSeconds: readStoredCrossfadeSeconds(),
    audioContext: null,
    mediaSourceNode: null,
    lastError: null,

    playTrack: (track, contextQueue, contextLabel) => {
      ensureEngineInitialized()
      const state = get()

      if (state.currentTrack?.id === track.id) {
        if (contextQueue && contextQueue.length > 0) {
          const idx = contextQueue.findIndex((t) => t.id === track.id)
          set({
            queue: contextQueue,
            queueLabel: contextLabel !== undefined ? contextLabel : state.queueLabel,
            currentIndex: idx,
            shuffledOrder: state.shuffle ? buildShuffledIndices(contextQueue.length, idx) : []
          })
        } else if (contextLabel !== undefined) {
          set({ queueLabel: contextLabel })
        }
        state.togglePlay()
        return
      }

      const nextQueue = contextQueue && contextQueue.length > 0 ? contextQueue : state.queue.length > 0 ? state.queue : [track]
      let idx = nextQueue.findIndex((t) => t.id === track.id)
      const resolvedQueue = idx === -1 ? [...nextQueue, track] : nextQueue
      if (idx === -1) idx = resolvedQueue.length - 1

      set({
        queue: resolvedQueue,
        queueLabel: contextLabel !== undefined ? contextLabel : state.queueLabel,
        currentIndex: idx,
        shuffledOrder: state.shuffle ? buildShuffledIndices(resolvedQueue.length, idx) : []
      })

      activateTrack(track, true)
    },

    playQueue: (tracks, startIndex = 0, contextLabel = null) => {
      ensureEngineInitialized()
      if (tracks.length === 0) return
      const safeIndex = Math.max(0, Math.min(tracks.length - 1, startIndex))
      const shuffle = get().shuffle
      set({
        queue: tracks,
        queueLabel: contextLabel ?? null,
        currentIndex: safeIndex,
        shuffledOrder: shuffle ? buildShuffledIndices(tracks.length, safeIndex) : []
      })
      activateTrack(tracks[safeIndex], true)
    },

    togglePlay: () => {
      ensureEngineInitialized()
      const state = get()
      if (!state.currentTrack) {
        if (state.queue.length > 0) {
          state.playQueue(state.queue, 0)
        }
        return
      }
      if (state.isPlaying) {
        state.pause()
      } else {
        state.play()
      }
    },

    play: () => {
      ensureEngineInitialized()
      if (!get().currentTrack) return
      set({ isPlaying: true })
      updateMediaSessionPlaybackState('playing')
      void audioEngine.play().then(() => syncAudioNodeRefs())
    },

    pause: () => {
      ensureEngineInitialized()
      set({ isPlaying: false })
      updateMediaSessionPlaybackState('paused')
      audioEngine.pause()
    },

    seek: (seconds) => {
      ensureEngineInitialized()
      const duration = get().duration
      const clamped = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds)
      set({ currentTime: clamped })
      audioEngine.seek(clamped)
      updateMediaSessionPosition(duration, clamped, get().audioEffect.speed)
    },

    nextTrack: (isAutoEnd = false) => {
      ensureEngineInitialized()
      const { queue, currentIndex, repeat, shuffle, shuffledOrder } = get()
      if (queue.length === 0) return

      if (isAutoEnd && repeat === 'one' && currentIndex >= 0 && queue[currentIndex]) {
        audioEngine.seek(0)
        set({ currentTime: 0, isPlaying: true })
        void audioEngine.play()
        return
      }

      if (shuffle && shuffledOrder.length === queue.length) {
        const pos = shuffledOrder.indexOf(currentIndex)
        const nextPos = pos + 1
        if (nextPos >= shuffledOrder.length) {
          if (repeat === 'all' || !isAutoEnd) {
            const wrappedIndex = shuffledOrder[0]
            set({ currentIndex: wrappedIndex })
            activateTrack(queue[wrappedIndex], true)
          } else {
            set({ isPlaying: false, currentTime: 0 })
            audioEngine.pause()
            audioEngine.seek(0)
            updateMediaSessionPlaybackState('paused')
          }
          return
        }
        const nextIndex = shuffledOrder[nextPos]
        set({ currentIndex: nextIndex })
        activateTrack(queue[nextIndex], true)
        return
      }

      const nextIndex = currentIndex + 1
      if (nextIndex >= queue.length) {
        if (repeat === 'all' || !isAutoEnd) {
          set({ currentIndex: 0 })
          activateTrack(queue[0], true)
        } else {
          set({ isPlaying: false, currentTime: 0 })
          audioEngine.pause()
          audioEngine.seek(0)
          updateMediaSessionPlaybackState('paused')
        }
        return
      }

      set({ currentIndex: nextIndex })
      activateTrack(queue[nextIndex], true)
    },

    prevTrack: () => {
      ensureEngineInitialized()
      const { queue, currentIndex, currentTime, shuffle, shuffledOrder } = get()
      if (queue.length === 0) return

      // Restart current track if played past 3 seconds
      if (currentTime > 3 && get().currentTrack) {
        get().seek(0)
        return
      }

      if (shuffle && shuffledOrder.length === queue.length) {
        const pos = shuffledOrder.indexOf(currentIndex)
        const prevPos = (pos - 1 + shuffledOrder.length) % shuffledOrder.length
        const prevIndex = shuffledOrder[prevPos]
        set({ currentIndex: prevIndex })
        activateTrack(queue[prevIndex], true)
        return
      }

      const prevIndex = (currentIndex - 1 + queue.length) % queue.length
      set({ currentIndex: prevIndex })
      activateTrack(queue[prevIndex], true)
    },

    setVolume: (volume) => {
      ensureEngineInitialized()
      const clamped = Math.max(0, Math.min(1, volume))
      if (clamped > 0) {
        lastNonZeroVolume = clamped
      }
      set({ volume: clamped, isMuted: clamped === 0 })
      audioEngine.setVolume(clamped)
      audioEngine.setMuted(clamped === 0)
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped))
        }
      } catch {
        // Ignore storage error
      }
    },

    toggleMute: () => {
      ensureEngineInitialized()
      const state = get()
      const nextMuted = !state.isMuted
      if (!nextMuted && state.volume === 0) {
        const restored = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.75
        set({ volume: restored, isMuted: false })
        audioEngine.setVolume(restored)
        audioEngine.setMuted(false)
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(VOLUME_STORAGE_KEY, String(restored))
          }
        } catch {
          // Ignore storage error
        }
        return
      }
      set({ isMuted: nextMuted })
      audioEngine.setMuted(nextMuted)
    },

    toggleShuffle: () => {
      const { shuffle, queue, currentIndex } = get()
      const nextShuffle = !shuffle
      set({
        shuffle: nextShuffle,
        shuffledOrder: nextShuffle ? buildShuffledIndices(queue.length, currentIndex) : []
      })
    },

    cycleRepeat: () => {
      const order: RepeatMode[] = ['off', 'all', 'one']
      const idx = order.indexOf(get().repeat)
      set({ repeat: order[(idx + 1) % order.length] })
    },

    setEffectPreset: (preset) => {
      ensureEngineInitialized()
      const target = AUDIO_EFFECT_PRESETS[preset]
      const next: AudioEffectState = {
        preset,
        speed: target.speed,
        reverb: target.reverb
      }
      set({ audioEffect: next })
      saveStoredAudioEffect(next)
      audioEngine.setAudioEffect(next.speed, next.reverb, true)
      updateMediaSessionPosition(get().duration, get().currentTime, next.speed)
    },

    setEffectParams: (params) => {
      ensureEngineInitialized()
      const prev = get().audioEffect
      const nextSpeed =
        params.speed !== undefined && Number.isFinite(params.speed)
          ? clampSpeed(params.speed)
          : prev.speed
      const nextReverb =
        params.reverb !== undefined && Number.isFinite(params.reverb)
          ? clampReverb(params.reverb)
          : prev.reverb
      const next: AudioEffectState = {
        preset: detectPreset(nextSpeed, nextReverb),
        speed: nextSpeed,
        reverb: nextReverb
      }
      set({ audioEffect: next })
      saveStoredAudioEffect(next)
      audioEngine.setAudioEffect(next.speed, next.reverb, false)
      updateMediaSessionPosition(get().duration, get().currentTime, next.speed)
    },

    resetEffect: () => {
      get().setEffectPreset('normal')
    },

    setLoudnessNormalization: (enabled) => {
      ensureEngineInitialized()
      const next = Boolean(enabled)
      set({ loudnessNormalization: next })
      audioEngine.setLoudnessNormalization(next)
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LOUDNESS_NORM_STORAGE_KEY, String(next))
        }
      } catch {
        // Ignore storage error
      }
    },

    setCrossfadeSeconds: (seconds) => {
      ensureEngineInitialized()
      const clamped = Number.isFinite(seconds)
        ? Math.round(Math.max(0, Math.min(12, seconds)))
        : 4
      set({ crossfadeSeconds: clamped })
      audioEngine.setCrossfadeSeconds(clamped)
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(CROSSFADE_STORAGE_KEY, String(clamped))
        }
      } catch {
        // Ignore storage error
      }
    },

    updateTrackLufs: (trackId, lufs) => {
      const { currentTrack, queue } = get()
      const nextQueue = queue.map((t) => (t.id === trackId ? { ...t, lufs } : t))
      const nextCurrent =
        currentTrack && currentTrack.id === trackId ? { ...currentTrack, lufs } : currentTrack
      set({ queue: nextQueue, currentTrack: nextCurrent })
      if (currentTrack && currentTrack.id === trackId) {
        audioEngine.updateActiveTrackLufs(lufs)
      }
    },

    updateTrackWaveform: (trackId, waveformJson) => {
      const { currentTrack, queue } = get()
      const nextQueue = queue.map((t) =>
        t.id === trackId ? { ...t, waveform_json: waveformJson } : t
      )
      const nextCurrent =
        currentTrack && currentTrack.id === trackId
          ? { ...currentTrack, waveform_json: waveformJson }
          : currentTrack
      set({ queue: nextQueue, currentTrack: nextCurrent })
    },

    setScreensaverOpen: (open) => {
      set({ isScreensaverOpen: open })
    },

    setAmbientGlowEnabled: (enabled) => {
      set({ ambientGlowEnabled: enabled })
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(AMBIENT_STORAGE_KEY, String(enabled))
        }
      } catch {
        // Ignore storage error
      }
    },

    syncQueueWithLibrary: (tracks) => {
      const { currentTrack, queue, shuffle } = get()
      const byId = new Map(tracks.map((t) => [t.id, t]))
      const filteredQueue = queue
        .filter((t) => byId.has(t.id))
        .map((t) => {
          const fresh = byId.get(t.id)
          if (!fresh) return t
          const lufsChanged = fresh.lufs !== undefined && fresh.lufs !== t.lufs
          const wfChanged =
            fresh.waveform_json !== undefined && fresh.waveform_json !== t.waveform_json
          if (!lufsChanged && !wfChanged) return t
          return {
            ...t,
            ...(lufsChanged ? { lufs: fresh.lufs } : {}),
            ...(wfChanged ? { waveform_json: fresh.waveform_json } : {})
          }
        })

      if (currentTrack && !byId.has(currentTrack.id)) {
        audioEngine.pause()
        void audioEngine.load(null, false)
        updateMediaSessionMetadata(null)
        updateMediaSessionPlaybackState('none')
        applyAmbientCssVars(DEFAULT_AMBIENT_COLOR)
        set({
          queue: filteredQueue,
          queueLabel: null,
          currentIndex: -1,
          currentTrack: null,
          isPlaying: false,
          currentTime: 0,
          duration: 0,
          ambientColor: DEFAULT_AMBIENT_COLOR,
          shuffledOrder: []
        })
        return
      }

      const freshCurrent = currentTrack ? byId.get(currentTrack.id) : undefined
      const currentLufsChanged = Boolean(
        currentTrack &&
          freshCurrent &&
          freshCurrent.lufs !== undefined &&
          freshCurrent.lufs !== currentTrack.lufs
      )
      const currentWfChanged = Boolean(
        currentTrack &&
          freshCurrent &&
          freshCurrent.waveform_json !== undefined &&
          freshCurrent.waveform_json !== currentTrack.waveform_json
      )
      const updatedCurrent =
        currentTrack && freshCurrent && (currentLufsChanged || currentWfChanged)
          ? {
              ...currentTrack,
              ...(currentLufsChanged ? { lufs: freshCurrent.lufs } : {}),
              ...(currentWfChanged ? { waveform_json: freshCurrent.waveform_json } : {})
            }
          : currentTrack
      if (updatedCurrent && currentLufsChanged) {
        audioEngine.updateActiveTrackLufs(updatedCurrent.lufs ?? null)
      }

      const nextIndex = currentTrack ? filteredQueue.findIndex((t) => t.id === currentTrack.id) : -1
      set({
        queue: filteredQueue,
        currentTrack: updatedCurrent,
        currentIndex: nextIndex,
        shuffledOrder: shuffle ? buildShuffledIndices(filteredQueue.length, nextIndex) : []
      })
    }
  }
})
