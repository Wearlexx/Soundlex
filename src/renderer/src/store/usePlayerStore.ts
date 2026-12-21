import { create } from 'zustand'
import type { Track } from '@shared/types'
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

const VOLUME_STORAGE_KEY = 'soundwave.volume'
const AMBIENT_STORAGE_KEY = 'soundwave.ambientGlow'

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
  setScreensaverOpen: (open: boolean) => void
  setAmbientGlowEnabled: (enabled: boolean) => void
  syncQueueWithLibrary: (tracks: Track[]) => void
}

let engineInitialized = false
let lastPositionSyncAt = 0
let lastNonZeroVolume = readStoredVolume() > 0 ? readStoredVolume() : 0.75

export const usePlayerStore = create<PlayerState>((set, get) => {
  const activateTrack = (track: Track, autoPlay: boolean): void => {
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
    void audioEngine.load(audioUrl, autoPlay)

    const coverUrl = toMediaUrl(track.cover_path)
    void extractDominantColor(coverUrl).then((color) => {
      if (get().currentTrack?.id === track.id) {
        set({ ambientColor: color })
        applyAmbientCssVars(color)
      }
    })
  }

  const ensureEngineInitialized = (): void => {
    if (engineInitialized) return
    engineInitialized = true

    const initialVolume = get().volume
    audioEngine.setVolume(initialVolume)
    audioEngine.setMuted(get().isMuted)
    applyAmbientCssVars(get().ambientColor)

    audioEngine.on({
      onTimeUpdate: (time) => {
        set({ currentTime: time })
        const now = Date.now()
        if (now - lastPositionSyncAt > 1000) {
          lastPositionSyncAt = now
          updateMediaSessionPosition(get().duration, time)
        }
      },
      onDurationChange: (duration) => {
        set({ duration })
        updateMediaSessionPosition(duration, get().currentTime)
      },
      onPlay: () => {
        set({ isPlaying: true })
        updateMediaSessionPlaybackState('playing')
      },
      onPause: () => {
        set({ isPlaying: false })
        updateMediaSessionPlaybackState('paused')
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
      void audioEngine.play()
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
      updateMediaSessionPosition(duration, clamped)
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
      const validIds = new Set(tracks.map((t) => t.id))
      const filteredQueue = queue.filter((t) => validIds.has(t.id))

      if (currentTrack && !validIds.has(currentTrack.id)) {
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

      const nextIndex = currentTrack ? filteredQueue.findIndex((t) => t.id === currentTrack.id) : -1
      set({
        queue: filteredQueue,
        currentIndex: nextIndex,
        shuffledOrder: shuffle ? buildShuffledIndices(filteredQueue.length, nextIndex) : []
      })
    }
  }
})
