import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronDown,
  Disc3,
  Eye,
  EyeOff,
  Film,
  Headphones,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type {
  LyricsResult,
  MusicVideoResult,
  PlayerSyncState,
  ThemeConfig,
  Track,
  VideoCandidate
} from '@shared/types'
import { EQ_PRESETS } from '@renderer/store/usePlayerStore'
import { KaraokeOverlay } from '@renderer/components/KaraokeOverlay'
import { SeekBar } from '@renderer/components/SeekBar'
import { rgbToCss } from '@renderer/utils/colorExtractor'
import { getOnlineApiBase } from '@renderer/services/cloudApi'
import {
  formatClockTime,
  formatRussianDate,
  toMediaUrl
} from '@renderer/utils/format'

const INITIAL_STATE: PlayerSyncState = {
  track: null,
  queue: [],
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.75,
  isMuted: false,
  shuffle: false,
  repeat: 'off',
  ambientColor: { r: 29, g: 185, b: 84 },
  sourceLabel: 'Soundlex',
  audioEffect: { preset: 'normal', speed: 1.0, reverb: 0 }
}

const SCREENSAVER_EFFECT_PRESETS: Array<{
  id: 'normal' | 'slowed' | 'nightcore'
  label: string
  activeClass: string
}> = [
  {
    id: 'normal',
    label: 'Normal',
    activeClass: 'border-white/25 bg-white/[0.16] text-white'
  },
  {
    id: 'slowed',
    label: 'Slowed',
    activeClass:
      'border-violet-400/60 bg-violet-500/25 text-violet-200 shadow-[0_0_14px_rgba(139,92,246,0.45)]'
  },
  {
    id: 'nightcore',
    label: 'Nightcore',
    activeClass:
      'border-pink-400/60 bg-pink-500/25 text-pink-200 shadow-[0_0_14px_rgba(236,72,153,0.45)]'
  }
]

const EQ_BARS = [
  { keyframes: [0.28, 0.96, 0.42, 0.8, 0.28], duration: 0.82 },
  { keyframes: [0.58, 0.3, 1.0, 0.45, 0.58], duration: 0.7 },
  { keyframes: [0.35, 0.86, 0.3, 0.94, 0.35], duration: 0.92 },
  { keyframes: [0.7, 0.38, 0.84, 0.26, 0.7], duration: 0.66 }
]

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  alpha: number
  phase: number
}

function getCircularCarouselSlots(
  queue: Track[],
  activeTrack: Track | null
): Array<{ track: Track; offset: number }> {
  if (queue.length === 0) {
    return activeTrack ? [{ track: activeTrack, offset: 0 }] : []
  }
  const rawIdx = activeTrack ? queue.findIndex((t) => t.id === activeTrack.id) : 0
  const activeIdx = rawIdx >= 0 ? rawIdx : 0

  const desiredOffsets =
    queue.length >= 5
      ? [-2, -1, 0, 1, 2]
      : queue.length >= 3
        ? [-1, 0, 1]
        : queue.length === 2
          ? [0, 1]
          : [0]

  const seenIds = new Set<number>()
  const slots: Array<{ track: Track; offset: number }> = []
  for (const offset of desiredOffsets) {
    const idx = (activeIdx + offset + queue.length) % queue.length
    const track = queue[idx]
    if (!track || seenIds.has(track.id)) continue
    seenIds.add(track.id)
    slots.push({ track, offset })
  }
  return slots
}

function getOrbitalStyle(offset: number): {
  x: number
  y: number
  scale: number
  rotateY: number
  opacity: number
  zIndex: number
} {
  switch (offset) {
    case 0:
      return { x: 0, y: 0, scale: 1, rotateY: 0, opacity: 1, zIndex: 30 }
    case -1:
      return { x: -245, y: 34, scale: 0.76, rotateY: 28, opacity: 0.74, zIndex: 20 }
    case 1:
      return { x: 245, y: 34, scale: 0.76, rotateY: -28, opacity: 0.74, zIndex: 20 }
    case -2:
      return { x: -415, y: 92, scale: 0.56, rotateY: 44, opacity: 0.36, zIndex: 10 }
    default:
      return { x: 415, y: 92, scale: 0.56, rotateY: -44, opacity: 0.36, zIndex: 10 }
  }
}

