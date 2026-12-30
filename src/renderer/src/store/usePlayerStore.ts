import { create } from 'zustand'
import type {
  AnalyticsEffectMode,
  AudioEffectPreset,
  AudioEffectState,
  Track
} from '@shared/types'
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
import { getOnlineApiBase } from '@renderer/services/cloudApi'

export type RepeatMode = 'off' | 'all' | 'one'

export const AUDIO_EFFECT_PRESETS = {
  normal: { speed: 1.0, reverb: 0 },
  slowed: { speed: 0.85, reverb: 35 },
  nightcore: { speed: 1.22, reverb: 5 }
} as const

export const EQ_PRESETS: Array<{ id: string; label: string; gains: number[] }> = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0] },
  { id: 'bass', label: 'Bass Boost', gains: [7, 4, -1, 1, 2] },
  { id: 'vocal', label: 'Вокал', gains: [-2, 1, 4, 4, 1] },
  { id: 'club', label: 'Клуб', gains: [6, 3, -2, 3, 5] },
  { id: 'crystal', label: 'Кристал', gains: [1, -1, 1, 5, 6] }
]

const VOLUME_STORAGE_KEY = 'soundwave.volume'
const AMBIENT_STORAGE_KEY = 'soundwave.ambientGlow'
const AUDIO_EFFECT_STORAGE_KEY = 'soundwave.audioEffect'
const LOUDNESS_NORM_STORAGE_KEY = 'soundwave.loudnessNormalization'
const CROSSFADE_STORAGE_KEY = 'soundwave.crossfadeSeconds'
const EQ_BANDS_STORAGE_KEY = 'soundwave.eqBands'
const SPATIAL_8D_STORAGE_KEY = 'soundlex.spatial8D'

function readStoredSpatial8D(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(SPATIAL_8D_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function clampEqGain(db: number): number {
  return Math.round(Math.max(-10, Math.min(10, db)) * 2) / 2
}

function detectEqPreset(gains: number[]): string {
  for (const p of EQ_PRESETS) {
    if (p.gains.every((v, idx) => Math.abs((gains[idx] ?? 0) - v) < 0.1)) {
      return p.id
    }
  }
  return 'custom'
}

function readStoredEqBands(): number[] {
  try {
    if (typeof localStorage === 'undefined') return [0, 0, 0, 0, 0]
    const raw = localStorage.getItem(EQ_BANDS_STORAGE_KEY)
    if (!raw) return [0, 0, 0, 0, 0]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length !== 5) return [0, 0, 0, 0, 0]
    return parsed.map((v) => (typeof v === 'number' && Number.isFinite(v) ? clampEqGain(v) : 0))
  } catch {
    return [0, 0, 0, 0, 0]
  }
}

function saveStoredEqBands(gains: number[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EQ_BANDS_STORAGE_KEY, JSON.stringify(gains))
    }
  } catch {
    // Ignore storage error
  }
}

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
  eqBands: number[]
  eqPreset: string
  spatial8D: boolean
  vocalRemoval: number
  karaokeMode: 'off' | 'loading' | 'instrumental' | 'dsp'
  loopA: number | null
  loopB: number | null
  loudnessNormalization: boolean
  crossfadeSeconds: number
  audioContext: AudioContext | null
  mediaSourceNode: MediaElementAudioSourceNode | null
  lastError: string | null
  isCurrentTrackPreview: boolean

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
  setEqBand: (index: number, db: number) => void
  setEqPreset: (presetId: string) => void
  resetEq: () => void
  setSpatial8D: (enabled: boolean) => void
  toggleSpatial8D: () => void
  setVocalRemoval: (amount: number) => void
  toggleKaraokeMinus: () => Promise<void>
  toggleLoopPoint: () => void
  clearLoop: () => void
  playNext: (track: Track) => void
  moveQueueItem: (fromIndex: number, toIndex: number) => void
  removeFromQueue: (trackId: number) => void
  clearUpcomingQueue: () => void
  shuffleUpcomingQueue: () => void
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
let previewNoticeShown = false
const discoverOrigin = new Map<number, string>()
const discoverDirectUrl = new Map<number, string>()
const discoverCacheFallback = new Set<number>()
const discoverRetried = new Set<number>()
const localFallbackAttempted = new Set<number>()

const WEBPAGE_SOURCE_HOSTS = [
  'music.yandex.',
  'vk.com',
  'vk.ru',
  'youtube.com',
  'youtu.be',
  'open.spotify.com',
  'soundcloud.com',
  'music.apple.com',
  't.me'
]

