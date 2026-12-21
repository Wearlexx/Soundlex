import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronDown,
  Disc3,
  ExternalLink,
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

export function FloatingWidget(): React.JSX.Element {
  const [state, setState] = useState<PlayerSyncState>(INITIAL_STATE)
  const [expanded, setExpanded] = useState(false)

  const dragMetaRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    dragging: boolean
    fromPill: boolean
  } | null>(null)
  const isDraggingVolumeRef = useRef(false)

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

    // Ensure transparent outer canvas starts click-through
    window.api.widget.setIgnoreMouseEvents(true)

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const handleMouseEnterSurface = (): void => {
    window.api.widget.setIgnoreMouseEvents(false)
  }

  const handleMouseLeaveSurface = (): void => {
    if (!dragMetaRef.current?.dragging) {
      window.api.widget.setIgnoreMouseEvents(true)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>, fromPill: boolean): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button') || target.closest('input')) return

    dragMetaRef.current = {
      pointerId: e.pointerId,
      startX: e.screenX,
      startY: e.screenY,
      dragging: false,
      fromPill
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    window.api.widget.setIgnoreMouseEvents(false)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    const meta = dragMetaRef.current
    if (!meta || meta.pointerId !== e.pointerId) return

    const dx = Math.abs(e.screenX - meta.startX)
    const dy = Math.abs(e.screenY - meta.startY)

    if (!meta.dragging && (dx >= 5 || dy >= 5)) {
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

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    if (meta.dragging) {
      window.api.widget.endDrag()
    } else if (meta.fromPill) {
      setExpanded(true)
    }

    dragMetaRef.current = null
  }

  const coverUrl = toMediaUrl(state.track?.cover_path)
  const effectiveVolume = state.isMuted ? 0 : state.volume
  const volumePct = Math.round(effectiveVolume * 100)
  const title = state.track?.title ?? 'SoundWave'
  const artist = state.track?.artist ?? 'Нет активного трека'

  return (
    <div className="pointer-events-none flex h-screen w-screen flex-col items-center justify-end bg-transparent pb-3">
      <AnimatePresence mode="wait">
        {expanded ? (
          <motion.div
            key="popover"
            initial={{ opacity: 0, y: 20, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onMouseEnter={handleMouseEnterSurface}
            onMouseLeave={handleMouseLeaveSurface}
            className="pointer-events-auto w-[320px] overflow-hidden rounded-2xl border border-white/[0.14] bg-[rgba(18,20,28,0.82)] p-4 text-zinc-100 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
          >
            {/* Top draggable header: source/status + actions */}
            <div
              onPointerDown={(e) => handlePointerDown(e, false)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="mb-3.5 flex cursor-grab items-center justify-between active:cursor-grabbing"
            >
              <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.06] px-2.5 py-1 text-[10px] font-medium text-zinc-200">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    state.isPlaying ? 'bg-sky-400 shadow-[0_0_8px_#38bdf8]' : 'bg-zinc-500'
                  }`}
                />
                <span>{state.sourceLabel || 'SoundWave'}</span>
                <span className="text-zinc-500">•</span>
                <span className="text-zinc-400">
                  {state.isPlaying ? 'Играет' : state.track ? 'Пауза' : 'Ожидание'}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => window.api.playerSync.sendCommand({ type: 'openMainWindow' })}
                  title="Открыть плеер"
                  aria-label="Открыть плеер"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.1] hover:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  title="Свернуть"
                  aria-label="Свернуть"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Middle: Large square cover + title/artist */}
            <div className="flex items-center gap-3.5">
              <div className="h-[78px] w-[78px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90 shadow-lg">
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={title}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/25 via-blue-600/20 to-indigo-900/40">
                    <Disc3
                      className={`h-9 w-9 text-sky-300/90 ${state.isPlaying ? 'animate-spin' : ''}`}
                      style={{ animationDuration: '6s' }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[15px] leading-snug font-bold tracking-tight text-white">
                  {title}
                </div>
                <div className="mt-1 truncate text-xs font-medium text-zinc-400">{artist}</div>
              </div>
            </div>

            {/* Synced thin playback progress strip */}
            <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-blue-500 transition-[width] duration-200"
                style={{
                  width: `${
                    state.duration > 0
                      ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100))
                      : 0
                  }%`
                }}
              />
            </div>

            {/* Playback Controls */}
            <div className="mt-3.5 flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={() => window.api.playerSync.sendCommand({ type: 'prev' })}
                title="Назад"
                aria-label="Назад"
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-95"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => window.api.playerSync.sendCommand({ type: 'togglePlay' })}
                title={state.isPlaying ? 'Пауза' : 'Плей'}
                aria-label={state.isPlaying ? 'Пауза' : 'Плей'}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-[0_8px_24px_rgba(255,255,255,0.22)] transition-transform hover:scale-105 active:scale-95"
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
                className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white active:scale-95"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>
            </div>

            {/* Wide sleek volume slider */}
            <div className="mt-5 flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2">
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
                  <Volume2 className="h-4 w-4 text-sky-400" />
                )}
              </button>

              <div className="relative flex h-5 flex-1 items-center">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-white transition-[width] duration-75"
                    style={{ width: `${volumePct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={effectiveVolume}
                  onPointerDown={() => {
                    isDraggingVolumeRef.current = true
                  }}
                  onPointerUp={() => {
                    isDraggingVolumeRef.current = false
                  }}
                  onPointerCancel={() => {
                    isDraggingVolumeRef.current = false
                  }}
                  onChange={(e) => {
                    const nextVol = Number(e.target.value)
                    setState((prev) => ({ ...prev, volume: nextVol, isMuted: nextVol === 0 }))
                    window.api.playerSync.sendCommand({ type: 'setVolume', volume: nextVol })
                  }}
                  aria-label="Громкость"
                  className="sw-range absolute inset-0 h-full w-full"
                />
              </div>

              <span className="w-8 shrink-0 text-right font-mono text-[10px] text-zinc-400">
                {volumePct}%
              </span>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="pill"
            initial={{ opacity: 0, y: 12, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            onMouseEnter={handleMouseEnterSurface}
            onMouseLeave={handleMouseLeaveSurface}
            onPointerDown={(e) => handlePointerDown(e, true)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="pointer-events-auto flex max-w-[310px] min-w-[230px] cursor-pointer items-center gap-3 rounded-full border border-white/[0.14] bg-[rgba(18,20,28,0.82)] py-2 pr-4 pl-2 text-zinc-100 shadow-[0_14px_38px_rgba(0,0,0,0.68)] backdrop-blur-2xl transition-colors hover:border-white/[0.22] hover:bg-[rgba(22,25,36,0.9)]"
          >
            {/* Left square rounded mini-cover */}
            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={title}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-500/30 to-blue-700/30">
                  <Disc3 className="h-4 w-4 text-sky-300" />
                </div>
              )}
            </div>

            {/* Center title + artist */}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] leading-tight font-bold text-white">
                {title}
              </div>
              <div className="mt-0.5 truncate text-[10px] leading-tight text-zinc-400">
                {artist}
              </div>
            </div>

            {/* Right 4-bar animated blue equalizer */}
            <div className="flex h-4 shrink-0 items-end gap-[3px]" aria-hidden="true">
              {EQ_BARS.map((bar, idx) => (
                <motion.span
                  key={idx}
                  className="w-[3px] origin-bottom rounded-full bg-gradient-to-t from-blue-500 to-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.6)]"
                  style={{ height: '100%' }}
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
