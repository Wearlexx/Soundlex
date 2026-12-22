import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Moon, X } from 'lucide-react'
import { audioEngine } from '@renderer/audio/audioEngine'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'

type SleepMode =
  | { kind: 'off' }
  | { kind: 'timed'; endsAtMs: number }
  | { kind: 'trackEnd'; trackId: number | null }

const TIMER_PRESETS = [
  { minutes: 15, label: '15 мин' },
  { minutes: 30, label: '30 мин' },
  { minutes: 45, label: '45 мин' },
  { minutes: 60, label: '60 мин' }
]

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function SleepTimerControl(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<SleepMode>({ kind: 'off' })
  const [remainingMs, setRemainingMs] = useState(0)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const currentTrackId = usePlayerStore((s) => s.currentTrack?.id ?? null)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const showToast = useAppStore((s) => s.showToast)

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // Restore full volume if user manually plays after sleep timer finishes or cancels
  useEffect(() => {
    if (mode.kind === 'off' && isPlaying) {
      audioEngine.setMasterFadeFactor(1, 0.08)
    }
  }, [mode.kind, isPlaying])

  // Timed sleep countdown with smooth 10-second fade-out
  useEffect(() => {
    if (mode.kind !== 'timed') return

    const finishTimer = (): void => {
      usePlayerStore.getState().pause()
      audioEngine.setMasterFadeFactor(1, 0.05)
      setMode({ kind: 'off' })
      setRemainingMs(0)
      showToast('Таймер сна завершён — приятных снов 🌙', 'info')
    }

    const tick = (): void => {
      const rem = mode.endsAtMs - Date.now()
      if (rem <= 0) {
        finishTimer()
        return
      }
      setRemainingMs(rem)
      if (rem <= 10000) {
        audioEngine.setMasterFadeFactor(Math.max(0.02, rem / 10000), 0.25)
      }
    }

    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [mode, showToast])

  // End-of-track sleep mode
  useEffect(() => {
    if (mode.kind !== 'trackEnd') return
    if (mode.trackId !== null && currentTrackId !== null && currentTrackId !== mode.trackId) {
      usePlayerStore.getState().pause()
      audioEngine.setMasterFadeFactor(1, 0.05)
      setMode({ kind: 'off' })
      showToast('Таймер сна: трек завершён — приятных снов 🌙', 'info')
      return
    }

    const timer = setInterval(() => {
      const s = usePlayerStore.getState()
      if (!s.isPlaying || s.duration <= 0) return
      const rem = s.duration - s.currentTime
      if (rem <= 0.55) {
        s.pause()
        audioEngine.setMasterFadeFactor(1, 0.05)
        setMode({ kind: 'off' })
        showToast('Таймер сна: трек завершён — приятных снов 🌙', 'info')
      } else if (rem <= 6) {
        audioEngine.setMasterFadeFactor(Math.max(0.05, rem / 6), 0.2)
      }
    }, 250)
    return () => clearInterval(timer)
  }, [mode, currentTrackId, showToast])

  const startTimed = (minutes: number): void => {
    audioEngine.setMasterFadeFactor(1, 0.05)
    const endsAtMs = Date.now() + minutes * 60 * 1000
    setMode({ kind: 'timed', endsAtMs })
    setRemainingMs(minutes * 60 * 1000)
    setOpen(false)
    showToast(`Таймер сна установлен на ${minutes} мин`, 'info')
  }

  const startTrackEnd = (): void => {
    audioEngine.setMasterFadeFactor(1, 0.05)
    setMode({ kind: 'trackEnd', trackId: usePlayerStore.getState().currentTrack?.id ?? null })
    setOpen(false)
    showToast('Воспроизведение остановится в конце трека', 'info')
  }

  const cancelTimer = (): void => {
    audioEngine.setMasterFadeFactor(1, 0.08)
    setMode({ kind: 'off' })
    setRemainingMs(0)
    setOpen(false)
  }

  const isActive = mode.kind !== 'off'

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={isActive ? 'Таймер сна активен' : 'Таймер сна с плавным затуханием'}
        aria-label="Таймер сна"
        aria-expanded={open}
        className={`flex h-7 items-center gap-1 rounded-lg border px-2 transition-all duration-200 ${
          isActive
            ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-200 shadow-[0_0_12px_rgba(99,102,241,0.35)]'
            : open
              ? 'border-white/25 bg-white/[0.14] text-white'
              : 'border-white/[0.08] bg-white/[0.05] text-zinc-300 hover:bg-white/[0.12] hover:text-white'
        }`}
      >
        <Moon className="h-3.5 w-3.5" />
        {mode.kind === 'timed' && (
          <span className="font-mono text-[10px] leading-none tabular-nums">
            {formatCountdown(remainingMs)}
          </span>
        )}
        {mode.kind === 'trackEnd' && (
          <span className="text-[10px] leading-none font-medium">Конец</span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="sleep-timer-popover"
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className="absolute right-0 bottom-full z-50 mb-3 w-[224px] rounded-2xl border border-white/[0.14] bg-[rgba(14,16,26,0.95)] p-3 text-zinc-100 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl"
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Moon className="h-3.5 w-3.5 text-indigo-300" />
                <span>Таймер сна</span>
              </div>
              {isActive && (
                <button
                  type="button"
                  onClick={cancelTimer}
                  title="Отменить таймер"
                  className="rounded-md p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {TIMER_PRESETS.map((p) => (
                <button
                  key={p.minutes}
                  type="button"
                  onClick={() => startTimed(p.minutes)}
                  className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-400/45 hover:bg-indigo-500/20 hover:text-white"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!currentTrackId}
              onClick={startTrackEnd}
              className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-400/45 hover:bg-indigo-500/20 hover:text-white disabled:opacity-40"
            >
              В конце трека
            </button>

            {isActive && (
              <button
                type="button"
                onClick={cancelTimer}
                className="mt-2 w-full rounded-xl border border-red-400/30 bg-red-500/15 px-2.5 py-1.5 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-500/25"
              >
                Отменить таймер
              </button>
            )}

            <div className="mt-2 text-center text-[10px] text-zinc-500">
              Плавное затухание звука за 10 сек
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