function isPlayableDirectAudioUrl(url: string): boolean {
  const lower = url.toLowerCase()
  if (
    lower.startsWith('media://') ||
    lower.startsWith('blob:') ||
    lower.startsWith('file://') ||
    lower.includes('/api/discover/cached-stream') ||
    lower.includes('/api/stream') ||
    lower.includes('/api/karaoke/')
  ) {
    return true
  }
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    return !WEBPAGE_SOURCE_HOSTS.some((host) => lower.includes(host))
  }
  return false
}

function buildDiscoverOriginFromTrack(track: Track): string {
  return `discover://${encodeURIComponent(
    JSON.stringify({
      title: track.title || '',
      artist: track.artist || '',
      source_url: track.source_url ?? null,
      ym_id: null
    })
  )}`
}

// --- Real-time Listening Analytics Tracker (main window only) ---
interface ListeningSession {
  trackId: number
  startedAtIso: string
  dbRowId: number | null
  pendingCreate: Promise<number | null> | null
  lastPlayStartMs: number | null
  accumulatedSec: number
  activeMode: AnalyticsEffectMode
  modeSeconds: Record<AnalyticsEffectMode, number>
  wasRepeated: boolean
}

let activeSession: ListeningSession | null = null
let lastEndedTrackId: number | null = null
let lastCheckpointCheckAt = 0
let unloadListenerAttached = false

function isSecondaryRendererWindow(): boolean {
  if (typeof window === 'undefined' || !window.location?.search) return false
  try {
    const mode = new URLSearchParams(window.location.search).get('mode')
    return mode === 'widget' || mode === 'screensaver'
  } catch {
    return false
  }
}

function mapEffectToAnalyticsMode(effect: AudioEffectState): AnalyticsEffectMode {
  if (effect.preset === 'slowed') return 'Slowed + Reverb'
  if (effect.preset === 'nightcore') return 'Nightcore'
  if (effect.preset === 'normal') return 'Normal'
  if (effect.speed < 0.96 || effect.reverb >= 20) return 'Slowed + Reverb'
  if (effect.speed > 1.08) return 'Nightcore'
  return 'Normal'
}

function getDominantMode(session: ListeningSession): AnalyticsEffectMode {
  let best: AnalyticsEffectMode = session.activeMode
  let bestSec = -1
  for (const mode of ['Normal', 'Slowed + Reverb', 'Nightcore'] as const) {
    if (session.modeSeconds[mode] > bestSec) {
      bestSec = session.modeSeconds[mode]
      best = mode
    }
  }
  return best
}

function snapshotSessionTotals(session: ListeningSession): {
  totalSeconds: number
  dominantMode: AnalyticsEffectMode
} {
  const liveDelta =
    session.lastPlayStartMs !== null ? Math.max(0, (Date.now() - session.lastPlayStartMs) / 1000) : 0
  const totalSeconds = session.accumulatedSec + liveDelta
  const effectiveModes: Record<AnalyticsEffectMode, number> = {
    Normal: session.modeSeconds.Normal,
    'Slowed + Reverb': session.modeSeconds['Slowed + Reverb'],
    Nightcore: session.modeSeconds.Nightcore
  }
  effectiveModes[session.activeMode] += liveDelta
  let best: AnalyticsEffectMode = session.activeMode
  let bestSec = -1
  for (const mode of ['Normal', 'Slowed + Reverb', 'Nightcore'] as const) {
    if (effectiveModes[mode] > bestSec) {
      bestSec = effectiveModes[mode]
      best = mode
    }
  }
  return { totalSeconds, dominantMode: best }
}

function bankSessionElapsed(session: ListeningSession): void {
  if (session.lastPlayStartMs === null) return
  const deltaSec = Math.max(0, (Date.now() - session.lastPlayStartMs) / 1000)
  session.lastPlayStartMs = null
  if (deltaSec <= 0) return
  // Guard against clock jumps/sleep
  const clamped = Math.min(deltaSec, 6 * 60 * 60)
  session.accumulatedSec += clamped
  session.modeSeconds[session.activeMode] += clamped
}

function resumeSessionClock(session: ListeningSession, mode: AnalyticsEffectMode): void {
  if (session.lastPlayStartMs !== null) {
    bankSessionElapsed(session)
  }
  session.activeMode = mode
  session.lastPlayStartMs = Date.now()
}