export function AmbientScreensaver(): React.JSX.Element {
  const [state, setState] = useState<PlayerSyncState>(INITIAL_STATE)
  const [now, setNow] = useState<Date>(() => new Date())
  const [visible, setVisible] = useState(true)
  const [showVinyl, setShowVinyl] = useState(true)
  const [showQueue, setShowQueue] = useState(false)
  const [showVideo, setShowVideo] = useState(false)
  const [showKaraoke, setShowKaraoke] = useState(false)
  const [cinemaMode, setCinemaMode] = useState(false)
  const [cinemaHintVisible, setCinemaHintVisible] = useState(false)
  const [videoLoading, setVideoLoading] = useState(false)
  const [videoInfo, setVideoInfo] = useState<MusicVideoResult | null>(null)
  const [videoCandidates, setVideoCandidates] = useState<VideoCandidate[]>([])
  const [clipPickerOpen, setClipPickerOpen] = useState(false)
  const [preferredVideoId, setPreferredVideoId] = useState<string | null>(null)
  const [videoError, setVideoError] = useState<string | null>(null)
  const [excludedVideoIds, setExcludedVideoIds] = useState<string[]>([])
  const [fxOpen, setFxOpen] = useState(false)
  const [fxTab, setFxTab] = useState<'effects' | 'eq'>('effects')
  const fxPopoverRef = useRef<HTMLDivElement | null>(null)
  const [lyricsLoading, setLyricsLoading] = useState(false)
  const [lyricsInfo, setLyricsInfo] = useState<LyricsResult | null>(null)
  const [lyricsError, setLyricsError] = useState<string | null>(null)
  const [excludedLyricIds, setExcludedLyricIds] = useState<number[]>([])
  const [lyricOffset, setLyricOffset] = useState(0)
  const [themeConfig, setThemeConfig] = useState<ThemeConfig | null>(null)
  const [videoReady, setVideoReady] = useState(false)

  const queueScrollRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const cinemaHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastVideoTrackIdRef = useRef<number | null>(null)
  const lastLyricsTrackIdRef = useRef<number | null>(null)
  const bgCoverWrapRef = useRef<HTMLDivElement | null>(null)
  const vignetteRef = useRef<HTMLDivElement | null>(null)
  const dockCoverRef = useRef<HTMLDivElement | null>(null)
  const centerCardRef = useRef<HTMLDivElement | null>(null)
  const ambientCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastWheelAtRef = useRef(0)

  const targetBassRef = useRef(0)
  const displayBassRef = useRef(0)
  const ambientRef = useRef(INITIAL_STATE.ambientColor)
  const isPlayingRef = useRef(INITIAL_STATE.isPlaying)

  const queueTracks = useMemo(
    () => (state.queue.length > 0 ? state.queue : state.track ? [state.track] : []),
    [state.queue, state.track]
  )

  const carouselSlots = useMemo(
    () => getCircularCarouselSlots(queueTracks, state.track),
    [queueTracks, state.track]
  )

  const queueVirtualizer = useVirtualizer({
    count: queueTracks.length,
    getScrollElement: () => queueScrollRef.current,
    estimateSize: () => 68,
    overscan: 8
  })

  const handleClose = useCallback((): void => {
    setVisible(false)
    setTimeout(() => {
      void window.api.screensaver.close()
      setVisible(true)
    }, 220)
  }, [])

  const handleStageWheel = useCallback((e: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(e.deltaY) < 8 && Math.abs(e.deltaX) < 8) return
    const nowMs = Date.now()
    if (nowMs - lastWheelAtRef.current < 260) return
    lastWheelAtRef.current = nowMs
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (delta > 0) {
      window.api.playerSync.sendCommand({ type: 'next' })
    } else {
      window.api.playerSync.sendCommand({ type: 'prev' })
    }
  }, [])

  useEffect(() => {
    let active = true
    void window.api.playerSync.getState().then((initial) => {
      if (active && initial) setState(initial)
    })

    const unsubState = window.api.playerSync.onStateUpdate((next) => {
      setState(next)
    })

    void window.api.theme.get().then((cfg) => {
      if (active) setThemeConfig(cfg)
    })
    const unsubTheme = window.api.theme.onUpdate((cfg) => {
      setThemeConfig(cfg)
    })

    const unsubAutoVideo = window.api.screensaver.onAutoVideo(() => {
      setShowVideo(true)
      setCinemaMode(false)
      setExcludedVideoIds([])
    })

    const unsubAutoKaraoke = window.api.screensaver.onAutoKaraoke(() => {
      setShowKaraoke(true)
      setCinemaMode(false)
      setExcludedLyricIds([])
    })

    return () => {
      active = false
      unsubState()
      unsubTheme()
      unsubAutoVideo()
      unsubAutoKaraoke()
    }
  }, [])

  // Reset excluded lyrics candidates & offset when switching tracks
  useEffect(() => {
    const tid = state.track?.id ?? null
    if (tid !== lastLyricsTrackIdRef.current) {
      lastLyricsTrackIdRef.current = tid
      setExcludedLyricIds([])
      setLyricsInfo(null)
      setLyricsError(null)
      setLyricOffset(0)
    }
  }, [state.track?.id])

  // Fetch synced lyrics when Karaoke mode is enabled
  useEffect(() => {
    if (!showKaraoke || !state.track) {
      setLyricsLoading(false)
      return
    }

    const controller = new AbortController()
    let active = true
    setLyricsLoading(true)
    setLyricsError(null)

    const run = async (): Promise<void> => {
      try {
        const localUrl = await window.api.backend.getUrl()
        const { baseUrl } = await getOnlineApiBase(localUrl)
        const resp = await fetch(`${baseUrl}/api/lyrics/find`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            track_id: state.track?.id ?? null,
            title: state.track?.title ?? '',
            artist: state.track?.artist ?? '',
            album: state.track?.album ?? '',
            duration: state.track?.duration ?? state.duration ?? 0,
            file_path: state.track?.file_path ?? null,
            exclude_ids: excludedLyricIds,
            force_refresh: excludedLyricIds.length > 0
          })
        })
        if (!active) return
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`)
        }
        const data = (await resp.json()) as LyricsResult
        if (!active) return
        setLyricsInfo(data)
        setLyricsError(data.found ? null : (data.message ?? 'Текст песни не найден'))
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return
        setLyricsInfo({ found: false, synced: false, lines: [], message: 'Не удалось загрузить текст' })
        setLyricsError('Не удалось загрузить текст песни')
      } finally {
        if (active) setLyricsLoading(false)
      }
    }

    void run()
    return () => {
      active = false
      controller.abort()
    }
  }, [showKaraoke, state.track?.id, excludedLyricIds])

  const handleNextLyricsVariant = useCallback((): void => {
    if (typeof lyricsInfo?.lrclib_id === 'number') {
      setExcludedLyricIds((prev) =>
        prev.includes(lyricsInfo.lrclib_id as number)
          ? prev
          : [...prev, lyricsInfo.lrclib_id as number]
      )
    } else {
      setExcludedLyricIds((prev) => [...prev])
    }
  }, [lyricsInfo?.lrclib_id])

  const handleManualLyricsSearch = useCallback(
    (customArtist: string, customTitle: string): void => {
      if (!state.track) return
      setLyricsLoading(true)
      setLyricsError(null)
      setExcludedLyricIds([])
      setLyricOffset(0)
      void (async () => {
        try {
          const localUrl = await window.api.backend.getUrl()
          const { baseUrl } = await getOnlineApiBase(localUrl)
          const resp = await fetch(`${baseUrl}/api/lyrics/find`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              track_id: state.track?.id ?? null,
              title: customTitle,
              artist: customArtist,
              album: state.track?.album ?? '',
              duration: state.track?.duration ?? state.duration ?? 0,
              file_path: null,
              exclude_ids: [],
              force_refresh: true
            })
          })
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          const data = (await resp.json()) as LyricsResult
          setLyricsInfo(data)
          setLyricsError(data.found ? null : (data.message ?? 'Текст песни не найден'))
        } catch {
          setLyricsInfo({ found: false, synced: false, lines: [], message: 'Не удалось загрузить текст' })
          setLyricsError('Не удалось загрузить текст песни')
        } finally {
          setLyricsLoading(false)
        }
      })()
    },
    [state.track, state.duration]
  )

  // Reset excluded clip candidates when switching tracks
  useEffect(() => {
    const tid = state.track?.id ?? null
    if (tid !== lastVideoTrackIdRef.current) {
      lastVideoTrackIdRef.current = tid
      setExcludedVideoIds([])
      setPreferredVideoId(null)
      setVideoCandidates([])
      setClipPickerOpen(false)
      setVideoInfo(null)
      setVideoError(null)
      setVideoReady(false)
    }
  }, [state.track?.id])

  // Close EQ/FX popover on outside click or Escape
  useEffect(() => {
    if (!fxOpen) return
    const onDown = (e: PointerEvent): void => {
      if (fxPopoverRef.current && !fxPopoverRef.current.contains(e.target as Node)) {
        setFxOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setFxOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [fxOpen])

  // Fetch matching YouTube music video when clip background mode is enabled
  useEffect(() => {
    if (!showVideo || !state.track) {
      setVideoLoading(false)
      setVideoReady(false)
      return
    }

    const controller = new AbortController()
    let active = true
    setVideoLoading(true)
    setVideoError(null)
    setVideoReady(false)

    const run = async (): Promise<void> => {
      try {
        const localUrl = await window.api.backend.getUrl()
        const { baseUrl } = await getOnlineApiBase(localUrl)
        const resp = await fetch(`${baseUrl}/api/music-video/find`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            track_id: state.track?.id ?? null,
            title: state.track?.title ?? '',
            artist: state.track?.artist ?? '',
            source_url: state.track?.source_url ?? null,
            exclude_ids: preferredVideoId ? [] : excludedVideoIds,
            preferred_video_id: preferredVideoId,
            force_refresh: !preferredVideoId && excludedVideoIds.length > 0
          })
        })
        if (!active) return
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`)
        }
        const data = (await resp.json()) as MusicVideoResult
        if (!active) return
        if (Array.isArray(data.candidates) && data.candidates.length > 0) {
          const proxied = data.candidates.map((cand) => ({
            ...cand,
            thumbnail: `${baseUrl}/api/music-video/thumb/${encodeURIComponent(cand.video_id)}`
          }))
          setVideoCandidates(proxied)
          if (proxied.length > 1) {
            setClipPickerOpen(true)
          }
        }
        if (data.found && data.stream_url) {
          const fullStreamUrl = data.stream_url.startsWith('http')
            ? data.stream_url
            : `${baseUrl}${data.stream_url}`
          setVideoInfo({ ...data, stream_url: fullStreamUrl })
          setVideoError(null)
        } else {
          setVideoInfo(null)
          setVideoError(data.message || 'Клип на YouTube не найден')
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return
        setVideoInfo(null)
        setVideoError('Не удалось найти клип на YouTube')
      } finally {
        if (active) setVideoLoading(false)
      }
    }

    void run()
    return () => {
      active = false
      controller.abort()
    }
  }, [showVideo, state.track?.id, excludedVideoIds, preferredVideoId])

  const handleNextClip = useCallback((): void => {
    setPreferredVideoId(null)
    if (videoInfo?.video_id) {
      setExcludedVideoIds((prev) =>
        prev.includes(videoInfo.video_id as string) ? prev : [...prev, videoInfo.video_id as string]
      )
    } else {
      setExcludedVideoIds((prev) => [...prev])
    }
  }, [videoInfo?.video_id])

  const handleStageMouseMove = useCallback((): void => {
    if (!cinemaMode) return
    setCinemaHintVisible(true)
    if (cinemaHintTimerRef.current) clearTimeout(cinemaHintTimerRef.current)
    cinemaHintTimerRef.current = setTimeout(() => {
      setCinemaHintVisible(false)
    }, 2200)
  }, [cinemaMode])

  // Live clock tick
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date())
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Keyboard shortcuts (Esc exit, Space play/pause, Left/Right skip, Q queue toggle)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      } else if (e.code === 'Space') {
        e.preventDefault()
        window.api.playerSync.sendCommand({ type: 'togglePlay' })
      } else if (e.key === 'ArrowRight') {
        window.api.playerSync.sendCommand({ type: 'next' })
      } else if (e.key === 'ArrowLeft') {
        window.api.playerSync.sendCommand({ type: 'prev' })
      } else if (e.key === 'q' || e.key === 'Q' || e.key === 'й' || e.key === 'Й') {
        setShowQueue((prev) => !prev)
      } else if (e.key === 'v' || e.key === 'V' || e.key === 'м' || e.key === 'М') {
        setShowVideo((prev) => {
          if (prev) setCinemaMode(false)
          return !prev
        })
      } else if (e.key === 'l' || e.key === 'L' || e.key === 'д' || e.key === 'Д') {
        setShowKaraoke((prev) => !prev)
      } else if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') {
        setCinemaMode((prev) => !prev)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleClose])

  const coverUrl = toMediaUrl(state.track?.cover_path)
  const customWallpaperUrl =
    themeConfig?.applyWallpaperToScreensaver ? toMediaUrl(themeConfig.wallpaperPath) : null
  const ambient =
    themeConfig?.accentMode === 'custom'
      ? themeConfig.customAccent
      : (state.ambientColor ?? { r: 29, g: 185, b: 84 })
  const speed = Math.max(0.5, state.audioEffect?.speed ?? 1)

  // Synchronize muted background YouTube video with audio play/pause, speed & large seeks
  useEffect(() => {
    const vid = videoRef.current
    if (!vid || !showVideo || !videoInfo?.stream_url) return
    vid.playbackRate = Math.max(0.5, Math.min(2.0, speed))
    if (state.isPlaying) {
      void vid.play().catch(() => {
        // Ignore autoplay rejection before first load completes
      })
    } else {
      vid.pause()
    }
  }, [showVideo, videoInfo?.stream_url, state.isPlaying, speed])

  useEffect(() => {
    const vid = videoRef.current
    if (!vid || !showVideo || !videoInfo?.stream_url) return
    if (vid.readyState < 2 || !Number.isFinite(vid.duration) || vid.duration <= 10) return
    const target = state.currentTime % vid.duration
    if (Math.abs(vid.currentTime - target) > 3.5) {
      try {
        vid.currentTime = target
      } catch {
        // Ignore seek error while buffering
      }
    }
  }, [showVideo, videoInfo?.stream_url, state.currentTime])
  const effectLabel =
    state.audioEffect?.preset === 'slowed'
      ? 'Slowed + Reverb'
      : state.audioEffect?.preset === 'nightcore'
        ? 'Nightcore'
        : state.audioEffect?.preset === 'custom'
          ? `Custom ${speed.toFixed(2)}x`
          : null

  useEffect(() => {
    ambientRef.current = ambient
  }, [ambient])

  useEffect(() => {
    isPlayingRef.current = state.isPlaying
  }, [state.isPlaying])

  // Real-time bass-reactive neon vignette, center card pulse, radial halo & ambient floating particles
  useEffect(() => {
    const unsubBass = window.api.screensaver.onBassLevel((level) => {
      targetBassRef.current = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0
    })

    const canvas = ambientCanvasRef.current
    const ctx = canvas ? canvas.getContext('2d') : null

    let cw = window.innerWidth
    let ch = window.innerHeight
    const resizeCanvas = (): void => {
      if (!canvas) return
      cw = window.innerWidth
      ch = window.innerHeight
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(cw * dpr))
      canvas.height = Math.max(1, Math.round(ch * dpr))
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)

    // 26 soft floating bokeh/stardust orbs
    const particles: Particle[] = Array.from({ length: 26 }, (_, i) => ({
      x: Math.random() * cw,
      y: Math.random() * ch,
      r: 2 + Math.random() * 5.5,
      vx: (Math.random() - 0.5) * 0.28,
      vy: -0.14 - Math.random() * 0.28,
      alpha: 0.14 + Math.random() * 0.28,
      phase: i * 0.9
    }))

    let rafId = 0
    let ringPhase = 0

    const applyFrame = (ts: number): void => {
      const target = targetBassRef.current
      const prev = displayBassRef.current
      const smoothing = target > prev ? 0.36 : 0.14
      const bass = prev + (target - prev) * smoothing
      displayBassRef.current = bass < 0.002 && target === 0 ? 0 : bass
      ringPhase = ts * 0.0018

      const c = ambientRef.current
      if (bgCoverWrapRef.current) {
        const scale = 1 + bass * 0.03
        const blurPx = 60 + bass * 14
        const brightness = 0.4 + bass * 0.12
        const saturate = 1.35 + bass * 0.25
        bgCoverWrapRef.current.style.transform = `scale(${scale.toFixed(4)})`
        bgCoverWrapRef.current.style.filter = `blur(${blurPx.toFixed(1)}px) brightness(${brightness.toFixed(3)}) saturate(${saturate.toFixed(3)})`
      }
      if (vignetteRef.current) {
        const innerBlur = 150 + bass * 95
        const innerSpread = 28 + bass * 36
        const outerBlur = 280 + bass * 110
        const outerSpread = 48 + bass * 44
        const a1 = 0.36 + bass * 0.44
        const a2 = 0.14 + bass * 0.26
        const r1 = 0.2 + bass * 0.3
        const r2 = 0.15 + bass * 0.26
        const r3 = 0.18 + bass * 0.3
        vignetteRef.current.style.boxShadow =
          `inset 0 0 ${innerBlur.toFixed(1)}px ${innerSpread.toFixed(1)}px ${rgbToCss(c, a1)}, ` +
          `inset 0 0 ${outerBlur.toFixed(1)}px ${outerSpread.toFixed(1)}px ${rgbToCss(c, a2)}`
        vignetteRef.current.style.background = [
          `radial-gradient(circle at 0% 0%, ${rgbToCss(c, r1)}, transparent 44%)`,
          `radial-gradient(circle at 100% 0%, ${rgbToCss(c, r2)}, transparent 42%)`,
          `radial-gradient(circle at 50% 100%, ${rgbToCss(c, r3)}, transparent 48%)`
        ].join(', ')
      }
      if (centerCardRef.current) {
        const cardScale = 1 + bass * 0.035
        centerCardRef.current.style.transform = `scale(${cardScale.toFixed(4)})`
        centerCardRef.current.style.boxShadow =
          `0 28px 80px -18px rgba(0,0,0,0.88), ` +
          `0 0 ${(28 + bass * 48).toFixed(1)}px ${rgbToCss(c, 0.28 + bass * 0.46)}`
      }
      if (dockCoverRef.current) {
        const coverScale = 1 + bass * 0.03
        dockCoverRef.current.style.transform = `scale(${coverScale.toFixed(4)})`
        dockCoverRef.current.style.boxShadow =
          bass > 0.02
            ? `0 0 ${(12 + bass * 18).toFixed(1)}px ${rgbToCss(c, 0.22 + bass * 0.48)}`
            : ''
      }

      // Draw ambient bokeh particles + circular bass-reactive equalizer ring
      if (ctx) {
        ctx.clearRect(0, 0, cw, ch)
        const boost = 1 + bass * 2.2

        for (const p of particles) {
          p.x += p.vx * boost
          p.y += p.vy * boost
          if (p.y < -12) {
            p.y = ch + 12
            p.x = Math.random() * cw
          }
          if (p.x < -12) p.x = cw + 12
          if (p.x > cw + 12) p.x = -12

          const pulse = 0.72 + Math.sin(ringPhase + p.phase) * 0.28
          const alpha = Math.min(0.62, p.alpha * pulse + bass * 0.14)
          const rad = p.r * (1 + bass * 0.45)

          const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 2.2)
          grad.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`)
          grad.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`)
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.arc(p.x, p.y, rad * 2.2, 0, Math.PI * 2)
          ctx.fill()
        }

        // Circular bass-reactive equalizer ring centered behind the orbital card
        if (isPlayingRef.current || bass > 0.01) {
          const cx = cw * 0.5
          const cy = ch * 0.51
          const baseRadius = Math.min(cw, ch) * 0.225
          const barCount = 56

          ctx.save()
          ctx.lineCap = 'round'
          for (let i = 0; i < barCount; i++) {
            const angle = (i / barCount) * Math.PI * 2 + ringPhase * 0.18
            const wave =
              0.5 +
              0.32 * Math.sin(angle * 4 + ringPhase * 1.9) +
              0.18 * Math.cos(angle * 7 - ringPhase * 2.7)
            const amp = (8 + wave * 28) * (0.28 + bass * 1.25)
            const x1 = cx + Math.cos(angle) * baseRadius
            const y1 = cy + Math.sin(angle) * baseRadius
            const x2 = cx + Math.cos(angle) * (baseRadius + amp)
            const y2 = cy + Math.sin(angle) * (baseRadius + amp)

            ctx.strokeStyle = `rgba(${Math.min(255, c.r + 45)}, ${Math.min(255, c.g + 45)}, ${Math.min(255, c.b + 45)}, ${(0.12 + bass * 0.48 * wave).toFixed(3)})`
            ctx.lineWidth = 2.6
            ctx.beginPath()
            ctx.moveTo(x1, y1)
            ctx.lineTo(x2, y2)
            ctx.stroke()
          }
          ctx.restore()
        }
      }

      rafId = window.requestAnimationFrame(applyFrame)
    }

    rafId = window.requestAnimationFrame(applyFrame)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resizeCanvas)
      unsubBass()
    }
  }, [])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      onMouseMove={handleStageMouseMove}
      className="fixed inset-0 h-screen w-screen overflow-hidden bg-[#05060a] text-white select-none"
    >
      {/* Fullscreen heavily blurred & darkened cover (or optional custom wallpaper) background */}
      <div
        ref={bgCoverWrapRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full will-change-transform"
        style={{
          filter: customWallpaperUrl
            ? `blur(${Math.min(themeConfig?.wallpaperBlur ?? 8, 28)}px) brightness(0.5) saturate(1.25)`
            : 'blur(60px) brightness(0.4) saturate(1.35)'
        }}
      >
        <AnimatePresence mode="sync">
          {(customWallpaperUrl ?? coverUrl) ? (
            <motion.img
              key={customWallpaperUrl ?? coverUrl}
              src={(customWallpaperUrl ?? coverUrl) as string}
              alt=""
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.9, ease: 'easeOut' }}
              draggable={false}
              className="pointer-events-none fixed inset-0 h-full w-full scale-125 object-cover"
            />
          ) : (
            <motion.div
              key="fallback-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none fixed inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(28, 34, 54, 0.95), #05060a 80%)'
              }}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Fullscreen muted YouTube Music Video background */}
      {showVideo && videoInfo?.stream_url && (
        <video
          ref={videoRef}
          key={videoInfo.stream_url}
          src={videoInfo.stream_url}
          muted
          playsInline
          loop
          autoPlay
          onCanPlay={() => {
            setVideoReady(true)
            const vid = videoRef.current
            if (vid) {
              vid.playbackRate = Math.max(0.5, Math.min(2.0, speed))
              if (state.isPlaying) {
                void vid.play().catch(() => {})
              } else {
                vid.pause()
              }
            }
          }}
          onError={() => {
            setVideoReady(false)
            setVideoError('Ошибка воспроизведения видеопотока')
          }}
          className={`pointer-events-none fixed inset-0 z-[1] h-full w-full object-cover transition-opacity duration-700 ${
            videoReady ? (cinemaMode ? 'opacity-100' : 'opacity-75') : 'opacity-0'
          }`}
        />
      )}

      {/* Dark scrim for crisp typography */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-[2] transition-opacity duration-500 ${
          cinemaMode
            ? 'bg-gradient-to-b from-black/15 via-transparent to-black/25'
            : 'bg-gradient-to-b from-black/48 via-black/22 to-black/65'
        }`}
      />

      {/* Dynamic bass-reactive neon edge glow / vignette tinted by current track's cover color */}
      <div
        ref={vignetteRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          boxShadow: `inset 0 0 150px 28px ${rgbToCss(ambient, 0.4)}, inset 0 0 280px 48px ${rgbToCss(ambient, 0.16)}`,
          background: [
            `radial-gradient(circle at 0% 0%, ${rgbToCss(ambient, 0.24)}, transparent 42%)`,
            `radial-gradient(circle at 100% 0%, ${rgbToCss(ambient, 0.18)}, transparent 40%)`,
            `radial-gradient(circle at 50% 100%, ${rgbToCss(ambient, 0.22)}, transparent 46%)`
          ].join(', ')
        }}
      />

      {/* Ambient floating particles + circular bass-reactive equalizer ring */}
      <canvas
        ref={ambientCanvasRef}
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-[5] h-full w-full transition-opacity duration-500 ${
          cinemaMode ? 'opacity-20' : 'opacity-100'
        }`}
      />

      {/* TOP LEFT: YouTube Music Video status & left Clip Picker mini-window */}
      <AnimatePresence>
        {showVideo && !cinemaMode && (
          <div className="fixed top-6 left-7 z-30 flex flex-col gap-2">
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.22 }}
              className="flex max-w-[340px] items-center gap-2 rounded-full border border-white/[0.14] bg-[rgba(12,14,22,0.78)] py-1.5 pr-1.5 pl-3 shadow-xl backdrop-blur-xl"
            >
              {videoLoading ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
              ) : (
                <Film className={`h-3.5 w-3.5 shrink-0 ${videoInfo ? 'text-sky-400' : 'text-amber-400'}`} />
              )}
              <span className="min-w-0 truncate text-[11px] font-medium text-white/90">
                {videoLoading
                  ? 'Поиск клипа на YouTube...'
                  : videoInfo?.title
                    ? videoInfo.title
                    : (videoError ?? 'Клип не найден')}
              </span>
              {videoCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setClipPickerOpen((v) => !v)}
                  title={clipPickerOpen ? 'Скрыть список клипов' : 'Показать предложенные клипы'}
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
                    clipPickerOpen
                      ? 'bg-sky-500/25 text-sky-200'
                      : 'bg-white/[0.08] text-white/80 hover:bg-white/[0.18]'
                  }`}
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      clipPickerOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
              <button
                type="button"
                disabled={videoLoading}
                onClick={handleNextClip}
                title="Найти другой клип"
                aria-label="Другой клип"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/[0.18] hover:text-white disabled:opacity-45"
              >
                <RefreshCw className={`h-3 w-3 ${videoLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowVideo(false)
                  setClipPickerOpen(false)
                  setCinemaMode(false)
                }}
                title="Отключить клип"
                aria-label="Отключить клип"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-red-500/70 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </motion.div>

            <AnimatePresence>
              {clipPickerOpen && videoCandidates.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="w-[304px] overflow-hidden rounded-2xl border border-white/[0.14] bg-[rgba(12,14,22,0.84)] p-2 shadow-[0_22px_50px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
                >
                  <div className="mb-1.5 flex items-center justify-between px-2 pt-0.5 text-[10px] font-semibold tracking-wider text-white/55 uppercase">
                    <span>Предложенные клипы</span>
                    <span>{videoCandidates.length}</span>
                  </div>
                  <div className="max-h-[296px] space-y-1 overflow-y-auto pr-0.5">
                    {videoCandidates.map((cand) => {
                      const isSelected = videoInfo?.video_id === cand.video_id
                      const dur = Number(cand.duration || 0)
                      const durLabel =
                        dur > 0
                          ? `${Math.floor(dur / 60)}:${String(Math.floor(dur % 60)).padStart(2, '0')}`
                          : ''
                      return (
                        <button
                          key={cand.video_id}
                          type="button"
                          onClick={() => {
                            if (cand.video_id === videoInfo?.video_id) return
                            setPreferredVideoId(cand.video_id)
                          }}
                          className={`group flex w-full items-center gap-2.5 rounded-xl border p-1.5 text-left transition-all ${
                            isSelected
                              ? 'border-sky-400/55 bg-sky-500/18 text-white shadow-[0_0_16px_rgba(56,189,248,0.2)]'
                              : 'border-transparent bg-white/[0.03] text-white/80 hover:border-white/15 hover:bg-white/[0.09] hover:text-white'
                          }`}
                        >
                          <div className="relative h-11 w-[74px] shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                            <img
                              src={cand.thumbnail}
                              alt=""
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                            {durLabel && (
                              <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 py-[1px] font-mono text-[9px] text-white">
                                {durLabel}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-[11px] leading-tight font-semibold">
                              {cand.title}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-white/50">
                              {cand.channel || 'YouTube'}
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </AnimatePresence>

      {/* Exit Cinema mode floating pill when moving mouse */}
      <AnimatePresence>
        {cinemaMode && cinemaHintVisible && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            onClick={() => setCinemaMode(false)}
            className="fixed top-6 right-7 z-40 flex items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-3.5 py-2 text-[11px] font-medium text-white shadow-2xl backdrop-blur-xl hover:bg-black/80"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Показать интерфейс (H)</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* TOP CENTER: Compact stylish date + clock */}
      <header
        className={`pointer-events-none fixed top-6 right-0 left-0 z-10 flex flex-col items-center text-center transition-all duration-500 ${
          cinemaMode ? '-translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="text-xs font-medium tracking-wider text-white/80 uppercase drop-shadow">
          {formatRussianDate(now)}
        </div>
        <div
          className="mt-0.5 bg-gradient-to-b from-white via-white/95 to-sky-200/75 bg-clip-text font-semibold tracking-tight text-transparent tabular-nums"
          style={{
            fontSize: 'clamp(3.1rem, 5.8vw, 4.9rem)',
            lineHeight: 1.0,
            filter: `drop-shadow(0 8px 30px ${rgbToCss(ambient, 0.35)})`
          }}
        >
          {formatClockTime(now)}
        </div>
      </header>

      {/* TOP RIGHT: Quick controls pill (YouTube Clip + Cinema + Vinyl + Queue) */}
      <div
        className={`fixed top-6 right-7 z-30 flex items-center gap-1 rounded-full border border-white/[0.12] bg-[rgba(12,14,22,0.58)] p-1 backdrop-blur-xl transition-all duration-500 ${
          cinemaMode ? 'pointer-events-none -translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        <button
          type="button"
          onClick={() =>
            setShowVideo((prev) => {
              if (prev) setCinemaMode(false)
              return !prev
            })
          }
          title="Найти клип на YouTube и поставить на фон (V)"
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
            showVideo
              ? 'bg-sky-500/30 text-sky-200 ring-1 ring-sky-400/50'
              : 'text-white/70 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          {videoLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Film className="h-3.5 w-3.5" />
          )}
          <span>Клип</span>
        </button>

        <button
          type="button"
          onClick={() => setShowKaraoke((prev) => !prev)}
          title="Текст песни — синхронно в такт (L)"
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
            showKaraoke
              ? 'bg-violet-500/30 text-violet-100 ring-1 ring-violet-400/55'
              : 'text-white/70 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          {lyricsLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Mic2 className="h-3.5 w-3.5" />
          )}
          <span>Текст песни</span>
        </button>

        <button
          type="button"
          onClick={() => setCinemaMode((v) => !v)}
          title="Режим кино — скрыть интерфейс (H)"
          aria-label="Режим кино"
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-white/65 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <EyeOff className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setShowVinyl((v) => !v)}
          title="Показать / скрыть виниловую пластинку"
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
            showVinyl
              ? 'bg-white/[0.15] text-white'
              : 'text-white/60 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          <Disc3 className="h-3.5 w-3.5" />
          <span>Винил</span>
        </button>
        <button
          type="button"
          onClick={() => setShowQueue((v) => !v)}
          title="Показать / скрыть очередь (Q)"
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
            showQueue
              ? 'bg-white/[0.15] text-white'
              : 'text-white/60 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          <ListMusic className="h-3.5 w-3.5" />
          <span>Очередь</span>
        </button>
      </div>

      {/* LEFT PANEL: Collapsible "Сейчас играет" queue harmonized with ambient cover palette */}
      <AnimatePresence>
        {showQueue && !cinemaMode && (
          <motion.aside
            initial={{ opacity: 0, x: -36 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -36 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className="fixed top-1/2 left-7 z-40 flex max-h-[58vh] w-[306px] -translate-y-1/2 flex-col rounded-3xl border p-3.5 backdrop-blur-2xl"
            style={{
              background: `linear-gradient(160deg, ${rgbToCss(ambient, 0.22)}, rgba(8, 10, 14, 0.56) 52%, ${rgbToCss(ambient, 0.14)})`,
              borderColor: rgbToCss(ambient, 0.3),
              boxShadow: `0 24px 64px rgba(0, 0, 0, 0.52), inset 0 1px 0 ${rgbToCss(ambient, 0.24)}`
            }}
          >
            <div className="mb-3 flex items-center justify-between px-1.5">
              <h2 className="text-xs font-semibold tracking-[0.14em] text-white/85 uppercase">
                Сейчас играет
              </h2>
              {queueTracks.length > 0 && (
                <span
                  className="rounded-full border px-2 py-0.5 font-mono text-[10px] text-white/80"
                  style={{
                    backgroundColor: rgbToCss(ambient, 0.18),
                    borderColor: rgbToCss(ambient, 0.32)
                  }}
                >
                  {queueTracks.length}
                </span>
              )}
            </div>

            <div ref={queueScrollRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
              {queueTracks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-black/25 px-4 py-6 text-center text-xs text-white/55">
                  Очередь пуста. Включите трек в основном плеере.
                </div>
              ) : (
                <div
                  className="relative w-full"
                  style={{ height: `${queueVirtualizer.getTotalSize()}px` }}
                >
                  {queueVirtualizer.getVirtualItems().map((vRow) => {
                    const track = queueTracks[vRow.index]
                    if (!track) return null
                    const isCurrent = state.track?.id === track.id
                    const tCover = toMediaUrl(track.cover_path)

                    return (
                      <div
                        key={track.id}
                        className="absolute top-0 left-0 w-full pb-2"
                        style={{
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            window.api.playerSync.sendCommand({
                              type: 'playTrackById',
                              trackId: track.id
                            })
                          }
                          className={`group flex h-full w-full items-center gap-3 rounded-2xl border px-2.5 text-left transition-all duration-200 ${
                            isCurrent
                              ? ''
                              : 'border-white/[0.07] bg-white/[0.04] hover:border-white/[0.18] hover:bg-white/[0.1]'
                          }`}
                          style={
                            isCurrent
                              ? {
                                  borderColor: rgbToCss(ambient, 0.72),
                                  background: `linear-gradient(90deg, ${rgbToCss(ambient, 0.28)}, ${rgbToCss(ambient, 0.1)})`,
                                  boxShadow: `0 0 24px ${rgbToCss(ambient, 0.28)}, inset 0 1px 0 ${rgbToCss(ambient, 0.25)}`
                                }
                              : undefined
                          }
                        >
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
                            {tCover ? (
                              <img
                                src={tCover}
                                alt={track.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                                draggable={false}
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/25 to-indigo-800/35">
                                <Disc3 className="h-4 w-4 text-sky-300/80" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-[13px] leading-tight ${
                                isCurrent
                                  ? 'font-bold text-white'
                                  : 'font-medium text-white/85 group-hover:text-white'
                              }`}
                            >
                              {track.title}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-white/55">
                              {track.artist}
                            </div>
                          </div>
                          {isCurrent && (
                            <div className="flex h-4 shrink-0 items-end gap-[2.5px] pr-1" aria-hidden="true">
                              {EQ_BARS.map((bar, idx) => (
                                <motion.span
                                  key={idx}
                                  className="w-[3px] origin-bottom rounded-full"
                                  style={{
                                    height: '100%',
                                    background: `linear-gradient(to top, ${rgbToCss(ambient, 0.78)}, #ffffff)`,
                                    boxShadow: `0 0 10px ${rgbToCss(ambient, 0.75)}`
                                  }}
                                  animate={
                                    state.isPlaying
                                      ? { scaleY: bar.keyframes }
                                      : { scaleY: 0.24 }
                                  }
                                  transition={
                                    state.isPlaying
                                      ? {
                                          duration: bar.duration,
                                          repeat: Infinity,
                                          ease: 'easeInOut'
                                        }
                                      : { duration: 0.25 }
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* CENTER STAGE: Orbital / Circular 3D Track Card Carousel OR Synchronized Karaoke */}
      <main
        onWheel={showKaraoke ? undefined : handleStageWheel}
        className={`fixed inset-0 z-20 flex flex-col items-center justify-center transition-all duration-500 ${
          showKaraoke ? 'pt-24 pb-28' : 'pt-10 pb-20'
        } ${
          cinemaMode ? 'pointer-events-none scale-95 opacity-0' : 'scale-100 opacity-100'
        }`}
      >
        {showKaraoke ? (
          <KaraokeOverlay
            lyrics={lyricsInfo}
            loading={lyricsLoading}
            error={lyricsError}
            currentTime={state.currentTime}
            duration={state.duration}
            speed={speed}
            isPlaying={state.isPlaying}
            ambientColor={ambient}
            hasVideoBackground={Boolean(showVideo && videoReady && videoInfo?.stream_url)}
            syncOffset={lyricOffset}
            onSyncOffsetChange={setLyricOffset}
            onNextVariant={handleNextLyricsVariant}
            onManualSearch={handleManualLyricsSearch}
            defaultArtist={state.track?.artist ?? ''}
            defaultTitle={state.track?.title ?? ''}
            onSeek={(time) => window.api.playerSync.sendCommand({ type: 'seek', time })}
            onClose={() => setShowKaraoke(false)}
            vocalRemoval={state.vocalRemoval ?? 0}
            karaokeMode={state.karaokeMode ?? 'off'}
            onToggleKaraokeMinus={() =>
              window.api.playerSync.sendCommand({ type: 'toggleKaraokeMinus' })
            }
            onVocalRemovalChange={(amount) =>
              window.api.playerSync.sendCommand({ type: 'setVocalRemoval', amount })
            }
          />
        ) : carouselSlots.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/15 bg-black/30 px-10 py-12 text-center backdrop-blur-xl">
            <Disc3 className="mx-auto mb-3 h-12 w-12 text-sky-300/60" />
            <div className="text-base font-semibold text-white">Soundlex</div>
            <div className="mt-1 text-xs text-white/60">
              Запустите любой трек в основном плеере
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            {/* Orbital cards arc */}
            <div
              className="relative flex items-center justify-center"
              style={{
                width: 'min(96vw, 1080px)',
                height: 'clamp(225px, 31vh, 295px)',
                perspective: '1200px'
              }}
            >
              <AnimatePresence initial={false}>
                {carouselSlots.map(({ track, offset }) => {
                  const slot = getOrbitalStyle(offset)
                  const isCenter = offset === 0
                  const cardCover = toMediaUrl(track.cover_path)
                  const cardSize = 'clamp(210px, 27vh, 268px)'

                  return (
                    <motion.div
                      key={track.id}
                      initial={{
                        opacity: 0,
                        scale: 0.52,
                        x: offset >= 0 ? 440 : -440,
                        y: 96,
                        rotateY: offset >= 0 ? -42 : 42
                      }}
                      animate={{
                        opacity: slot.opacity,
                        scale: slot.scale,
                        x: slot.x,
                        y: slot.y,
                        rotateY: slot.rotateY
                      }}
                      exit={{
                        opacity: 0,
                        scale: 0.45,
                        x: offset <= 0 ? -460 : 460,
                        y: 110
                      }}
                      transition={{
                        type: 'spring',
                        stiffness: 230,
                        damping: 26,
                        mass: 0.9
                      }}
                      style={{
                        zIndex: slot.zIndex,
                        transformStyle: 'preserve-3d'
                      }}
                      className="absolute flex items-center justify-center"
                    >
                      {/* Vinyl Disc peeking behind the center active cover */}
                      {isCenter && showVinyl && (
                        <motion.div
                          initial={{ x: -24, opacity: 0 }}
                          animate={{ x: '44%', opacity: 1 }}
                          exit={{ x: -24, opacity: 0 }}
                          transition={{ type: 'spring', stiffness: 210, damping: 24 }}
                          aria-hidden="true"
                          className="pointer-events-none absolute -z-10 flex items-center justify-center rounded-full border border-white/10 shadow-[0_18px_50px_rgba(0,0,0,0.85)]"
                          style={{
                            width: cardSize,
                            height: cardSize,
                            background:
                              'repeating-radial-gradient(circle at 50% 50%, #11131a 0px, #11131a 3px, #1d202b 4px, #11131a 5px)'
                          }}
                        >
                          <div
                            className="flex h-full w-full items-center justify-center rounded-full"
                            style={{
                              animation: `spin ${(4.6 / speed).toFixed(2)}s linear infinite`,
                              animationPlayState: state.isPlaying ? 'running' : 'paused',
                              background:
                                'conic-gradient(from 0deg, transparent 0deg, rgba(255,255,255,0.09) 35deg, transparent 70deg, rgba(255,255,255,0.06) 200deg, transparent 245deg)'
                            }}
                          >
                            <div className="relative h-[38%] w-[38%] overflow-hidden rounded-full border-2 border-white/20 bg-zinc-900 shadow-inner">
                              {cardCover ? (
                                <img
                                  src={cardCover}
                                  alt=""
                                  className="h-full w-full object-cover"
                                  draggable={false}
                                />
                              ) : (
                                <div className="h-full w-full bg-gradient-to-br from-sky-500/40 to-violet-700/50" />
                              )}
                              <div className="absolute top-1/2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/30 bg-[#07090f]" />
                            </div>
                          </div>
                        </motion.div>
                      )}

                      {/* Cover Card */}
                      <div
                        ref={isCenter ? centerCardRef : undefined}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (!isCenter) {
                            window.api.playerSync.sendCommand({
                              type: 'playTrackById',
                              trackId: track.id
                            })
                          }
                        }}
                        onDoubleClick={() => {
                          if (isCenter) {
                            window.api.playerSync.sendCommand({ type: 'togglePlay' })
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            if (isCenter) {
                              window.api.playerSync.sendCommand({ type: 'togglePlay' })
                            } else {
                              window.api.playerSync.sendCommand({
                                type: 'playTrackById',
                                trackId: track.id
                              })
                            }
                          }
                        }}
                        title={
                          isCenter
                            ? 'Двойной клик — Пауза / Плей (колёсико — переключение)'
                            : `Включить: ${track.title}`
                        }
                        className={`group relative overflow-hidden rounded-3xl border bg-zinc-900 will-change-transform ${
                          isCenter
                            ? 'cursor-default border-white/25'
                            : 'cursor-pointer border-white/10 shadow-[0_18px_45px_rgba(0,0,0,0.65)] hover:border-white/30'
                        }`}
                        style={{
                          width: cardSize,
                          height: cardSize
                        }}
                      >
                        {cardCover ? (
                          <img
                            src={cardCover}
                            alt={track.title}
                            className="h-full w-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/30 via-violet-700/30 to-emerald-600/25">
                            <Disc3 className="h-16 w-16 text-white/75" />
                          </div>
                        )}

                        {!isCenter && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/28 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-black shadow-xl">
                              <Play className="ml-0.5 h-5 w-5 fill-current" />
                            </div>
                          </div>
                        )}

                        {/* Glass sheen overlay */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/25 via-transparent to-white/12"
                        />
                      </div>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>

            {/* Active track info below the circular carousel */}
            <AnimatePresence mode="wait">
              <motion.div
                key={state.track?.id ?? 'none'}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.24 }}
                className="mt-5 flex max-w-xl flex-col items-center px-6 text-center"
              >
                <div className="flex items-center gap-2.5">
                  <h1 className="max-w-[65vw] truncate text-2xl font-bold tracking-tight text-white drop-shadow-md sm:text-3xl">
                    {state.track?.title ?? 'Soundlex'}
                  </h1>
                </div>
                <p className="mt-1 max-w-[60vw] truncate text-sm font-medium text-white/70 sm:text-base">
                  {state.track?.artist ?? 'Нет активного трека'}
                </p>
                {effectLabel && (
                  <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-violet-400/40 bg-violet-500/20 px-3 py-1 text-[11px] font-semibold text-violet-100 shadow-[0_0_18px_rgba(139,92,246,0.35)] backdrop-blur-md">
                    <Sparkles className="h-3 w-3" />
                    <span>{effectLabel}</span>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        )}
      </main>

      {/* BOTTOM CENTER: Floating glass dock bar with synced progress */}
      <footer
        className={`fixed right-0 bottom-7 left-0 z-30 flex flex-col items-center gap-2.5 px-6 transition-all duration-500 ${
          cinemaMode ? 'pointer-events-none translate-y-6 opacity-0' : 'translate-y-0 opacity-100'
        }`}
      >
        {state.track && (
          <div
            className="flex w-full max-w-md items-center rounded-full border px-3.5 py-1 backdrop-blur-xl"
            style={{
              background: `linear-gradient(90deg, ${rgbToCss(ambient, 0.14)}, rgba(10, 12, 16, 0.62) 50%, ${rgbToCss(ambient, 0.12)})`,
              borderColor: rgbToCss(ambient, 0.24)
            }}
          >
            <SeekBar
              trackKey={state.track.id}
              currentTime={state.currentTime}
              duration={state.duration}
              playbackRate={speed}
              isPlaying={state.isPlaying}
              onSeek={(time) => window.api.playerSync.sendCommand({ type: 'seek', time })}
              timeClassName="w-11 font-mono text-[10px] text-white/65"
              fillBackground={`linear-gradient(90deg, ${rgbToCss(ambient, 0.95)}, rgba(255,255,255,0.92))`}
              ariaLabel="Перемотка трека"
            />
          </div>
        )}
        <div
          className="flex max-w-4xl items-center gap-5 rounded-full border py-2.5 pr-3 pl-3 backdrop-blur-2xl"
          style={{
            background: `linear-gradient(135deg, ${rgbToCss(ambient, 0.16)}, rgba(10, 12, 16, 0.72) 52%, rgba(10, 12, 16, 0.78))`,
            borderColor: rgbToCss(ambient, 0.26),
            boxShadow: `0 20px 60px rgba(0, 0, 0, 0.65), inset 0 1px 0 ${rgbToCss(ambient, 0.2)}`
          }}
        >
          {/* Mini cover + current track */}
          <div className="flex min-w-[180px] max-w-[240px] items-center gap-3 pr-1">
            <div
              ref={dockCoverRef}
              className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-white/15 bg-zinc-900 shadow-md will-change-transform"
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={state.track?.title ?? ''}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/30 to-indigo-800/40">
                  <Disc3
                    className={`h-5 w-5 text-sky-300 ${state.isPlaying ? 'animate-spin' : ''}`}
                    style={{ animationDuration: '6s' }}
                  />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-white">
                {state.track?.title ?? 'Soundlex'}
              </div>
              <div className="truncate text-[11px] text-white/60">
                {state.track?.artist ?? 'Нет активного трека'}
              </div>
            </div>
            {state.track && (
              <button
                type="button"
                onClick={() => {
                  if (state.track) {
                    window.api.playerSync.sendCommand({
                      type: 'toggleFavorite',
                      trackId: state.track.id
                    })
                  }
                }}
                title={state.track.is_favorite ? 'Убрать из избранного' : 'В избранное'}
                aria-label="Избранное"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all active:scale-90 ${
                  state.track.is_favorite
                    ? 'text-rose-400 hover:bg-rose-500/20'
                    : 'text-white/55 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Heart className={`h-4 w-4 ${state.track.is_favorite ? 'fill-current' : ''}`} />
              </button>
            )}
          </div>

          <div className="h-7 w-px bg-white/10" />

          {/* Playback controls */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'toggleShuffle' })}
              title="Перемешать"
              aria-label="Перемешать"
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                state.shuffle
                  ? 'bg-sky-400/20 text-sky-300'
                  : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Shuffle className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'prev' })}
              title="Назад"
              aria-label="Назад"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'togglePlay' })}
              title={state.isPlaying ? 'Пауза' : 'Плей'}
              aria-label={state.isPlaying ? 'Пауза' : 'Плей'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-[0_6px_22px_rgba(255,255,255,0.28)] transition-transform hover:scale-105 active:scale-95"
            >
              {state.isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'next' })}
              title="Вперёд"
              aria-label="Вперёд"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white active:scale-95"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'cycleRepeat' })}
              title={
                state.repeat === 'off'
                  ? 'Повтор выключен'
                  : state.repeat === 'all'
                    ? 'Повтор очереди'
                    : 'Повтор трека'
              }
              aria-label="Режим повтора"
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                state.repeat !== 'off'
                  ? 'bg-sky-400/20 text-sky-300'
                  : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              {state.repeat === 'one' ? (
                <Repeat1 className="h-4 w-4" />
              ) : (
                <Repeat className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="h-7 w-px bg-white/10" />

          {/* Audio effect mode switcher + EQ/FX popover button */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full border border-white/[0.1] bg-white/[0.04] p-0.5">
              {SCREENSAVER_EFFECT_PRESETS.map((p) => {
                const isActive = (state.audioEffect?.preset ?? 'normal') === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      window.api.playerSync.sendCommand({ type: 'setEffectPreset', preset: p.id })
                    }
                    className={`rounded-full border px-2.5 py-1 text-[11px] leading-none font-medium transition-all duration-200 ${
                      isActive
                        ? p.activeClass
                        : 'border-transparent text-white/60 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                )
              })}
              {state.audioEffect?.preset === 'custom' && (
                <span className="rounded-full border border-sky-400/50 bg-sky-500/20 px-2 py-1 font-mono text-[10px] leading-none text-sky-200">
                  {speed.toFixed(2)}x
                </span>
              )}
            </div>

            <div ref={fxPopoverRef} className="relative">
              {(() => {
                const eqActive = (state.eqPreset ?? 'flat') !== 'flat'
                const sp8d = Boolean(state.spatial8D)
                const anyActive = (state.audioEffect?.preset ?? 'normal') === 'custom' || eqActive || sp8d
                const eqBands = state.eqBands ?? [0, 0, 0, 0, 0]
                const eqLabels = ['60', '230', '910', '3.6k', '14k']
                const reverbVal = state.audioEffect?.reverb ?? 0
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setFxOpen((v) => !v)}
                      title="Эффекты, 8D звук и 5-полосный эквалайзер"
                      aria-label="Эффекты и эквалайзер"
                      className={`relative flex h-8 w-8 items-center justify-center rounded-xl border transition-all duration-200 ${
                        anyActive
                          ? 'border-white/30 bg-white/[0.16] text-white shadow-[0_0_16px_rgba(255,255,255,0.2)]'
                          : fxOpen
                            ? 'border-white/25 bg-white/[0.14] text-white'
                            : 'border-white/[0.1] bg-white/[0.05] text-white/75 hover:bg-white/[0.12] hover:text-white'
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      {(eqActive || sp8d) && (
                        <span
                          aria-hidden="true"
                          className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-white ring-2 ring-[#0c0e16]"
                        />
                      )}
                    </button>

                    <AnimatePresence>
                      {fxOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 12, scale: 0.95 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.95 }}
                          transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                          className="absolute right-0 bottom-full z-50 mb-4 w-[312px] rounded-2xl border border-white/[0.14] bg-[rgba(12,14,22,0.94)] p-4 text-zinc-100 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.04] p-0.5">
                              <button
                                type="button"
                                onClick={() => setFxTab('effects')}
                                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                  fxTab === 'effects'
                                    ? 'bg-white/[0.14] text-white'
                                    : 'text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                Эффекты
                              </button>
                              <button
                                type="button"
                                onClick={() => setFxTab('eq')}
                                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                  fxTab === 'eq'
                                    ? 'bg-white/[0.14] text-white'
                                    : 'text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                <span>Эквалайзер</span>
                                {eqActive && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                window.api.playerSync.sendCommand({
                                  type: fxTab === 'effects' ? 'resetEffect' : 'resetEq'
                                })
                              }
                              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Сброс</span>
                            </button>
                          </div>

                          {fxTab === 'effects' ? (
                            <div className="mt-4 space-y-3.5 text-[11px]">
                              <div>
                                <div className="mb-1.5 flex justify-between text-zinc-300">
                                  <span>Скорость / Тон</span>
                                  <span className="font-mono text-white">{speed.toFixed(2)}x</span>
                                </div>
                                <div className="relative flex h-4 items-center">
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                                    <div
                                      className="h-full rounded-full bg-gradient-to-r from-violet-500 via-sky-400 to-pink-500"
                                      style={{
                                        width: `${Math.max(0, Math.min(100, ((speed - 0.7) / (1.4 - 0.7)) * 100))}%`
                                      }}
                                    />
                                  </div>
                                  <input
                                    type="range"
                                    min={0.7}
                                    max={1.4}
                                    step={0.01}
                                    value={speed}
                                    onChange={(e) =>
                                      window.api.playerSync.sendCommand({
                                        type: 'setEffectParams',
                                        speed: Number(e.target.value),
                                        reverb: reverbVal
                                      })
                                    }
                                    aria-label="Скорость и тон"
                                    className="sw-range absolute inset-0 h-full w-full"
                                  />
                                </div>
                                <div className="mt-1 flex justify-between font-mono text-[9.5px] text-zinc-500">
                                  <span>0.70x</span>
                                  <span>1.00x</span>
                                  <span>1.40x</span>
                                </div>
                              </div>
                              <div>
                                <div className="mb-1.5 flex justify-between text-zinc-300">
                                  <span>Глубина Reverb</span>
                                  <span className="font-mono text-white">{Math.round(reverbVal)}%</span>
                                </div>
                                <div className="relative flex h-4 items-center">
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                                    <div
                                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-400"
                                      style={{
                                        width: `${Math.max(0, Math.min(100, (reverbVal / 80) * 100))}%`
                                      }}
                                    />
                                  </div>
                                  <input
                                    type="range"
                                    min={0}
                                    max={80}
                                    step={1}
                                    value={reverbVal}
                                    onChange={(e) =>
                                      window.api.playerSync.sendCommand({
                                        type: 'setEffectParams',
                                        speed,
                                        reverb: Number(e.target.value)
                                      })
                                    }
                                    aria-label="Глубина Reverb"
                                    className="sw-range absolute inset-0 h-full w-full"
                                  />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  window.api.playerSync.sendCommand({ type: 'toggleSpatial8D' })
                                }
                                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                                  sp8d
                                    ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                                    : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <Headphones className="h-3.5 w-3.5" />
                                  <span>8D Пространственный звук</span>
                                </span>
                                <span className="text-[10px] uppercase">{sp8d ? 'Вкл' : 'Выкл'}</span>
                              </button>
                            </div>
                          ) : (
                            <div className="mt-4 space-y-3">
                              <div className="flex flex-wrap gap-1">
                                {EQ_PRESETS.map((p) => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() =>
                                      window.api.playerSync.sendCommand({
                                        type: 'setEqPreset',
                                        presetId: p.id
                                      })
                                    }
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                      (state.eqPreset ?? 'flat') === p.id
                                        ? 'border-white/30 bg-white/[0.16] text-white'
                                        : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                                    }`}
                                  >
                                    {p.label}
                                  </button>
                                ))}
                              </div>
                              <div className="grid grid-cols-5 gap-2 pt-1">
                                {eqBands.map((db, idx) => {
                                  const ratio = Math.max(0, Math.min(1, (db + 10) / 20))
                                  const fillBottom = Math.min(50, ratio * 100)
                                  const fillHeight = Math.abs(ratio * 100 - 50)
                                  return (
                                    <div key={eqLabels[idx]} className="flex flex-col items-center gap-1.5">
                                      <span className="font-mono text-[9.5px] text-zinc-300">
                                        {db > 0 ? `+${db}` : db}
                                      </span>
                                      <div className="relative flex h-24 w-6 items-center justify-center">
                                        <div className="relative h-full w-1.5 overflow-hidden rounded-full bg-white/15">
                                          <div
                                            aria-hidden="true"
                                            className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-white/35"
                                          />
                                          <div
                                            className="absolute left-0 w-full rounded-full bg-gradient-to-t from-violet-500 to-sky-400"
                                            style={{
                                              bottom: `${fillBottom}%`,
                                              height: `${fillHeight}%`
                                            }}
                                          />
                                        </div>
                                        <input
                                          type="range"
                                          min={-10}
                                          max={10}
                                          step={0.5}
                                          value={db}
                                          onChange={(e) =>
                                            window.api.playerSync.sendCommand({
                                              type: 'setEqBand',
                                              index: idx,
                                              db: Number(e.target.value)
                                            })
                                          }
                                          aria-label={`EQ ${eqLabels[idx]} Hz`}
                                          className="sw-range absolute inset-0 h-full w-full [writing-mode:vertical-lr] [direction:rtl]"
                                        />
                                      </div>
                                      <span className="text-[9.5px] text-zinc-500">{eqLabels[idx]}</span>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </>
                )
              })()}
            </div>
          </div>

          <div className="h-7 w-px bg-white/10" />

          {/* Volume control */}
          <div
            className="flex items-center gap-2 px-1"
            onWheel={(e) => {
              e.preventDefault()
              const delta = e.deltaY < 0 ? 0.05 : -0.05
              const nextVol = Math.max(
                0,
                Math.min(1, Math.round(((state.isMuted ? 0 : state.volume) + delta) * 100) / 100)
              )
              window.api.playerSync.sendCommand({ type: 'setVolume', volume: nextVol })
            }}
          >
            <button
              type="button"
              onClick={() => window.api.playerSync.sendCommand({ type: 'toggleMute' })}
              title={state.isMuted || state.volume <= 0.001 ? 'Включить звук' : 'Выключить звук'}
              aria-label="Переключить звук"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              {state.isMuted || state.volume <= 0.001 ? (
                <VolumeX className="h-4 w-4 text-rose-300" />
              ) : state.volume < 0.5 ? (
                <Volume1 className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <div className="relative flex h-5 w-20 items-center">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-white/90 to-sky-300"
                  style={{
                    width: `${Math.round((state.isMuted ? 0 : state.volume) * 100)}%`
                  }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={state.isMuted ? 0 : state.volume}
                onChange={(e) =>
                  window.api.playerSync.sendCommand({
                    type: 'setVolume',
                    volume: Number(e.target.value)
                  })
                }
                aria-label="Громкость"
                className="sw-range absolute inset-0 h-full w-full cursor-pointer"
              />
            </div>
          </div>

          <div className="h-7 w-px bg-white/10" />

          {/* Close button */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleClose}
              title="Закрыть (Esc)"
              aria-label="Закрыть заставку"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-red-500/85 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </footer>
    </motion.div>
  )
}
