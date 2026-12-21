import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Disc3,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from 'lucide-react'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

export function PlayerBar(): React.JSX.Element {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const duration = usePlayerStore((s) => s.duration)
  const volume = usePlayerStore((s) => s.volume)
  const isMuted = usePlayerStore((s) => s.isMuted)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const seek = usePlayerStore((s) => s.seek)
  const nextTrack = usePlayerStore((s) => s.nextTrack)
  const prevTrack = usePlayerStore((s) => s.prevTrack)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const toggleMute = usePlayerStore((s) => s.toggleMute)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat)

  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const isScrubbingRef = useRef(false)
  const scrubValueRef = useRef<number | null>(null)

  const commitScrub = useCallback(
    (fallbackValue?: number) => {
      if (!isScrubbingRef.current && scrubValueRef.current === null) return
      const target = scrubValueRef.current ?? fallbackValue
      isScrubbingRef.current = false
      scrubValueRef.current = null
      setScrubTime(null)
      if (target !== undefined && Number.isFinite(target)) {
        seek(target)
      }
    },
    [seek]
  )

  useEffect(() => {
    isScrubbingRef.current = false
    scrubValueRef.current = null
    setScrubTime(null)
  }, [currentTrack?.id])

  useEffect(() => {
    const onPointerFinish = (): void => commitScrub()
    window.addEventListener('pointerup', onPointerFinish)
    window.addEventListener('pointercancel', onPointerFinish)
    return () => {
      window.removeEventListener('pointerup', onPointerFinish)
      window.removeEventListener('pointercancel', onPointerFinish)
    }
  }, [commitScrub])

  const coverUrl = toMediaUrl(currentTrack?.cover_path)
  const displayTime = scrubTime ?? currentTime
  const progressPct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0
  const volumePct = (isMuted ? 0 : volume) * 100

  return (
    <footer className="relative z-20 flex h-[84px] shrink-0 items-center justify-between gap-4 border-t border-white/[0.08] bg-black/45 px-5 backdrop-blur-2xl">
      {/* Now playing info */}
      <div className="flex w-[260px] min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => void window.api.screensaver.open()}
          title="Открыть Ambient Screensaver (Alt+S)"
          className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/10 transition-transform hover:scale-105"
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={currentTrack?.title ?? ''}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF5500]/25 to-[#1DB954]/20">
              <Disc3
                className={`h-6 w-6 text-zinc-300 ${isPlaying ? 'animate-spin' : ''}`}
                style={{ animationDuration: '6s' }}
              />
            </div>
          )}
          <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
            <Maximize2 className="h-4 w-4 text-white" />
          </div>
        </button>

        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-zinc-100">
            {currentTrack?.title ?? 'Нет активного трека'}
          </div>
          <div className="truncate text-xs text-zinc-400">
            {currentTrack?.artist ?? 'Выберите трек из медиатеки'}
          </div>
        </div>
      </div>

      {/* Controls + seek bar */}
      <div className="flex max-w-xl flex-1 flex-col items-center gap-1.5">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={toggleShuffle}
            title="Перемешать"
            aria-label="Перемешать"
            className={`relative rounded-full p-1 transition-colors ${
              shuffle ? '' : 'text-zinc-400 hover:text-white'
            }`}
            style={
              shuffle
                ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                : undefined
            }
          >
            <Shuffle className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={prevTrack}
            disabled={!currentTrack}
            title="Предыдущий трек"
            aria-label="Предыдущий трек"
            className="text-zinc-300 transition-colors hover:text-white disabled:opacity-35"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            title={isPlaying ? 'Пауза' : 'Воспроизвести'}
            aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-105 active:scale-95 disabled:opacity-40"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => nextTrack(false)}
            disabled={!currentTrack}
            title="Следующий трек"
            aria-label="Следующий трек"
            className="text-zinc-300 transition-colors hover:text-white disabled:opacity-35"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            title={
              repeat === 'off'
                ? 'Повтор выключен'
                : repeat === 'all'
                  ? 'Повтор очереди'
                  : 'Повтор трека'
            }
            aria-label="Режим повтора"
            className={`relative rounded-full p-1 transition-colors ${
              repeat !== 'off' ? '' : 'text-zinc-400 hover:text-white'
            }`}
            style={
              repeat !== 'off'
                ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                : undefined
            }
          >
            {repeat === 'one' ? (
              <Repeat1 className="h-3.5 w-3.5" />
            ) : (
              <Repeat className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <div className="flex w-full items-center gap-2.5">
          <span className="w-9 text-right font-mono text-[10px] text-zinc-500">
            {formatDuration(displayTime)}
          </span>
          <div className="relative flex h-4 flex-1 items-center">
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${progressPct}%`,
                  background:
                    'linear-gradient(90deg, rgba(255, 85, 0, 0.9), rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b)))'
                }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.1}
              value={Math.min(displayTime, duration || 1)}
              onPointerDown={() => {
                isScrubbingRef.current = true
              }}
              onChange={(e) => {
                const val = Number(e.target.value)
                if (isScrubbingRef.current) {
                  scrubValueRef.current = val
                  setScrubTime(val)
                } else {
                  seek(val)
                }
              }}
              onPointerUp={(e) => {
                commitScrub(Number(e.currentTarget.value))
              }}
              onPointerCancel={(e) => {
                commitScrub(Number(e.currentTarget.value))
              }}
              disabled={!currentTrack}
              aria-label="Позиция воспроизведения"
              className="sw-range absolute inset-0 h-full w-full"
            />
          </div>
          <span className="w-9 font-mono text-[10px] text-zinc-500">
            {formatDuration(duration)}
          </span>
        </div>
      </div>

      {/* Volume + Screensaver */}
      <div className="flex w-[220px] items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={toggleMute}
          title={isMuted ? 'Включить звук' : 'Выключить звук'}
          aria-label={isMuted ? 'Включить звук' : 'Выключить звук'}
          className="text-zinc-400 transition-colors hover:text-white"
        >
          {isMuted || volume === 0 ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </button>

        <div className="relative flex h-4 w-24 items-center">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="ambient-transition h-full rounded-full"
              style={{
                width: `${volumePct}%`,
                backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
              }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={isMuted ? 0 : volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="Громкость"
            className="sw-range absolute inset-0 h-full w-full"
          />
        </div>

        <button
          type="button"
          onClick={() => void window.api.screensaver.open()}
          title="Полноэкранный режим Ambient Screensaver (Alt+S)"
          aria-label="Ambient Screensaver"
          className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.05] text-zinc-300 transition-colors hover:bg-white/[0.12] hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </footer>
  )
}
