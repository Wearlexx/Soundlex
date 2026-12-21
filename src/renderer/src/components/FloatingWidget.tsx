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
  sourceLabel: 'SoundWave'
}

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
  const [taskbarVisible, setTaskbarVisible] = useState(true)

  const dragMetaRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    dragging: boolean
    fromPill: boolean
  } | null>(null)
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
      setTaskbarVisible(visible)
      if (!visible) {
        setExpanded(false)
        window.api.widget.setIgnoreMouseEvents(true)
      }
    })

    const onWindowBlur = (): void => {
      if (expandedRef.current && !dragMetaRef.current?.dragging) {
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
    if (!dragMetaRef.current?.dragging && !isDraggingVolumeRef.current) {
      window.api.widget.setIgnoreMouseEvents(true)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>, fromPill: boolean): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button') || target.closest('[role="slider"]')) return

    dragMetaRef.current = {
      pointerId: e.pointerId,
      startX: e.screenX,
      startY: e.screenY,
      dragging: false,
      fromPill
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore capture errors
    }
    window.api.widget.setIgnoreMouseEvents(false)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    const meta = dragMetaRef.current
    if (!meta || meta.pointerId !== e.pointerId) return

    const dx = Math.abs(e.screenX - meta.startX)

    if (!meta.dragging && dx >= 5) {
      meta.dragging = true
      window.api.widget.startDrag(meta.startX, meta.startY)
    }

    if (meta.dragging) {
      window.api.widget.moveDrag(e.screenX, e.screenY)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>): void => {
    const meta = dragMetaRef.current
    if (!meta || meta.pointerId !== e.pointerId) return

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore release errors
    }

    if (meta.dragging) {
      window.api.widget.endDrag()
    } else if (meta.fromPill) {
      setExpanded((prev) => !prev)
    }

    dragMetaRef.current = null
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
    <div className="pointer-events-none flex h-screen w-screen flex-col items-center justify-end bg-transparent pb-[4px]">
      {/* Popup card directly above the docked taskbar pill (Image 3) */}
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
            className="pointer-events-auto mb-2.5 w-[328px] overflow-hidden rounded-[22px] border border-white/[0.2] bg-[rgba(15,18,28,0.88)] p-4 text-zinc-100 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl"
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
            <div className="mt-3.5 flex items-center gap-4">
              <div className="h-[116px] w-[116px] shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/90 shadow-lg">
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
                      className={`h-11 w-11 text-sky-300/90 ${state.isPlaying ? 'animate-spin' : ''}`}
                      style={{ animationDuration: '6s' }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[16px] leading-snug font-bold tracking-tight text-white">
                  {title}
                </div>
                <div className="mt-1 truncate text-[13px] font-medium text-zinc-400">
                  {artist}
                </div>
              </div>
            </div>

            {/* Controls row: Prev, big white circular Play/Pause, Next */}
            <div className="mt-5 flex items-center justify-center gap-7">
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
                className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-white text-black shadow-[0_8px_24px_rgba(255,255,255,0.24)] transition-transform hover:scale-105 active:scale-95"
              >
                {state.isPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-6 w-6 fill-current" />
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
            <div className="mt-5 flex items-center gap-3">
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

      {/* Always-visible taskbar-docked pill capsule anchored left of WIN button */}
      <motion.div
        data-widget-part="pill"
        initial={false}
        animate={taskbarVisible ? { opacity: 1, y: 0 } : { opacity: 0, y: 18 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        onMouseEnter={handleMouseEnterSurface}
        onMouseLeave={handleMouseLeaveSurface}
        onPointerDown={(e) => handlePointerDown(e, true)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`flex h-[40px] w-[248px] shrink-0 cursor-pointer items-center gap-2.5 rounded-full border border-white/[0.22] bg-[rgba(12,15,24,0.9)] py-1.5 pr-3.5 pl-1.5 text-zinc-100 shadow-[0_8px_24px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl transition-colors hover:border-white/[0.3] hover:bg-[rgba(18,22,34,0.95)] ${
          taskbarVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <div className="h-7 w-7 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-zinc-900">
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
      </motion.div>
    </div>
  )
}
