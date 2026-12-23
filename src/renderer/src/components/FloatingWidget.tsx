import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronLeft,
  Disc3,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { PlayerSyncState, WidgetTaskbarLayout } from '@shared/types'
import { rgbToCss } from '@renderer/utils/colorExtractor'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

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
  ambientColor: { r: 56, g: 189, b: 248 },
  sourceLabel: 'Soundlex',
  audioEffect: { preset: 'normal', speed: 1.0, reverb: 0 }
}

const WIDGET_EFFECT_PRESETS: Array<{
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
      'border-violet-400/60 bg-violet-500/25 text-violet-200 shadow-[0_0_12px_rgba(139,92,246,0.45)]'
  },
  {
    id: 'nightcore',
    label: 'Nightcore',
    activeClass:
      'border-pink-400/60 bg-pink-500/25 text-pink-200 shadow-[0_0_12px_rgba(236,72,153,0.45)]'
  }
]

const EQ_BARS = [
  { keyframes: [0.28, 0.92, 0.45, 0.78, 0.28], duration: 0.85 },
  { keyframes: [0.55, 0.3, 1.0, 0.42, 0.55], duration: 0.72 },
  { keyframes: [0.35, 0.84, 0.32, 0.96, 0.35], duration: 0.94 },
  { keyframes: [0.68, 0.4, 0.82, 0.26, 0.68], duration: 0.68 }
]

