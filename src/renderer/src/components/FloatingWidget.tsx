import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronLeft,
  Disc3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { PlayerSyncState } from '@shared/types'
import { toMediaUrl } from '@renderer/utils/format'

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
  sourceLabel: 'SoundWave',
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

function BlueEqualizer({ isPlaying }: { isPlaying: boolean }): React.JSX.Element {
  return (
    <div className="flex h-3.5 shrink-0 items-end gap-[2.5px]" aria-hidden="true">
      {EQ_BARS.map((bar, idx) => (
        <motion.span
          key={idx}
          className="w-[3px] origin-bottom rounded-full bg-gradient-to-t from-blue-500 to-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.55)]"
          style={{ height: '100%' }}
          animate={isPlaying ? { scaleY: bar.keyframes } : { scaleY: 0.24 }}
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

  const isDraggingVolumeRef = useRef(false)
  const expandedRef = useRef(false)

  useEffect(() => {
    expandedRef.current = expanded
    window.api.widget.setExpanded(expanded)
  }, [expanded])

  useEffect(() => {
    let active = true
    void window.api.playerSync.getState().then((initial) => {
      if (active && initial) setState(initial)
    })

    const unsubscribe = window.api.playerSync.onStateUpdate((next) => {
      setState((prev) =>
        isDraggingVolumeRef.current
          ? { ...next, volume: prev.volume, isMuted: prev.isMuted }
          : next
      )
    })

    const unsubCollapse = window.api.widget.onCollapse(() => {
      setExpanded(false)
      window.api.widget.setIgnoreMouseEvents(true)
    })

    const unsubTaskbarVis = window.api.widget.onTaskbarVisibilityChange((visible) => {
      if (!visible) {
        setExpanded(false)
        window.api.widget.setIgnoreMouseEvents(true)
      }
    })

    const onWindowBlur = (): void => {
      if (expandedRef.current) {
        setExpanded(false)
        window.api.widget.setIgnoreMouseEvents(true)
      }
    }
    window.addEventListener('blur', onWindowBlur)

    // Ensure transparent outer canvas starts click-through
    window.api.widget.setIgnoreMouseEvents(true)

    return () => {
      active = false
      unsubscribe()
      unsubCollapse()
      unsubTaskbarVis()
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [])

  const handleMouseEnterSurface = (): void => {
    window.api.widget.setIgnoreMouseEvents(false)
  }

  const handleMouseLeaveSurface = (): void => {
    if (!isDraggingVolumeRef.current) {
      window.api.widget.setIgnoreMouseEvents(true)
    }
  }

  const volumeFromEvent = (e: React.PointerEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return state.volume
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  }

  const applyVolume = (nextVol: number): void => {
    setState((prev) => ({ ...prev, volume: nextVol, isMuted: nextVol === 0 }))
    window.api.playerSync.sendCommand({ type: 'setVolume', volume: nextVol })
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
    applyVolume(volumeFromEvent(e))
  }

  const handleVolumePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isDraggingVolumeRef.current) return
    e.stopPropagation()
    applyVolume(volumeFromEvent(e))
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
    applyVolume(volumeFromEvent(e))
    isDraggingVolumeRef.current = false
  }

  const coverUrl = toMediaUrl(state.track?.cover_path)
  const effectiveVolume = state.isMuted ? 0 : state.volume
  const volumePct = Math.round(effectiveVolume * 100)
  const title = state.track?.title ?? 'SoundWave'
  const artist = state.track?.artist ?? 'Нет активного трека'

  return (
    <div className="pointer-events-none flex h-screen w-screen flex-col items-center justify-end bg-transparent pb-[5px]">
      {/* Popup card directly above the docked taskbar pill */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            key="popover-card"
            data-widget-part="card"
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            onMouseEnter={handleMouseEnterSurface}
            onMouseLeave={handleMouseLeaveSurface}
            className="pointer-events-auto mb-3 w-[328px] overflow-hidden rounded-[22px] border border-white/[0.2] bg-[rgba(15,18,28,0.88)] p-3.5 text-zinc-100 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl"
          >
            {/* Top row: < collapse + source label | animated blue equalizer */}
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
                  {state.sourceLabel || 'SoundWave'}
                </button>
              </div>
              <BlueEqualizer isPlaying={state.isPlaying} />
            </div>

            {/* Middle row: large square cover + bold title/artist */}
            <div className="mt-3 flex items-center gap-3.5">
              <div className="h-[104px] w-[104px] shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/90 shadow-lg">
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={title}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/25 via-blue-600/20 to-indigo-900/45">
                    <Disc3
                      className={`h-10 w-10 text-sky-300/90 ${state.isPlaying ? 'animate-spin' : ''}`}
                      style={{ animationDuration: '6s' }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[15px] leading-snug font-bold tracking-tight text-white">
                  {title}
                </div>
                <div className="mt-1 truncate text-[12.5px] font-medium text-zinc-400">
                  {artist}
                </div>
              </div>
            </div>

            {/* Audio effect mode switcher */}
            <div className="mt-3 flex items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.04] p-0.5">
              {WIDGET_EFFECT_PRESETS.map((p) => {
                const isActive = (state.audioEffect?.preset ?? 'normal') === p.id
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
              {state.audioEffect?.preset === 'custom' && (
                <span className="shrink-0 rounded-lg border border-sky-400/50 bg-sky-500/20 px-1.5 py-1 font-mono text-[10px] leading-none text-sky-200">
                  {state.audioEffect.speed.toFixed(2)}x
                </span>
              )}
            </div>

            {/* Controls row: Prev, big white circular Play/Pause, Next */}
            <div className="mt-3.5 flex items-center justify-center gap-7">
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
                className="flex h-[46px] w-[46px] items-center justify-center rounded-full bg-white text-black shadow-[0_8px_24px_rgba(255,255,255,0.24)] transition-transform hover:scale-105 active:scale-95"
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

            {/* Bottom row: speaker icon + thick rounded white pill volume bar */}
            <div className="mt-3.5 flex items-center gap-3">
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
                className="relative h-6 flex-1 cursor-pointer touch-none overflow-hidden rounded-lg bg-white/[0.14] outline-none"
              >
                <div
                  className="pointer-events-none h-full rounded-lg bg-white/95"
                  style={{ width: `${volumePct}%` }}
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Native-feeling taskbar pill locked 10px left of WIN button (no drag, no extra slide/fade lag) */}
      <div
        role="button"
        tabIndex={0}
        data-widget-part="pill"
        aria-label={expanded ? 'Свернуть мини-плеер' : 'Открыть мини-плеер'}
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setExpanded((prev) => !prev)
          }
        }}
        onMouseEnter={handleMouseEnterSurface}
        onMouseLeave={handleMouseLeaveSurface}
        className="pointer-events-auto flex h-[38px] w-[248px] shrink-0 cursor-pointer select-none items-center gap-2.5 rounded-full border border-white/[0.16] bg-[rgba(14,17,26,0.86)] py-1 pr-3 pl-1.5 text-zinc-100 shadow-[0_1px_6px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl transition-colors hover:border-white/[0.26] hover:bg-[rgba(22,26,38,0.94)]"
      >
        <div className="h-[26px] w-[26px] shrink-0 overflow-hidden rounded-md border border-white/10 bg-zinc-900">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={title}
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/30 to-blue-700/30">
              <Disc3 className="h-3.5 w-3.5 text-sky-300" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] leading-tight font-bold text-white">
            {title}
          </div>
          <div className="truncate text-[10.5px] leading-tight text-zinc-400">
            {artist}
          </div>
        </div>

        <BlueEqualizer isPlaying={state.isPlaying} />
      </div>
    </div>
  )
}