function switchSessionMode(nextMode: AnalyticsEffectMode): void {
  if (!activeSession || activeSession.activeMode === nextMode) return
  const wasRunning = activeSession.lastPlayStartMs !== null
  if (wasRunning) {
    bankSessionElapsed(activeSession)
    activeSession.activeMode = nextMode
    activeSession.lastPlayStartMs = Date.now()
  } else {
    activeSession.activeMode = nextMode
  }
}

async function checkpointSession(
  session: ListeningSession,
  forceCommitShort = false
): Promise<void> {
  if (isSecondaryRendererWindow()) return
  if (typeof window === 'undefined' || !window.api?.analytics) return

  const { totalSeconds, dominantMode } = snapshotSessionTotals(session)
  const threshold = forceCommitShort ? 3 : 20
  if (session.dbRowId === null && totalSeconds < threshold) return

  if (session.dbRowId !== null) {
    try {
      await window.api.analytics.updatePlay(
        session.dbRowId,
        totalSeconds,
        dominantMode,
        session.wasRepeated
      )
    } catch {
      // Ignore transient IPC errors
    }
    return
  }

  if (session.pendingCreate) {
    await session.pendingCreate
    if (session.dbRowId !== null) {
      const latest = snapshotSessionTotals(session)
      try {
        await window.api.analytics.updatePlay(
          session.dbRowId,
          latest.totalSeconds,
          latest.dominantMode,
          session.wasRepeated
        )
      } catch {
        // Ignore
      }
    }
    return
  }

  const createPromise = window.api.analytics
    .recordPlay({
      trackId: session.trackId,
      playedAt: session.startedAtIso,
      secondsListened: totalSeconds,
      effectMode: dominantMode,
      wasRepeated: session.wasRepeated
    })
    .then((id) => {
      session.dbRowId = id
      return id
    })
    .catch(() => null)
    .finally(() => {
      session.pendingCreate = null
    })

  session.pendingCreate = createPromise
  await createPromise
}

function finalizeActiveSession(forceCommitShort: boolean): void {
  const prev = activeSession
  if (!prev) return
  bankSessionElapsed(prev)
  activeSession = null
  void checkpointSession(prev, forceCommitShort)
}

function startNewSession(
  trackId: number,
  effect: AudioEffectState,
  autoPlay: boolean,
  wasRepeated = false
): void {
  if (isSecondaryRendererWindow() || !Number.isFinite(trackId) || trackId <= 0) {
    activeSession = null
    return
  }
  const mode = mapEffectToAnalyticsMode(effect)
  activeSession = {
    trackId,
    startedAtIso: new Date().toISOString(),
    dbRowId: null,
    pendingCreate: null,
    lastPlayStartMs: autoPlay ? Date.now() : null,
    accumulatedSec: 0,
    activeMode: mode,
    modeSeconds: {
      Normal: 0,
      'Slowed + Reverb': 0,
      Nightcore: 0
    },
    wasRepeated
  }
}

export async function flushCurrentListeningSession(): Promise<void> {
  if (isSecondaryRendererWindow() || !activeSession) return
  await checkpointSession(activeSession, false)
}

function ensureUnloadFlushAttached(): void {
  if (unloadListenerAttached || isSecondaryRendererWindow() || typeof window === 'undefined') {
    return
  }
  unloadListenerAttached = true
  window.addEventListener('beforeunload', () => {
    if (!activeSession || !window.api?.analytics) return
    bankSessionElapsed(activeSession)
    const total = activeSession.accumulatedSec
    if (activeSession.dbRowId !== null || total >= 20) {
      window.api.analytics.flushPlay({
        id: activeSession.dbRowId,
        input: {
          trackId: activeSession.trackId,
          playedAt: activeSession.startedAtIso,
          secondsListened: total,
          effectMode: getDominantMode(activeSession),
          wasRepeated: activeSession.wasRepeated
        }
      })
    }
  })
}