function AmbientEqualizer({
  isPlaying,
  color
}: {
  isPlaying: boolean
  color: { r: number; g: number; b: number }
}): React.JSX.Element {
  return (
    <div className="flex h-3.5 shrink-0 items-end gap-[2.5px]" aria-hidden="true">
      {EQ_BARS.map((bar, idx) => (
        <motion.span
          key={idx}
          className="w-[2.5px] origin-bottom rounded-full"
          style={{
            height: '100%',
            background: `linear-gradient(to top, ${rgbToCss(color, 0.85)}, rgba(255,255,255,0.92))`,
            boxShadow: isPlaying ? `0 0 6px ${rgbToCss(color, 0.55)}` : undefined
          }}
          animate={isPlaying ? { scaleY: bar.keyframes } : { scaleY: 0.26 }}
          transition={
            isPlaying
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
  )
}

export function FloatingWidget(): React.JSX.Element {
  const [state, setState] = useState<PlayerSyncState>(INITIAL_STATE)
  const [expanded, setExpanded] = useState(false)
  const [pillHovered, setPillHovered] = useState(false)
  const [showEffectTune, setShowEffectTune] = useState(false)
  const [isRenderingMp3, setIsRenderingMp3] = useState(false)
  const [renderFeedback, setRenderFeedback] = useState<string | null>(null)
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [taskbarLayout, setTaskbarLayout] = useState<WidgetTaskbarLayout>({
    style: 'win11',
    pillHeight: 40
  })

  const isDraggingVolumeRef = useRef(false)
  const isDraggingEffectRef = useRef(false)
  const isDraggingSeekRef = useRef(false)
  const committedSeekRef = useRef<{ value: number; until: number } | null>(null)
  const expandedRef = useRef(false)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    expandedRef.current = expanded
    if (!expanded) {
      setShowEffectTune(false)
    }
    window.api.widget.setExpanded(expanded)
  }, [expanded])

  useEffect(() => {
    let active = true
    void window.api.playerSync.getState().then((initial) => {
      if (active && initial) setState(initial)
    })

    const unsubscribe = window.api.playerSync.onStateUpdate((next) => {
      setState((prev) => {
        if (prev.track?.id !== next.track?.id) {
          committedSeekRef.current = null
        }
        let holdCurrentTime: { currentTime: number } | Record<string, never> = {}
        if (isDraggingSeekRef.current) {
          holdCurrentTime = { currentTime: prev.currentTime }
        } else if (committedSeekRef.current) {
          const committed = committedSeekRef.current
          if (
            performance.now() >= committed.until ||
            Math.abs(next.currentTime - committed.value) < 1.5
          ) {
            committedSeekRef.current = null
          } else {
            holdCurrentTime = { currentTime: committed.value }
          }
        }
        return {
          ...next,
          ...(isDraggingVolumeRef.current ? { volume: prev.volume, isMuted: prev.isMuted } : {}),
          ...(isDraggingEffectRef.current ? { audioEffect: prev.audioEffect } : {}),
          ...holdCurrentTime
        }
      })
    })

    const unsubCollapse = window.api.widget.onCollapse(() => {
      setExpanded(false)
      setShowEffectTune(false)
      window.api.widget.setIgnoreMouseEvents(true)
    })

    const unsubTaskbarVis = window.api.widget.onTaskbarVisibilityChange((visible) => {
      if (!visible) {
        setExpanded(false)
        setPillHovered(false)
        setShowEffectTune(false)
        window.api.widget.setIgnoreMouseEvents(true)
      }
    })

    const unsubTaskbarLayout = window.api.widget.onTaskbarLayoutChange((layout) => {
      if (layout && (layout.style === 'win10' || layout.style === 'win11')) {
        setTaskbarLayout(layout)
      }
    })

    const onWindowBlur = (): void => {
      if (expandedRef.current) {
        setExpanded(false)
        setShowEffectTune(false)
        window.api.widget.setIgnoreMouseEvents(true)
      }
    }
    window.addEventListener('blur', onWindowBlur)

    window.api.widget.setIgnoreMouseEvents(true)

    return () => {
      active = false
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
      unsubscribe()
      unsubCollapse()
      unsubTaskbarVis()
      unsubTaskbarLayout()
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [])

  const handleMouseEnterSurface = (): void => {
    window.api.widget.setIgnoreMouseEvents(false)
  }

  const handleMouseLeaveSurface = (): void => {
    if (
      !isDraggingVolumeRef.current &&
      !isDraggingEffectRef.current &&
      !isDraggingSeekRef.current
    ) {
      window.api.widget.setIgnoreMouseEvents(true)
    }
  }

  const ratioFromEvent = (e: React.PointerEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  }

  const applyVolume = (nextVol: number): void => {
    const clamped = Math.max(0, Math.min(1, nextVol))
    setState((prev) => ({ ...prev, volume: clamped, isMuted: clamped === 0 }))
    window.api.playerSync.sendCommand({ type: 'setVolume', volume: clamped })
  }

  const handlePillWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    if (Math.abs(e.deltaY) < 4) return
    e.stopPropagation()
    const base = state.isMuted ? 0 : state.volume
    const delta = e.deltaY < 0 ? 0.05 : -0.05
    applyVolume(base + delta)
  }

  const handleVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    isDraggingVolumeRef.current = true
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore capture errors
    }
    window.api.widget.setIgnoreMouseEvents(false)
    applyVolume(ratioFromEvent(e))
  }

  const handleVolumePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isDraggingVolumeRef.current) return
    e.stopPropagation()
    applyVolume(ratioFromEvent(e))
  }

  const handleVolumePointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isDraggingVolumeRef.current) return
    e.stopPropagation()
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore release errors
    }
    applyVolume(ratioFromEvent(e))
    isDraggingVolumeRef.current = false
  }

  // Interactive seek bar in the flyout card
  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || !state.track || state.duration <= 0) return
    e.preventDefault()
    e.stopPropagation()
    isDraggingSeekRef.current = true
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore
    }
    window.api.widget.setIgnoreMouseEvents(false)
    setScrubTime(ratioFromEvent(e) * state.duration)
  }

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isDraggingSeekRef.current || state.duration <= 0) return
    e.stopPropagation()
    setScrubTime(ratioFromEvent(e) * state.duration)
  }

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isDraggingSeekRef.current) return
    e.stopPropagation()
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore
    }
    const targetSec = ratioFromEvent(e) * Math.max(0, state.duration)
    isDraggingSeekRef.current = false
    setScrubTime(null)
    committedSeekRef.current = { value: targetSec, until: performance.now() + 700 }
    setState((prev) => ({ ...prev, currentTime: targetSec }))
    window.api.playerSync.sendCommand({ type: 'seek', time: targetSec })
  }

  const applySpeedFromRatio = (ratio: number): void => {
    const speed = Math.round((0.7 + ratio * 0.7) * 100) / 100
    setState((prev) => ({
      ...prev,
      audioEffect: { ...(prev.audioEffect ?? { preset: 'custom', speed: 1, reverb: 0 }), preset: 'custom', speed }
    }))
    window.api.playerSync.sendCommand({ type: 'setEffectParams', speed })
  }

  const applyReverbFromRatio = (ratio: number): void => {
    const reverb = Math.round(ratio * 80)
    setState((prev) => ({
      ...prev,
      audioEffect: { ...(prev.audioEffect ?? { preset: 'custom', speed: 1, reverb: 0 }), preset: 'custom', reverb }
    }))
    window.api.playerSync.sendCommand({ type: 'setEffectParams', reverb })
  }

  const makeEffectSliderHandlers = (apply: (ratio: number) => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      isDraggingEffectRef.current = true
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Ignore
      }
      window.api.widget.setIgnoreMouseEvents(false)
      apply(ratioFromEvent(e))
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!isDraggingEffectRef.current) return
      e.stopPropagation()
      apply(ratioFromEvent(e))
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!isDraggingEffectRef.current) return
      e.stopPropagation()
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId)
        }
      } catch {
        // Ignore
      }
      apply(ratioFromEvent(e))
      isDraggingEffectRef.current = false
    },
    onPointerCancel: (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!isDraggingEffectRef.current) return
      isDraggingEffectRef.current = false
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId)
        }
      } catch {
        // Ignore
      }
    }
  })

  const showTempFeedback = (msg: string): void => {
    setRenderFeedback(msg)
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = setTimeout(() => {
      setRenderFeedback(null)
    }, 2500)
  }

  const handleRenderMp3 = async (): Promise<void> => {
    if (!state.track?.file_path || isRenderingMp3) return
    setIsRenderingMp3(true)
    try {
      const baseUrl = await window.api.backend.getUrl()
      const effect = state.audioEffect ?? { preset: 'normal', speed: 1.0, reverb: 0 }
      const res = await fetch(`${baseUrl}/api/render-effect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          track_id: state.track.id,
          speed: effect.speed,
          reverb: effect.reverb,
          preset: effect.preset
        })
      })
      if (!res.ok) {
        throw new Error('Ошибка экспорта')
      }
      showTempFeedback('Сохранено!')
    } catch {
      showTempFeedback('Ошибка')
    } finally {
      setIsRenderingMp3(false)
    }
  }

  const coverUrl = toMediaUrl(state.track?.cover_path)
  const ambient = state.ambientColor ?? { r: 56, g: 189, b: 248 }
  const effectiveVolume = state.isMuted ? 0 : state.volume
  const volumePct = Math.round(effectiveVolume * 100)
  const title = state.track?.title ?? 'Soundlex'
  const artist = state.track?.artist ?? 'Нет активного трека'

  const effect = state.audioEffect ?? { preset: 'normal', speed: 1.0, reverb: 0 }
  const safeRate = Math.max(0.5, effect.speed || 1)
  const semitones = 12 * Math.log2(safeRate)
  const semitoneText = `${semitones >= 0 ? '+' : ''}${semitones.toFixed(1)} st`
  const speedPct = Math.max(0, Math.min(100, ((effect.speed - 0.7) / 0.7) * 100))
  const reverbPct = Math.max(0, Math.min(100, (effect.reverb / 80) * 100))

  const displayTime = scrubTime !== null ? scrubTime : state.currentTime
  const progressRatio =
    state.duration > 0 ? Math.max(0, Math.min(1, displayTime / state.duration)) : 0
  const progressPct = progressRatio * 100

  const speedHandlers = makeEffectSliderHandlers(applySpeedFromRatio)
  const reverbHandlers = makeEffectSliderHandlers(applyReverbFromRatio)

  return (
    <div className="pointer-events-none flex h-screen w-screen flex-col items-center justify-end bg-transparent pb-[4px]">
      {/* Windows 11 acrylic flyout card anchored directly above the taskbar tile */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            key="popover-card"
            data-widget-part="card"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            onMouseEnter={handleMouseEnterSurface}
            onMouseLeave={handleMouseLeaveSurface}
            className="pointer-events-auto relative mb-3 w-[332px] overflow-hidden rounded-2xl border border-white/[0.16] bg-[rgba(18,20,30,0.9)] p-3.5 text-zinc-100 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-2xl"
            style={{
              backgroundImage: `radial-gradient(ellipse 90% 55% at 25% 0%, ${rgbToCss(ambient, 0.2)}, transparent 70%)`
            }}
          >
            {/* Top row */}
            <div className="flex items-center justify-between">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  title="Свернуть"
                  aria-label="Свернуть"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => window.api.playerSync.sendCommand({ type: 'openMainWindow' })}
                  title="Открыть основной плеер"
                  className="truncate rounded-md px-1.5 py-0.5 text-[13px] font-semibold tracking-tight text-white transition-colors hover:bg-white/[0.08]"
                >
                  {state.sourceLabel || 'Soundlex'}
                </button>
              </div>
              <AmbientEqualizer isPlaying={state.isPlaying} color={ambient} />
            </div>

            {/* Cover + Title / Artist */}
            <div className="mt-2.5 flex items-center gap-3.5">
              <div className="h-[88px] w-[88px] shrink-0 overflow-hidden rounded-xl border border-white/12 bg-zinc-900/90 shadow-lg">
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={title}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/25 via-violet-600/20 to-emerald-900/40">
                    <Disc3
                      className={`h-9 w-9 text-sky-300/90 ${state.isPlaying ? 'animate-spin' : ''}`}
                      style={{ animationDuration: '6s' }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[14.5px] leading-snug font-bold tracking-tight text-white">
                  {title}
                </div>
                <div className="mt-1 truncate text-[12px] font-medium text-zinc-400">
                  {artist}
                </div>
              </div>
            </div>

            {/* Compact interactive SeekBar inside the taskbar flyout */}
            {state.track && state.duration > 0 && (
              <div className="mt-3">
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Перемотка трека"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(state.duration)}
                  aria-valuenow={Math.round(displayTime)}
                  onPointerDown={handleSeekPointerDown}
                  onPointerMove={handleSeekPointerMove}
                  onPointerUp={handleSeekPointerUp}
                  onPointerCancel={handleSeekPointerUp}
                  className="group relative flex h-4 cursor-pointer touch-none items-center outline-none"
                >
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="pointer-events-none h-full rounded-full"
                      style={{
                        width: `${progressPct}%`,
                        backgroundColor: rgbToCss(ambient, 0.96)
                      }}
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow transition-opacity group-hover:opacity-100"
                    style={{ left: `${progressPct}%` }}
                  />
                </div>
                <div className="mt-0.5 flex justify-between font-mono text-[10px] text-zinc-400 tabular-nums">
                  <span>{formatDuration(displayTime / safeRate)}</span>
                  <span>
                    -{formatDuration(Math.max(0, state.duration - displayTime) / safeRate)}
                  </span>
                </div>
              </div>
            )}

            {/* Audio effect mode switcher + fine-tune drawer toggle */}
            <div className="mt-2.5 flex items-center gap-1.5">
              <div className="flex flex-1 items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.04] p-0.5">
                {WIDGET_EFFECT_PRESETS.map((p) => {
                  const isActive = effect.preset === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        window.api.playerSync.sendCommand({ type: 'setEffectPreset', preset: p.id })
                      }
                      className={`flex-1 rounded-lg border py-1 text-[10.5px] leading-none font-medium transition-all duration-200 ${
                        isActive
                          ? p.activeClass
                          : 'border-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowEffectTune((prev) => !prev)}
                title="Тонкая настройка Slowed / Reverb"
                aria-label="Тонкая настройка эффектов"
                aria-expanded={showEffectTune}
                className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg border transition-all duration-200 ${
                  showEffectTune || effect.preset === 'custom'
                    ? 'border-sky-400/60 bg-sky-500/25 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                    : 'border-white/[0.1] bg-white/[0.05] text-zinc-300 hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Expandable inline fine-tuning drawer */}
            <AnimatePresence initial={false}>
              {showEffectTune && (
                <motion.div
                  key="effect-tune-drawer"
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 10 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="rounded-xl border border-white/[0.1] bg-black/30 px-3 py-2.5">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[10.5px]">
                        <span className="font-medium text-zinc-300">Скорость / Тон</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {effect.speed.toFixed(2)}x{' '}
                          <span className="text-zinc-500">({semitoneText})</span>
                        </span>
                      </div>
                      <div
                        role="slider"
                        tabIndex={0}
                        aria-label="Скорость и тон"
                        aria-valuemin={70}
                        aria-valuemax={140}
                        aria-valuenow={Math.round(effect.speed * 100)}
                        {...speedHandlers}
                        className="relative flex h-4 cursor-pointer touch-none items-center outline-none"
                      >
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                          <div
                            className="pointer-events-none h-full rounded-full bg-gradient-to-r from-violet-500 via-sky-400 to-pink-500"
                            style={{ width: `${speedPct}%` }}
                          />
                        </div>
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                          style={{ left: `${speedPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2">
                      <div className="mb-1 flex items-center justify-between text-[10.5px]">
                        <span className="font-medium text-zinc-300">Глубина Reverb</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {Math.round(effect.reverb)}%
                        </span>
                      </div>
                      <div
                        role="slider"
                        tabIndex={0}
                        aria-label="Глубина Reverb"
                        aria-valuemin={0}
                        aria-valuemax={80}
                        aria-valuenow={Math.round(effect.reverb)}
                        {...reverbHandlers}
                        className="relative flex h-4 cursor-pointer touch-none items-center outline-none"
                      >
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                          <div
                            className="pointer-events-none h-full rounded-full bg-gradient-to-r from-sky-500 to-violet-400"
                            style={{ width: `${reverbPct}%` }}
                          />
                        </div>
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                          style={{ left: `${reverbPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.08] pt-2">
                      <button
                        type="button"
                        onClick={() => window.api.playerSync.sendCommand({ type: 'resetEffect' })}
                        className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Сбросить</span>
                      </button>

                      <button
                        type="button"
                        disabled={!state.track?.file_path || isRenderingMp3}
                        onClick={() => void handleRenderMp3()}
                        className="flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.07] px-2.5 py-1 text-[10.5px] font-medium text-white transition-colors hover:border-violet-400/50 hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isRenderingMp3 ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Download className="h-3 w-3" />
                        )}
                        <span>
                          {isRenderingMp3 ? 'Рендер...' : renderFeedback ?? 'В MP3'}
                        </span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Controls row */}
            <div className="mt-3 flex items-center justify-center gap-7">
              <button
                type="button"
                onClick={() => window.api.playerSync.sendCommand({ type: 'prev' })}
                title="Назад"
                aria-label="Назад"
                className="flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-95"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => window.api.playerSync.sendCommand({ type: 'togglePlay' })}
                title={state.isPlaying ? 'Пауза' : 'Плей'}
                aria-label={state.isPlaying ? 'Пауза' : 'Плей'}
                className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-white text-black shadow-[0_8px_24px_rgba(255,255,255,0.22)] transition-transform hover:scale-105 active:scale-95"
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
                className="flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-95"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>
            </div>

            {/* Volume bar */}
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={() => window.api.playerSync.sendCommand({ type: 'toggleMute' })}
                title={state.isMuted ? 'Включить звук' : 'Выключить звук'}
                aria-label={state.isMuted ? 'Включить звук' : 'Выключить звук'}
                className="shrink-0 text-zinc-300 transition-colors hover:text-white"
              >
                {state.isMuted || state.volume === 0 ? (
                  <VolumeX className="h-4 w-4 text-zinc-500" />
                ) : (
                  <Volume2 className="h-4 w-4 text-white/85" />
                )}
              </button>

              <div
                role="slider"
                tabIndex={0}
                aria-label="Громкость"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={volumePct}
                onPointerDown={handleVolumePointerDown}
                onPointerMove={handleVolumePointerMove}
                onPointerUp={handleVolumePointerUp}
                onPointerCancel={handleVolumePointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault()
                    applyVolume(Math.max(0, effectiveVolume - 0.05))
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault()
                    applyVolume(Math.min(1, effectiveVolume + 0.05))
                  }
                }}
                className="relative h-5 flex-1 cursor-pointer touch-none overflow-hidden rounded-lg bg-white/[0.14] outline-none"
              >
                <div
                  className="pointer-events-none h-full rounded-lg bg-white/95"
                  style={{ width: `${volumePct}%` }}
                />
              </div>
              <span className="w-8 shrink-0 text-right font-mono text-[10px] text-zinc-400 tabular-nums">
                {volumePct}%
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Native Windows 10/11 Taskbar Tile */}
      {(() => {
        const isWin10 = taskbarLayout.style === 'win10' || taskbarLayout.pillHeight <= 34
        return (
          <div
            role="button"
            tabIndex={0}
            data-widget-part="pill"
            aria-label={expanded ? 'Свернуть мини-плеер' : 'Открыть мини-плеер'}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            onWheel={handlePillWheel}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setExpanded((prev) => !prev)
              }
            }}
            onMouseEnter={() => {
              setPillHovered(true)
              handleMouseEnterSurface()
            }}
            onMouseLeave={() => {
              setPillHovered(false)
              handleMouseLeaveSurface()
            }}
            style={{ height: `${taskbarLayout.pillHeight}px` }}
            title="Клик — открыть карточку • Колёсико — громкость"
            className={`pointer-events-auto relative flex w-[248px] shrink-0 cursor-pointer select-none items-center border text-zinc-100 transition-all duration-150 ${
              isWin10 ? 'gap-2 rounded-[4px] px-1.5' : 'gap-2.5 rounded-[6px] px-2'
            } ${
              expanded
                ? isWin10
                  ? 'border-white/[0.14] bg-white/[0.12]'
                  : 'border-white/[0.1] bg-white/[0.1]'
                : pillHovered
                  ? isWin10
                    ? 'border-white/[0.12] bg-white/[0.11]'
                    : 'border-white/[0.08] bg-white/[0.07]'
                  : isWin10
                    ? 'border-transparent bg-black/25'
                    : 'border-transparent bg-transparent'
            }`}
          >
            {/* Crisp rounded-square cover art */}
            <div
              className={`shrink-0 overflow-hidden border border-white/10 bg-zinc-900/80 shadow-sm ${
                isWin10 ? 'h-[24px] w-[24px] rounded-[4px]' : 'h-[28px] w-[28px] rounded-[6px]'
              }`}
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={title}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/35 via-violet-600/30 to-emerald-600/30">
                  <Disc3 className={`${isWin10 ? 'h-3 w-3' : 'h-3.5 w-3.5'} text-white/90`} />
                </div>
              )}
            </div>

            {/* Track title & artist */}
            <div className="min-w-0 flex-1">
              <div
                className={`truncate leading-[1.12] font-semibold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] ${
                  isWin10 ? 'text-[11px]' : 'text-[12px]'
                }`}
              >
                {title}
              </div>
              <div
                className={`truncate leading-[1.12] text-white/65 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)] ${
                  isWin10 ? 'text-[9.5px]' : 'text-[10.5px]'
                }`}
              >
                {artist}
              </div>
            </div>

            {/* Right slot: animated equalizer at rest, inline Play/Pause + Next on hover */}
            {pillHovered && state.track ? (
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    window.api.playerSync.sendCommand({ type: 'togglePlay' })
                  }}
                  title={state.isPlaying ? 'Пауза' : 'Плей'}
                  aria-label={state.isPlaying ? 'Пауза' : 'Плей'}
                  className={`flex items-center justify-center text-white/90 transition-colors hover:bg-white/[0.14] hover:text-white ${
                    isWin10 ? 'h-5 w-5 rounded-[3px]' : 'h-6 w-6 rounded-[5px]'
                  }`}
                >
                  {state.isPlaying ? (
                    <Pause className={`${isWin10 ? 'h-3 w-3' : 'h-3.5 w-3.5'} fill-current`} />
                  ) : (
                    <Play className={`ml-0.5 ${isWin10 ? 'h-3 w-3' : 'h-3.5 w-3.5'} fill-current`} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    window.api.playerSync.sendCommand({ type: 'next' })
                  }}
                  title="Следующий трек"
                  aria-label="Следующий трек"
                  className={`flex items-center justify-center text-white/85 transition-colors hover:bg-white/[0.14] hover:text-white ${
                    isWin10 ? 'h-5 w-5 rounded-[3px]' : 'h-6 w-6 rounded-[5px]'
                  }`}
                >
                  <SkipForward className={`${isWin10 ? 'h-3 w-3' : 'h-3.5 w-3.5'} fill-current`} />
                </button>
              </div>
            ) : (
              <AmbientEqualizer isPlaying={state.isPlaying} color={ambient} />
            )}

            {/* Bottom indicator / subtle ambient playback progress hairline */}
            {state.track && state.duration > 0 && state.isPlaying ? (
              <div className="pointer-events-none absolute right-2 bottom-[1.5px] left-2 h-[2px] overflow-hidden rounded-full bg-white/[0.16]">
                <div
                  className="h-full rounded-full transition-[width] duration-200"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: rgbToCss(ambient, 0.96)
                  }}
                />
              </div>
            ) : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-[1.5px] left-1/2 h-[2.5px] -translate-x-1/2 rounded-full transition-all duration-200"
                style={{
                  width: expanded ? '18px' : state.track ? '10px' : '0px',
                  backgroundColor: expanded
                    ? rgbToCss(ambient, 0.95)
                    : 'rgba(255, 255, 255, 0.45)'
                }}
              />
            )}
          </div>
        )
      })()}
    </div>
  )
}
