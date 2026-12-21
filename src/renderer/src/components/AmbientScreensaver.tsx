import { useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Disc3,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import { audioEngine } from '@renderer/audio/audioEngine'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { rgbToCss } from '@renderer/utils/colorExtractor'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

const BAR_COUNT = 36

export function AmbientScreensaver(): React.JSX.Element {
  const isOpen = usePlayerStore((s) => s.isScreensaverOpen)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const duration = usePlayerStore((s) => s.duration)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const ambientColor = usePlayerStore((s) => s.ambientColor)
  const setScreensaverOpen = usePlayerStore((s) => s.setScreensaverOpen)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const nextTrack = usePlayerStore((s) => s.nextTrack)
  const prevTrack = usePlayerStore((s) => s.prevTrack)
  const seek = usePlayerStore((s) => s.seek)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat)

  const barsRef = useRef<(HTMLDivElement | null)[]>([])
  const coverUrl = toMediaUrl(currentTrack?.cover_path)
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0

  useEffect(() => {
    if (!isOpen) return

    let rafId = 0
    const freqData = new Uint8Array(new ArrayBuffer(128))
    const startTime = performance.now()

    const renderFrame = (now: number): void => {
      const hasLiveData = isPlaying && audioEngine.getFrequencyData(freqData)
      const elapsed = (now - startTime) * 0.001

      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barsRef.current[i]
        if (!el) continue

        let level = 0.08
        if (hasLiveData) {
          const bin = Math.min(freqData.length - 1, Math.floor((i / BAR_COUNT) * 64))
          level = Math.max(0.08, freqData[bin] / 255)
        } else {
          // Gentle breathing animation when idle/paused
          const wave = Math.sin(elapsed * 1.4 + i * 0.35) * 0.5 + 0.5
          level = 0.08 + wave * (isPlaying ? 0.35 : 0.14)
        }

        el.style.transform = `scaleY(${level.toFixed(3)})`
        el.style.opacity = (0.35 + level * 0.65).toFixed(2)
      }

      rafId = requestAnimationFrame(renderFrame)
    }

    rafId = requestAnimationFrame(renderFrame)
    return () => cancelAnimationFrame(rafId)
  }, [isOpen, isPlaying])

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.32 }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#07070c]/95 backdrop-blur-3xl"
        >
          {/* Blurred cover background */}
          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-20 blur-3xl"
            />
          )}

          {/* Orbiting ambient orbs */}
          <motion.div
            animate={{
              x: [-60, 80, -40, -60],
              y: [-40, 30, 70, -40],
              scale: [1, 1.15, 0.95, 1]
            }}
            transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute h-[520px] w-[520px] rounded-full blur-[120px]"
            style={{ background: rgbToCss(ambientColor, 0.32) }}
          />
          <motion.div
            animate={{
              x: [80, -70, 50, 80],
              y: [60, -50, -20, 60],
              scale: [1.1, 0.9, 1.05, 1.1]
            }}
            transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute h-[420px] w-[420px] rounded-full bg-[#FF5500]/18 blur-[120px]"
          />

          {/* Close button */}
          <button
            type="button"
            onClick={() => setScreensaverOpen(false)}
            title="Закрыть (Esc)"
            aria-label="Закрыть Ambient Screensaver"
            className="app-no-drag absolute top-6 right-6 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/35 text-zinc-200 backdrop-blur transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Main center showcase */}
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex w-full max-w-2xl flex-col items-center px-8 text-center"
          >
            {/* Large glowing cover */}
            <motion.div
              animate={isPlaying ? { scale: [1, 1.03, 1] } : { scale: 1 }}
              transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
              className="mb-8 h-64 w-64 overflow-hidden rounded-3xl bg-zinc-900 ring-1 ring-white/15 sm:h-72 sm:w-72"
              style={{
                boxShadow: `0 30px 90px -15px ${rgbToCss(ambientColor, 0.55)}`
              }}
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={currentTrack?.title ?? ''}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF5500]/30 to-[#1DB954]/25">
                  <Disc3
                    className={`h-24 w-24 text-zinc-200/80 ${isPlaying ? 'animate-spin' : ''}`}
                    style={{ animationDuration: '8s' }}
                  />
                </div>
              )}
            </motion.div>

            {/* Title / artist */}
            <h2 className="max-w-full truncate text-3xl font-bold tracking-tight text-white">
              {currentTrack?.title ?? 'Ambient Mode'}
            </h2>
            <p className="mt-1.5 text-sm text-zinc-300/85">
              {currentTrack ? `${currentTrack.artist} • ${currentTrack.album}` : 'Включите трек для визуализации'}
            </p>

            {/* Audio spectrum visualizer */}
            <div className="mt-7 flex h-14 w-full max-w-lg items-end justify-center gap-1.5">
              {Array.from({ length: BAR_COUNT }).map((_, i) => (
                <div
                  key={i}
                  ref={(el) => {
                    barsRef.current[i] = el
                  }}
                  className="h-full w-1.5 origin-bottom rounded-full will-change-transform"
                  style={{
                    background: `linear-gradient(to top, rgba(255, 85, 0, 0.75), ${rgbToCss(ambientColor, 0.95)})`,
                    transform: 'scaleY(0.1)'
                  }}
                />
              ))}
            </div>

            {/* Seek bar */}
            <div className="mt-7 flex w-full max-w-md items-center gap-3">
              <span className="w-10 text-right font-mono text-xs text-zinc-400">
                {formatDuration(currentTime)}
              </span>
              <div className="relative flex h-4 flex-1 items-center">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${progressPct}%`,
                      background: `linear-gradient(90deg, rgba(255,85,0,0.9), ${rgbToCss(ambientColor, 1)})`
                    }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(currentTime, duration || 1)}
                  onChange={(e) => seek(Number(e.target.value))}
                  disabled={!currentTrack}
                  aria-label="Позиция воспроизведения"
                  className="sw-range absolute inset-0 h-full w-full"
                />
              </div>
              <span className="w-10 font-mono text-xs text-zinc-400">
                {formatDuration(duration)}
              </span>
            </div>

            {/* Controls */}
            <div className="mt-6 flex items-center gap-5 rounded-full border border-white/10 bg-black/35 px-6 py-3 backdrop-blur-xl">
              <button
                type="button"
                onClick={toggleShuffle}
                aria-label="Перемешать"
                className={shuffle ? '' : 'text-zinc-400 hover:text-white'}
                style={shuffle ? { color: rgbToCss(ambientColor, 1) } : undefined}
              >
                <Shuffle className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={prevTrack}
                disabled={!currentTrack}
                aria-label="Предыдущий трек"
                className="text-zinc-200 hover:text-white disabled:opacity-35"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                disabled={!currentTrack}
                aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-xl transition-transform hover:scale-105 active:scale-95 disabled:opacity-40"
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => nextTrack(false)}
                disabled={!currentTrack}
                aria-label="Следующий трек"
                className="text-zinc-200 hover:text-white disabled:opacity-35"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>
              <button
                type="button"
                onClick={cycleRepeat}
                aria-label="Режим повтора"
                className={repeat !== 'off' ? '' : 'text-zinc-400 hover:text-white'}
                style={repeat !== 'off' ? { color: rgbToCss(ambientColor, 1) } : undefined}
              >
                {repeat === 'one' ? (
                  <Repeat1 className="h-4 w-4" />
                ) : (
                  <Repeat className="h-4 w-4" />
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