export const usePlayerStore = create<PlayerState>((set, get) => {
  const resolveDiscover = async (
    track: Track,
    discoverUrl: string,
    autoPlay: boolean,
    fadeDurationSec: number,
    force = false
  ): Promise<void> => {
    try {
      const rawJson = decodeURIComponent(discoverUrl.slice('discover://'.length))
      const meta = JSON.parse(rawJson) as {
        title?: string
        artist?: string
        source_url?: string | null
        ym_id?: string | null
      }
      const localBase =
        typeof window !== 'undefined' && window.api?.backend?.getUrl
          ? await window.api.backend.getUrl()
          : 'http://127.0.0.1:18473'
      const { baseUrl: base } = await getOnlineApiBase(localBase)
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 20000)
      let res: Response
      try {
        res = await fetch(`${base}/api/discover/resolve-stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            title: meta.title || track.title,
            artist: meta.artist || track.artist,
            source_url: meta.source_url ?? null,
            ym_id: meta.ym_id ?? null,
            expected_duration: Number(track.duration || 0),
            force_refresh: force
          })
        })
      } finally {
        clearTimeout(timer)
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string }
        throw new Error(err.detail || 'Поток недоступен')
      }
      const data = (await res.json()) as {
        stream_url: string
        duration?: number
        is_preview?: boolean
      }
      if (get().currentTrack?.id !== track.id) return
      if (data.is_preview && !previewNoticeShown) {
        previewNoticeShown = true
        void import('@renderer/store/useAppStore').then(({ useAppStore }) => {
          useAppStore
            .getState()
            .showToast(
              'Играет 30с превью (YouTube ограничен по IP). Для полных треков добавьте Яндекс Токен или прокси в Настройках.',
              'info'
            )
        })
      }
      const rawResolvedUrl = `${base}${data.stream_url}`
      discoverDirectUrl.set(track.id, rawResolvedUrl)
      const cacheKey = Math.abs(track.id)
      const cachedUrl = `${localBase}/api/discover/cached-stream?key=${cacheKey}&url=${encodeURIComponent(rawResolvedUrl)}`
      const resolvedDuration = track.duration > 0 ? track.duration : data.duration || 0
      set((s) => ({
        currentTrack: s.currentTrack
          ? { ...s.currentTrack, source_url: cachedUrl, duration: resolvedDuration }
          : null,
        duration: resolvedDuration,
        isCurrentTrackPreview: Boolean(data.is_preview),
        queue: s.queue.map((q) =>
          q.id === track.id ? { ...q, source_url: cachedUrl, duration: resolvedDuration } : q
        )
      }))
      void audioEngine.transitionTo(cachedUrl, {
        autoPlay,
        fadeDurationSec: autoPlay ? fadeDurationSec : 0,
        lufs: track.lufs ?? null
      })
    } catch (err) {
      if (get().currentTrack?.id === track.id) {
        set({
          isPlaying: false,
          lastError:
            err instanceof Error
              ? err.message
              : 'Не удалось воспроизвести трек — попробуйте другой источник или включите прокси/VPN'
        })
      }
    }
  }

  const activateTrack = (
    track: Track,
    autoPlay: boolean,
    fadeDurationSec = MANUAL_MICRO_CROSSFADE_SEC,
    options?: { wasAutoEnd?: boolean; forceRepeat?: boolean }
  ): void => {
    const prevTrackId = get().currentTrack?.id ?? null
    const wasRepeated = Boolean(
      options?.forceRepeat ||
        (prevTrackId === track.id && options?.wasAutoEnd) ||
        lastEndedTrackId === track.id
    )
    if (prevTrackId !== null) {
      finalizeActiveSession(Boolean(options?.wasAutoEnd) || true)
      if (options?.wasAutoEnd) {
        lastEndedTrackId = prevTrackId
      } else if (prevTrackId !== track.id) {
        lastEndedTrackId = null
      }
    }
    startNewSession(track.id, get().audioEffect, autoPlay, wasRepeated)

    set({
      currentTrack: track,
      currentTime: 0,
      duration: track.duration || 0,
      loopA: null,
      loopB: null,
      isPlaying: autoPlay,
      lastError: null,
      isCurrentTrackPreview: false
    })

    updateMediaSessionMetadata(track)
    updateMediaSessionPlaybackState(autoPlay ? 'playing' : 'paused')

    localFallbackAttempted.delete(track.id)
    const audioUrl = getTrackAudioUrl(track)
    if (audioUrl && audioUrl.startsWith('discover://')) {
      discoverOrigin.set(track.id, audioUrl)
      discoverCacheFallback.delete(track.id)
      discoverRetried.delete(track.id)
      void resolveDiscover(track, audioUrl, autoPlay, fadeDurationSec, false)
    } else if (!audioUrl || !isPlayableDirectAudioUrl(audioUrl)) {
      const origin = buildDiscoverOriginFromTrack(track)
      discoverOrigin.set(track.id, origin)
      discoverCacheFallback.delete(track.id)
      discoverRetried.delete(track.id)
      void resolveDiscover(track, origin, autoPlay, fadeDurationSec, false)
    } else {
      void audioEngine.transitionTo(audioUrl, {
        autoPlay,
        fadeDurationSec: autoPlay ? fadeDurationSec : 0,
        lufs: track.lufs ?? null
      })
    }

    // Background prefetch next discover:// track so transitions are instant
    setTimeout(() => {
      try {
        if (get().currentTrack?.id !== track.id) return
        const next = resolveNextAutoTrack()
        const nextUrl = next?.track ? getTrackAudioUrl(next.track) : null
        if (!next || !nextUrl || !nextUrl.startsWith('discover://')) return
        const nextMeta = JSON.parse(decodeURIComponent(nextUrl.slice('discover://'.length))) as {
          title?: string
          artist?: string
          source_url?: string | null
          ym_id?: string | null
        }
        void (async () => {
          const localBase =
            typeof window !== 'undefined' && window.api?.backend?.getUrl
              ? await window.api.backend.getUrl()
              : 'http://127.0.0.1:18473'
          const { baseUrl: base } = await getOnlineApiBase(localBase)
          const pCtrl = new AbortController()
          const pTimer = setTimeout(() => pCtrl.abort(), 10000)
          void fetch(`${base}/api/discover/prefetch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: pCtrl.signal,
            body: JSON.stringify({
              title: nextMeta.title || next.track.title,
              artist: nextMeta.artist || next.track.artist,
              source_url: nextMeta.source_url ?? null,
              ym_id: nextMeta.ym_id ?? null,
              expected_duration: Number(next.track.duration || 0)
            })
          })
            .catch(() => {})
            .finally(() => clearTimeout(pTimer))
        })()
      } catch {
        // Non-fatal
      }
    }, 1500)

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
    ensureUnloadFlushAttached()

    const initialVolume = get().volume
    const initialEffect = get().audioEffect
    audioEngine.setVolume(initialVolume)
    audioEngine.setMuted(get().isMuted)
    audioEngine.setLoudnessNormalization(get().loudnessNormalization)
    audioEngine.setCrossfadeSeconds(get().crossfadeSeconds)
    audioEngine.setAudioEffect(initialEffect.speed, initialEffect.reverb, false)
    audioEngine.setEqBands(get().eqBands)
    audioEngine.setSpatial8D(get().spatial8D)
    applyAmbientCssVars(get().ambientColor)

    audioEngine.on({
      onTimeUpdate: (time) => {
        const { loopA, loopB } = get()
        if (loopA !== null && loopB !== null && time >= loopB) {
          get().seek(loopA)
          return
        }
        set({ currentTime: time })
        const now = Date.now()
        if (now - lastPositionSyncAt > 1000) {
          lastPositionSyncAt = now
          updateMediaSessionPosition(get().duration, time, get().audioEffect.speed)
        }
        if (activeSession && now - lastCheckpointCheckAt > 2000) {
          lastCheckpointCheckAt = now
          const snap = snapshotSessionTotals(activeSession)
          if (snap.totalSeconds >= 20) {
            void checkpointSession(activeSession, false)
          }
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
        const curTrack = get().currentTrack
        if (curTrack) {
          const mode = mapEffectToAnalyticsMode(get().audioEffect)
          if (!activeSession || activeSession.trackId !== curTrack.id) {
            startNewSession(curTrack.id, get().audioEffect, true, false)
          } else {
            resumeSessionClock(activeSession, mode)
          }
        }
      },
      onPause: () => {
        set({ isPlaying: false })
        updateMediaSessionPlaybackState('paused')
        if (activeSession) {
          bankSessionElapsed(activeSession)
          if (activeSession.dbRowId !== null || activeSession.accumulatedSec >= 20) {
            void checkpointSession(activeSession, false)
          }
        }
      },
      onCrossfadeTrigger: (fadeDurationSec) => {
        const next = resolveNextAutoTrack()
        if (!next) return
        const isRepeatOne = get().repeat === 'one' && next.track.id === get().currentTrack?.id
        set({ currentIndex: next.index })
        activateTrack(next.track, true, fadeDurationSec, {
          wasAutoEnd: true,
          forceRepeat: isRepeatOne
        })
      },
      onEnded: () => {
        get().nextTrack(true)
      },
      onError: (_message) => {
        const current = get().currentTrack
        if (current) {
          const directUrl = discoverDirectUrl.get(current.id)
          if (
            directUrl &&
            current.source_url?.includes('/api/discover/cached-stream') &&
            !discoverCacheFallback.has(current.id)
          ) {
            discoverCacheFallback.add(current.id)
            set((s) => ({
              currentTrack: s.currentTrack ? { ...s.currentTrack, source_url: directUrl } : null
            }))
            void audioEngine.transitionTo(directUrl, {
              autoPlay: true,
              fadeDurationSec: 0,
              lufs: current.lufs ?? null
            })
            return
          }
          const origin = discoverOrigin.get(current.id)
          if (origin && !discoverRetried.has(current.id)) {
            discoverRetried.add(current.id)
            void resolveDiscover(current, origin, true, 0, true)
            return
          }
          if (!localFallbackAttempted.has(current.id)) {
            localFallbackAttempted.add(current.id)
            const fallbackOrigin = buildDiscoverOriginFromTrack(current)
            discoverOrigin.set(current.id, fallbackOrigin)
            discoverRetried.add(current.id)
            void resolveDiscover(current, fallbackOrigin, true, 0, true)
            return
          }
        }
        set({
          isPlaying: false,
          lastError: 'Не удалось воспроизвести трек — попробуйте другой источник или включите прокси/VPN'
        })
        updateMediaSessionPlaybackState('paused')
        if (activeSession) {
          bankSessionElapsed(activeSession)
          void checkpointSession(activeSession, false)
        }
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
    eqBands: readStoredEqBands(),
    eqPreset: detectEqPreset(readStoredEqBands()),
    spatial8D: readStoredSpatial8D(),
    vocalRemoval: 0,
    karaokeMode: 'off',
    loopA: null,
    loopB: null,
    loudnessNormalization: readStoredLoudnessNorm(),
    crossfadeSeconds: readStoredCrossfadeSeconds(),
    audioContext: null,
    mediaSourceNode: null,
    lastError: null,
    isCurrentTrackPreview: false,

    playTrack: (track, contextQueue, contextLabel) => {
      ensureEngineInitialized()
      if (get().karaokeMode !== 'off' || get().vocalRemoval !== 0) {
        set({ karaokeMode: 'off', vocalRemoval: 0 })
        audioEngine.setVocalRemoval(0)
      }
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
        const repeatedTrack = queue[currentIndex]
        finalizeActiveSession(true)
        lastEndedTrackId = repeatedTrack.id
        startNewSession(repeatedTrack.id, get().audioEffect, true, true)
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
            activateTrack(queue[wrappedIndex], true, MANUAL_MICRO_CROSSFADE_SEC, {
              wasAutoEnd: isAutoEnd
            })
          } else {
            finalizeActiveSession(true)
            set({ isPlaying: false, currentTime: 0 })
            audioEngine.pause()
            audioEngine.seek(0)
            updateMediaSessionPlaybackState('paused')
          }
          return
        }
        const nextIndex = shuffledOrder[nextPos]
        set({ currentIndex: nextIndex })
        activateTrack(queue[nextIndex], true, MANUAL_MICRO_CROSSFADE_SEC, {
          wasAutoEnd: isAutoEnd
        })
        return
      }

      const nextIndex = currentIndex + 1
      if (nextIndex >= queue.length) {
        if (repeat === 'all' || !isAutoEnd) {
          set({ currentIndex: 0 })
          activateTrack(queue[0], true, MANUAL_MICRO_CROSSFADE_SEC, {
            wasAutoEnd: isAutoEnd
          })
        } else {
          finalizeActiveSession(true)
          set({ isPlaying: false, currentTime: 0 })
          audioEngine.pause()
          audioEngine.seek(0)
          updateMediaSessionPlaybackState('paused')
        }
        return
      }

      set({ currentIndex: nextIndex })
      activateTrack(queue[nextIndex], true, MANUAL_MICRO_CROSSFADE_SEC, {
        wasAutoEnd: isAutoEnd
      })
    },

    prevTrack: () => {
      ensureEngineInitialized()
      const { queue, currentIndex, currentTime, shuffle, shuffledOrder } = get()
      if (queue.length === 0) return

      // Restart current track if played past 3 seconds
      if (currentTime > 3 && get().currentTrack) {
        if (activeSession) {
          activeSession.wasRepeated = true
        }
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
      switchSessionMode(mapEffectToAnalyticsMode(next))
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
      switchSessionMode(mapEffectToAnalyticsMode(next))
      audioEngine.setAudioEffect(next.speed, next.reverb, false)
      updateMediaSessionPosition(get().duration, get().currentTime, next.speed)
    },

    resetEffect: () => {
      get().setEffectPreset('normal')
    },

    setEqBand: (index, db) => {
      if (index < 0 || index > 4) return
      ensureEngineInitialized()
      const next = get().eqBands.slice()
      next[index] = clampEqGain(db)
      set({ eqBands: next, eqPreset: detectEqPreset(next) })
      saveStoredEqBands(next)
      audioEngine.setEqBands(next)
    },

    setEqPreset: (presetId) => {
      const found = EQ_PRESETS.find((p) => p.id === presetId)
      if (!found) return
      ensureEngineInitialized()
      const next = found.gains.slice()
      set({ eqBands: next, eqPreset: found.id })
      saveStoredEqBands(next)
      audioEngine.setEqBands(next)
    },

    resetEq: () => {
      get().setEqPreset('flat')
    },

    setSpatial8D: (enabled) => {
      ensureEngineInitialized()
      const next = Boolean(enabled)
      set({ spatial8D: next })
      audioEngine.setSpatial8D(next)
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(SPATIAL_8D_STORAGE_KEY, String(next))
        }
      } catch {
        // Ignore storage error
      }
    },

    toggleSpatial8D: () => {
      get().setSpatial8D(!get().spatial8D)
    },

    setVocalRemoval: (amount) => {
      ensureEngineInitialized()
      const clamped = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0))
      set({ vocalRemoval: clamped })
      audioEngine.setVocalRemoval(clamped)
    },

    toggleKaraokeMinus: async () => {
      ensureEngineInitialized()
      const st = get()
      const track = st.currentTrack
      if (!track || st.karaokeMode === 'loading') return

      // Store original audio src on the window global per track id so toggling off restores it cleanly
      const origMap = (
        (window as unknown as { __sxOrigAudio?: Record<number, string> }).__sxOrigAudio ??= {}
      )

      if (st.karaokeMode !== 'off') {
        const savedSrc = origMap[track.id]
        const resumeAt = st.currentTime
        const wasPlaying = st.isPlaying
        set({ karaokeMode: 'off', vocalRemoval: 0 })
        audioEngine.setVocalRemoval(0)
        if (savedSrc && st.karaokeMode === 'instrumental') {
          delete origMap[track.id]
          await audioEngine.swapSourceUrl(savedSrc, resumeAt, wasPlaying)
        }
        return
      }

      const startTime = st.currentTime
      const wasPlaying = st.isPlaying
      const currentSrc = audioEngine.getActiveAudioSrc()
      if (currentSrc) origMap[track.id] = currentSrc
      set({ karaokeMode: 'loading' })

      // 1. Primary: TRUE local AI vocal separation (UVR-MDX-NET-Inst_HQ_3) on the exact current track!
      try {
        const { useImportStore } = await import('@renderer/store/useImportStore')
        const { useAppStore } = await import('@renderer/store/useAppStore')
        const bUrl = useImportStore.getState().backendUrl
        if (useImportStore.getState().backendOnline && bUrl) {
          useAppStore
            .getState()
            .showToast('AI отделяет вокал из трека (10–25 сек, первый раз скачается модель 64 МБ)...', 'info')
          const aiRes = await fetch(`${bUrl}/api/karaoke/separate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              track_id: track.id > 0 ? track.id : null,
              audio_url: currentSrc.startsWith('http') ? currentSrc : null,
              title: track.title,
              artist: track.artist || ''
            })
          })
          if (get().currentTrack?.id !== track.id) return
          if (aiRes.ok) {
            const aiData = (await aiRes.json()) as {
              found?: boolean
              stream_url?: string
              cached?: boolean
              elapsed_sec?: number
            }
            if (aiData.found && aiData.stream_url) {
              const fullAiUrl = aiData.stream_url.startsWith('http')
                ? aiData.stream_url
                : `${bUrl}${aiData.stream_url}`
              const latestTime = get().currentTime
              const latestPlaying = get().isPlaying
              set({ vocalRemoval: 0, karaokeMode: 'instrumental' })
              audioEngine.setVocalRemoval(0)
              await audioEngine.swapSourceUrl(fullAiUrl, latestTime, latestPlaying)
              useAppStore
                .getState()
                .showToast(
                  aiData.cached
                    ? 'AI-минус загружен из кэша!'
                    : `AI-минус готов${aiData.elapsed_sec ? ` за ${aiData.elapsed_sec}с` : ''}!`,
                  'success'
                )
              return
            }
          }
        }
      } catch {
        // Fall through to Cloud DE instrumental search
      }

      // 2. Fallback: Cloud DE official instrumental search
      try {
        const res = await fetch('https://2-26-80-220.sslip.io/api/discover/resolve-instrumental', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: track.title,
            artist: track.artist || '',
            expected_duration: Number(st.duration || track.duration || 0)
          })
        })
        if (get().currentTrack?.id !== track.id) return
        if (res.ok) {
          const data = (await res.json()) as {
            found?: boolean
            stream_url?: string
            matched_title?: string
          }
          if (data.found && data.stream_url) {
            const fullUrl = data.stream_url.startsWith('http')
              ? data.stream_url
              : `https://2-26-80-220.sslip.io${data.stream_url}`
            set({ vocalRemoval: 0, karaokeMode: 'instrumental' })
            audioEngine.setVocalRemoval(0)
            await audioEngine.swapSourceUrl(fullUrl, startTime, wasPlaying)
            return
          }
        }
      } catch {
        // Fall through to Mid-Side DSP
      }

      if (get().currentTrack?.id !== track.id) return
      set({ vocalRemoval: 1, karaokeMode: 'dsp' })
      audioEngine.setVocalRemoval(1)
    },

    toggleLoopPoint: () => {
      const { loopA, loopB, currentTime, currentTrack } = get()
      if (!currentTrack) return
      if (loopA === null) {
        set({ loopA: Math.max(0, currentTime), loopB: null })
      } else if (loopB === null) {
        if (currentTime > loopA + 1) {
          set({ loopB: currentTime })
        } else {
          set({ loopA: null, loopB: null })
        }
      } else {
        set({ loopA: null, loopB: null })
      }
    },

    clearLoop: () => {
      set({ loopA: null, loopB: null })
    },

    playNext: (track) => {
      const { queue, currentTrack } = get()
      if (!currentTrack || queue.length === 0) {
        get().playTrack(track, [track])
        return
      }
      if (track.id === currentTrack.id) return
      const curIdx = queue.findIndex((t) => t.id === currentTrack.id)
      const filtered = queue.filter((t) => t.id !== track.id)
      const newCurIdx = filtered.findIndex((t) => t.id === currentTrack.id)
      const insertAt = newCurIdx >= 0 ? newCurIdx + 1 : curIdx >= 0 ? curIdx + 1 : 0
      const nextQueue = [
        ...filtered.slice(0, insertAt),
        track,
        ...filtered.slice(insertAt)
      ]
      set({
        queue: nextQueue,
        currentIndex: newCurIdx >= 0 ? newCurIdx : get().currentIndex,
        shuffledOrder: get().shuffle
          ? buildShuffledIndices(nextQueue.length, Math.max(0, newCurIdx))
          : []
      })
    },

    moveQueueItem: (fromIndex, toIndex) => {
      const { queue, currentTrack } = get()
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= queue.length ||
        toIndex >= queue.length ||
        fromIndex === toIndex
      ) {
        return
      }
      const nextQueue = queue.slice()
      const [moved] = nextQueue.splice(fromIndex, 1)
      nextQueue.splice(toIndex, 0, moved)
      const nextIdx = currentTrack ? nextQueue.findIndex((t) => t.id === currentTrack.id) : -1
      set({
        queue: nextQueue,
        currentIndex: nextIdx,
        shuffledOrder: get().shuffle && nextIdx >= 0 ? buildShuffledIndices(nextQueue.length, nextIdx) : []
      })
    },

    removeFromQueue: (trackId) => {
      const { queue, currentTrack } = get()
      if (currentTrack?.id === trackId) return
      const nextQueue = queue.filter((t) => t.id !== trackId)
      const nextIdx = currentTrack ? nextQueue.findIndex((t) => t.id === currentTrack.id) : -1
      set({
        queue: nextQueue,
        currentIndex: nextIdx,
        shuffledOrder: get().shuffle && nextIdx >= 0 ? buildShuffledIndices(nextQueue.length, nextIdx) : []
      })
    },

    clearUpcomingQueue: () => {
      const { currentTrack } = get()
      if (!currentTrack) {
        set({ queue: [], currentIndex: -1, shuffledOrder: [] })
        return
      }
      set({
        queue: [currentTrack],
        currentIndex: 0,
        shuffledOrder: []
      })
    },

    shuffleUpcomingQueue: () => {
      const { queue, currentTrack } = get()
      if (!currentTrack || queue.length <= 2) return
      const curIdx = queue.findIndex((t) => t.id === currentTrack.id)
      if (curIdx < 0 || curIdx >= queue.length - 2) return
      const head = queue.slice(0, curIdx + 1)
      const tail = queue.slice(curIdx + 1)
      for (let i = tail.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[tail[i], tail[j]] = [tail[j], tail[i]]
      }
      set({
        queue: [...head, ...tail],
        currentIndex: curIdx,
        shuffledOrder: []
      })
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
