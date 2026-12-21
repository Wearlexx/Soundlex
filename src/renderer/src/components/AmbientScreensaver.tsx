import { useCallback, useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Disc3,
  Minus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import type { PlayerSyncState } from '@shared/types'
import { rgbToCss } from '@renderer/utils/colorExtractor'
import {
  formatClockTime,
  formatDuration,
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
  sourceLabel: 'SoundWave'
}

const EQ_BARS = [
  { keyframes: [0.28, 0.96, 0.42, 0.8, 0.28], duration: 0.82 },
  { keyframes: [0.58, 0.3, 1.0, 0.45, 0.58], duration: 0.7 },
  { keyframes: [0.35, 0.86, 0.3, 0.94, 0.35], duration: 0.92 },
  { keyframes: [0.7, 0.38, 0.84, 0.26, 0.7], duration: 0.66 }
]

export function AmbientScreensaver(): React.JSX.Element {
  const [state, setState] = useState<PlayerSyncState>(INITIAL_STATE)
  const [now, setNow] = useState<Date>(() => new Date())
  const [visible, setVisible] = useState(true)
  const [seekDraft, setSeekDraft] = useState<number | null>(null)
  const isScrubbingRef = useRef(false)
  const seekDraftRef = useRef<number | null>(null)
  const queueScrollRef = useRef<HTMLDivElement | null>(null)

  const commitSeek = useCallback((fallbackValue?: number): void => {
    if (!isScrubbingRef.current && seekDraftRef.current === null) return
    const target = seekDraftRef.current ?? fallbackValue
    isScrubbingRef.current = false
    seekDraftRef.current = null
    setSeekDraft(null)
    if (target !== undefined && Number.isFinite(target)) {
      window.api.playerSync.sendCommand({ type: 'seek', time: target })
    }
  }, [])

  useEffect(() => {
    isScrubbingRef.current = false
    seekDraftRef.current = null
    setSeekDraft(null)
  }, [state.track?.id])

  useEffect(() => {
    const onPointerFinish = (): void => commitSeek()
    window.addEventListener('pointerup', onPointerFinish)
    window.addEventListener('pointercancel', onPointerFinish)
    return () => {
      window.removeEventListener('pointerup', onPointerFinish)
      window.removeEventListener('pointercancel', onPointerFinish)
    }
  }, [commitSeek])

  const queueTracks = state.queue.length > 0 ? state.queue : state.track ? [state.track] : []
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

  const handleMinimize = useCallback((): void => {
    void window.api.screensaver.minimize()
  }, [])

  useEffect(() => {
    let active = true
    void window.api.playerSync.getState().then((initial) => {
      if (active && initial) setState(initial)
    })

    const unsubState = window.api.playerSync.onStateUpdate((next) => {
      setState(next)
    })

    return () => {
      active = false
      unsubState()
    }
  }, [])

  // Live clock tick
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date())
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Keyboard shortcuts (Esc to exit, Space play/pause, Left/Right skip)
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
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleClose])

  const coverUrl = toMediaUrl(state.track?.cover_path)
  const ambient = state.ambientColor ?? { r: 29, g: 185, b: 84 }
  const displayTime = seekDraft ?? state.currentTime
  const progressPct =
    state.duration > 0 ? Math.min(100, (displayTime / state.duration) * 100) : 0

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: visible ? 1 : 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      className="relative h-screen w-screen overflow-hidden bg-[#05060a] text-white select-none"
    >
      {/* Fullscreen heavily blurred & darkened cover background */}
      <AnimatePresence mode="sync">
        {coverUrl ? (
          <motion.img
            key={coverUrl}
            src={coverUrl}
            alt=""
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
            draggable={false}
            className="pointer-events-none fixed inset-0 h-full w-full scale-125 object-cover"
            style={{
              filter: 'blur(60px) brightness(0.42) saturate(1.35)'
            }}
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

      {/* Dark scrim for crisp typography */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/45 via-black/25 to-black/60"
      />

      {/* Dynamic neon edge glow / vignette tinted by current track's cover color */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 transition-[box-shadow,background] duration-1000"
        style={{
          boxShadow: `inset 0 0 150px 28px ${rgbToCss(ambient, 0.42)}, inset 0 0 280px 48px ${rgbToCss(ambient, 0.16)}`,
          background: [
            `radial-gradient(circle at 0% 0%, ${rgbToCss(ambient, 0.24)}, transparent 42%)`,
            `radial-gradient(circle at 100% 0%, ${rgbToCss(ambient, 0.18)}, transparent 40%)`,
            `radial-gradient(circle at 50% 100%, ${rgbToCss(ambient, 0.22)}, transparent 46%)`
          ].join(', ')
        }}
      />

      {/* TOP CENTER: Date + large stylish gradient clock */}
      <header className="pointer-events-none fixed top-9 right-0 left-0 z-10 flex flex-col items-center text-center">
        <div className="text-sm font-medium tracking-wide text-white/85 drop-shadow">
          {formatRussianDate(now)}
        </div>
        <div
          className="mt-0.5 bg-gradient-to-b from-white via-white/95 to-sky-200/75 bg-clip-text font-semibold tracking-tight text-transparent tabular-nums"
          style={{
            fontSize: 'clamp(4.2rem, 8.2vw, 6.8rem)',
            lineHeight: 1.02,
            filter: `drop-shadow(0 8px 34px ${rgbToCss(ambient, 0.35)})`
          }}
        >
          {formatClockTime(now)}
        </div>
      </header>

      {/* LEFT PANEL: "Сейчас играет" queue */}
      <aside className="fixed top-1/2 left-8 z-20 flex max-h-[60vh] w-[320px] -translate-y-1/2 flex-col">
        <div className="mb-3 flex items-center justify-between px-2">
          <h2 className="text-xs font-semibold tracking-[0.14em] text-white/75 uppercase">
            Сейчас играет
          </h2>
          {queueTracks.length > 0 && (
            <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-white/60">
              {queueTracks.length}
            </span>
          )}
        </div>

        <div ref={queueScrollRef} className="min-h-0 flex-1 overflow-y-auto pr-1.5">
          {queueTracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 bg-black/25 px-4 py-6 text-center text-xs text-white/55 backdrop-blur-xl">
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
                      className={`group flex h-full w-full items-center gap-3 rounded-2xl px-3 text-left transition-all duration-200 ${
                        isCurrent
                          ? 'border border-sky-400/75 bg-white/[0.12] shadow-[0_0_26px_rgba(56,189,248,0.22)] backdrop-blur-xl'
                          : 'border border-white/[0.06] bg-black/20 backdrop-blur-md hover:border-white/[0.16] hover:bg-white/[0.08]'
                      }`}
                    >
                      {/* Mini cover */}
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

                      {/* Title + artist */}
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

                      {/* Animated 4-bar blue equalizer for active track */}
                      {isCurrent && (
                        <div className="flex h-4 shrink-0 items-end gap-[2.5px] pr-1" aria-hidden="true">
                          {EQ_BARS.map((bar, idx) => (
                            <motion.span
                              key={idx}
                              className="w-[3px] origin-bottom rounded-full bg-gradient-to-t from-blue-500 to-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.65)]"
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
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </aside>

      {/* BOTTOM CENTER: Floating glass dock bar with synced progress */}
      <footer className="fixed right-0 bottom-8 left-0 z-30 flex flex-col items-center gap-2.5 px-6">
        {state.track && (
          <div className="flex w-full max-w-md items-center gap-2.5 rounded-full border border-white/[0.1] bg-[rgba(14,16,24,0.58)] px-3.5 py-1.5 backdrop-blur-xl">
            <span className="w-9 text-right font-mono text-[10px] text-white/60">
              {formatDuration(displayTime)}
            </span>
            <div className="relative flex h-3.5 flex-1 items-center">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${progressPct}%`,
                    background: `linear-gradient(90deg, ${rgbToCss(ambient, 0.9)}, #38bdf8)`
                  }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={state.duration || 1}
                step={0.1}
                value={Math.min(displayTime, state.duration || 1)}
                onPointerDown={() => {
                  isScrubbingRef.current = true
                }}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (isScrubbingRef.current) {
                    seekDraftRef.current = val
                    setSeekDraft(val)
                  } else {
                    window.api.playerSync.sendCommand({ type: 'seek', time: val })
                  }
                }}
                onPointerUp={(e) => {
                  commitSeek(Number(e.currentTarget.value))
                }}
                onPointerCancel={(e) => {
                  commitSeek(Number(e.currentTarget.value))
                }}
                aria-label="Перемотка трека"
                className="sw-range absolute inset-0 h-full w-full"
              />
            </div>
            <span className="w-9 font-mono text-[10px] text-white/60">
              {formatDuration(state.duration)}
            </span>
          </div>
        )}
        <div className="flex max-w-4xl items-center gap-5 rounded-full border border-white/[0.15] bg-[rgba(14,16,24,0.72)] py-2.5 pr-3 pl-3 shadow-[0_20px_60px_rgba(0,0,0,0.75)] backdrop-blur-2xl">
          {/* Mini cover + current track */}
          <div className="flex min-w-[180px] max-w-[240px] items-center gap-3 pr-1">
            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-white/15 bg-zinc-900 shadow-md">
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
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-white">
                {state.track?.title ?? 'SoundWave'}
              </div>
              <div className="truncate text-[11px] text-white/60">
                {state.track?.artist ?? 'Нет активного трека'}
              </div>
            </div>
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

          {/* Minimize & Close buttons */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleMinimize}
              title="Свернуть"
              aria-label="Свернуть"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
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
