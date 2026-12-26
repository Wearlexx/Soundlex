import {
  Disc3,
  Film,
  Heart,
  ListMusic,
  Maximize2,
  Mic2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX
} from 'lucide-react'
import { audioEngine } from '@renderer/audio/audioEngine'
import { AudioEffectsControl } from '@renderer/components/AudioEffectsControl'
import { SleepTimerControl } from '@renderer/components/SleepTimerControl'
import { WaveformSeekBar } from '@renderer/components/WaveformSeekBar'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { formatDuration, toMediaUrl } from '@renderer/utils/format'

interface PlayerBarProps {
  queueOpen?: boolean
  onToggleQueue?: () => void
}

export function PlayerBar({ queueOpen = false, onToggleQueue }: PlayerBarProps): React.JSX.Element {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const currentTime = usePlayerStore((s) => s.currentTime)
  const duration = usePlayerStore((s) => s.duration)
  const volume = usePlayerStore((s) => s.volume)
  const isMuted = usePlayerStore((s) => s.isMuted)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const loopA = usePlayerStore((s) => s.loopA)
  const loopB = usePlayerStore((s) => s.loopB)
  const audioEffect = usePlayerStore((s) => s.audioEffect)
  const isCurrentTrackPreview = usePlayerStore((s) => s.isCurrentTrackPreview)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const ambientColor = usePlayerStore((s) => s.ambientColor)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const seek = usePlayerStore((s) => s.seek)
  const nextTrack = usePlayerStore((s) => s.nextTrack)
  const prevTrack = usePlayerStore((s) => s.prevTrack)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const toggleMute = usePlayerStore((s) => s.toggleMute)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat)
  const toggleLoopPoint = usePlayerStore((s) => s.toggleLoopPoint)
  const toggleTrackFavorite = useAppStore((s) => s.toggleTrackFavorite)
  const openShareModal = useRoomStore((s) => s.openShareModal)

  const coverUrl = toMediaUrl(currentTrack?.cover_path)
  const isFav = Boolean(currentTrack?.is_favorite)
  const volumePct = (isMuted ? 0 : volume) * 100
  const loopActive = loopA !== null && loopB !== null
  const loopPending = loopA !== null && loopB === null
  const loopTitle = loopActive
    ? `Повтор фрагмента ${formatDuration(loopA)} — ${formatDuration(loopB)} (нажмите, чтобы сбросить)`
    : loopPending
      ? `Точка A: ${formatDuration(loopA)} — нажмите ещё раз для точки B`
      : 'Зациклить фрагмент (A-B Looper)'

  return (
    <div className="relative z-20 shrink-0 px-3 pb-2.5 pt-1">
      <footer
        className="ambient-transition relative flex h-[86px] items-center justify-between gap-2 overflow-visible rounded-2xl border px-3 backdrop-blur-2xl lg:gap-4 lg:px-4"
        style={{
          borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.22)',
          background:
            'linear-gradient(110deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.12) 0%, rgba(11, 12, 19, 0.8) 38%, rgba(11, 12, 19, 0.84) 70%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.08) 100%)',
          boxShadow:
            '0 -8px 34px -18px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.42), 0 14px 38px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
        }}
      >
        {/* Subtle luminous top hairline following dominant cover/theme color */}
        <div
          aria-hidden="true"
          className="ambient-transition pointer-events-none absolute top-0 right-10 left-10 h-px rounded-full"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.65), transparent)'
          }}
        />

        {/* LEFT: Now playing info with ambient cover halo */}
        <div className="flex w-[150px] min-w-0 shrink-0 items-center gap-2.5 lg:w-[210px] lg:gap-3 xl:w-[258px]">
          <button
            type="button"
            onClick={() => void window.api.screensaver.open()}
            title="Открыть Ambient Screensaver (Alt+S)"
            className="ambient-transition group relative h-[52px] w-[52px] shrink-0 overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/15 transition-transform hover:scale-105"
            style={
              isPlaying
                ? {
                    boxShadow:
                      '0 0 22px -4px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.65)'
                  }
                : undefined
            }
          >
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={currentTrack?.title ?? ''}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/25 to-emerald-500/20">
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

          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold text-white">
              {currentTrack?.title ?? 'Нет активного трека'}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-zinc-400">
              <span className="truncate">{currentTrack?.artist ?? 'Выберите трек из медиатеки'}</span>
              {isCurrentTrackPreview && (
                <button
                  type="button"
                  onClick={() => setActiveView('settings')}
                  title="Играет 30с превью. Нажмите, чтобы открыть Настройки (Яндекс Токен или прокси) для полных треков"
                  className="shrink-0 rounded-full border border-amber-400/40 bg-amber-500/15 px-1.5 py-[1px] text-[9.5px] font-bold text-amber-300 transition-colors hover:bg-amber-500/30"
                >
                  Превью 30с
                </button>
              )}
            </div>
          </div>

          {currentTrack && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => void toggleTrackFavorite(currentTrack.id)}
                title={isFav ? 'Убрать из избранного' : 'В избранное'}
                aria-label={isFav ? 'Убрать из избранного' : 'В избранное'}
                className={`shrink-0 rounded-xl p-1.5 transition-all active:scale-90 ${
                  isFav
                    ? 'text-rose-400 hover:bg-rose-500/15'
                    : 'text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
              </button>
              {currentTrack.id > 0 && currentTrack.file_path && (
                <button
                  type="button"
                  onClick={() => void openShareModal(currentTrack)}
                  title="Поделиться треком"
                  aria-label="Поделиться треком"
                  className="shrink-0 rounded-xl p-1.5 text-zinc-500 transition-all hover:bg-white/[0.08] hover:text-violet-200 active:scale-90"
                >
                  <Share2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* CENTER: Transport controls + A-B Looper + SoundCloud Waveform */}
        <div className="flex min-w-0 max-w-[560px] flex-1 flex-col items-center gap-1.5 sm:min-w-[180px] lg:min-w-[240px]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleShuffle}
              title="Перемешать"
              aria-label="Перемешать"
              className={`rounded-lg p-1.5 transition-colors ${
                shuffle ? '' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
              style={
                shuffle
                  ? {
                      color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))',
                      backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.14)'
                    }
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
              className="rounded-lg p-1 text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-35"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={!currentTrack}
              title={isPlaying ? 'Пауза' : 'Воспроизвести'}
              aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
              className="ambient-transition flex h-10 w-10 items-center justify-center rounded-full bg-white text-black transition-transform hover:scale-105 active:scale-95 disabled:opacity-40"
              style={{
                boxShadow: isPlaying
                  ? '0 0 22px -2px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.7), 0 4px 14px rgba(0,0,0,0.4)'
                  : '0 4px 14px rgba(0,0,0,0.4)'
              }}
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
              className="rounded-lg p-1 text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-35"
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
              className={`rounded-lg p-1.5 transition-colors ${
                repeat !== 'off' ? '' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
              style={
                repeat !== 'off'
                  ? {
                      color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))',
                      backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.14)'
                    }
                  : undefined
              }
            >
              {repeat === 'one' ? (
                <Repeat1 className="h-3.5 w-3.5" />
              ) : (
                <Repeat className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              disabled={!currentTrack}
              onClick={toggleLoopPoint}
              title={loopTitle}
              aria-label="A-B Looper"
              className={`rounded-lg border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-all disabled:opacity-35 ${
                loopActive || loopPending
                  ? 'text-white'
                  : 'border-transparent text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
              }`}
              style={
                loopActive || loopPending
                  ? {
                      borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.55)',
                      backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.22)',
                      color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                    }
                  : undefined
              }
            >
              {loopActive ? 'A↔B' : loopPending ? 'A→' : 'A-B'}
            </button>
          </div>

          <WaveformSeekBar
            trackKey={currentTrack?.id ?? null}
            waveformJson={currentTrack?.waveform_json}
            currentTime={currentTime}
            duration={duration}
            playbackRate={audioEffect.speed}
            disabled={!currentTrack}
            isPlaying={isPlaying}
            ambientColor={ambientColor}
            onSeek={seek}
            getLiveTime={() => audioEngine.getEffectiveCurrentTime()}
            ariaLabel="Позиция воспроизведения"
          />
        </div>

        {/* RIGHT: Effects + Sleep + Volume Pill + Unified Stage & Queue Pill */}
        <div className="flex shrink-0 items-center justify-end gap-1.5 lg:gap-2">
          <AudioEffectsControl />
          <div className="hidden items-center gap-2 xl:flex">
            <SleepTimerControl />
            <div className="h-5 w-px bg-white/[0.08]" />
          </div>

          {/* Volume Pill */}
          <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.04] px-2.5 py-1.5">
            <button
              type="button"
              onClick={toggleMute}
              title={isMuted ? 'Включить звук' : 'Выключить звук'}
              aria-label={isMuted ? 'Включить звук' : 'Выключить звук'}
              className="text-zinc-400 transition-colors hover:text-white"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <div className="relative flex h-4 w-14 items-center lg:w-20 xl:w-24">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="ambient-transition h-full rounded-full"
                  style={{
                    width: `${volumePct}%`,
                    background:
                      'linear-gradient(90deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.9), rgba(255,255,255,0.92))'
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
          </div>

          {/* Unified Queue + Clip + Karaoke + Fullscreen pill */}
          <div className="flex items-center gap-0.5 rounded-xl border border-white/[0.08] bg-white/[0.04] p-0.5">
            {onToggleQueue && (
              <button
                type="button"
                onClick={onToggleQueue}
                title="Очередь воспроизведения"
                aria-label="Очередь"
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                  queueOpen
                    ? 'bg-white/[0.16] text-white'
                    : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <ListMusic className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void window.api.screensaver.openWithVideo()}
              disabled={!currentTrack}
              title="Клип на YouTube в полном экране"
              aria-label="Клип на YouTube"
              className="hidden h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-sky-500/20 hover:text-sky-200 disabled:opacity-40 lg:flex"
            >
              <Film className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void window.api.screensaver.openWithKaraoke()}
              disabled={!currentTrack}
              title="Текст песни — синхронно в такт"
              aria-label="Текст песни"
              className="hidden h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-violet-500/20 hover:text-violet-200 disabled:opacity-40 lg:flex"
            >
              <Mic2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void window.api.screensaver.open()}
              title="Полноэкранный режим Ambient Screensaver (Alt+S)"
              aria-label="Ambient Screensaver"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
