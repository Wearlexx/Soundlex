import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Clock,
  Database,
  Disc3,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  Headphones,
  Keyboard,
  Link2,
  ListMusic,
  ListPlus,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import type { Track } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { formatDuration, formatTotalDuration, toMediaUrl } from '@renderer/utils/format'

function TrackTable({
  items,
  isPlaylistView,
  playlistId
}: {
  items: Track[]
  isPlaylistView: boolean
  playlistId: number | null
}): React.JSX.Element {
  const playlists = useAppStore((s) => s.playlists)
  const deleteTrack = useAppStore((s) => s.deleteTrack)
  const addTrackToPlaylist = useAppStore((s) => s.addTrackToPlaylist)
  const removeTrackFromPlaylist = useAppStore((s) => s.removeTrackFromPlaylist)

  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const playTrack = usePlayerStore((s) => s.playTrack)

  const [openMenuTrackId, setOpenMenuTrackId] = useState<number | null>(null)

  return (
    <div className="glass-card overflow-visible rounded-2xl">
      <div className="grid grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_64px_80px] items-center gap-3 border-b border-white/[0.06] px-4 py-2.5 text-[11px] font-medium tracking-wider text-zinc-500 uppercase">
        <span className="text-center">#</span>
        <span>Название</span>
        <span>Альбом</span>
        <span className="flex justify-end">
          <Clock className="h-3.5 w-3.5" />
        </span>
        <span className="sr-only">Действия</span>
      </div>

      <div className="divide-y divide-white/[0.04]">
        {items.map((track, idx) => {
          const isCurrent = currentTrack?.id === track.id
          const coverUrl = toMediaUrl(track.cover_path)

          return (
            <div
              key={track.id}
              onDoubleClick={() => playTrack(track, items)}
              className="group relative grid grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_64px_80px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.05]"
              style={
                isCurrent
                  ? {
                      backgroundColor:
                        'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.12)'
                    }
                  : undefined
              }
            >
              {/* Index / equalizer / play button */}
              <button
                type="button"
                onClick={() => playTrack(track, items)}
                aria-label={isCurrent && isPlaying ? 'Пауза' : 'Воспроизвести'}
                className="flex h-7 w-7 items-center justify-center justify-self-center rounded-full text-xs text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                {isCurrent && isPlaying ? (
                  <>
                    <div className="flex h-3.5 items-end gap-[2px] group-hover:hidden">
                      <span
                        className="eq-bar w-[3px] h-full rounded-full"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      />
                      <span
                        className="eq-bar eq-bar-2 w-[3px] h-full rounded-full"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      />
                      <span
                        className="eq-bar eq-bar-3 w-[3px] h-full rounded-full"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      />
                    </div>
                    <Pause className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                  </>
                ) : isCurrent ? (
                  <Play
                    className="h-3.5 w-3.5 fill-current"
                    style={{
                      color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                    }}
                  />
                ) : (
                  <>
                    <span className="group-hover:hidden">{idx + 1}</span>
                    <Play className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                  </>
                )}
              </button>

              {/* Cover + title + artist */}
              <div className="flex min-w-0 items-center gap-3">
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-zinc-800 to-zinc-900 ring-1 ring-white/10">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={track.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FF5500]/25 to-[#1DB954]/20">
                      {track.source_url && !track.file_path ? (
                        <Globe className="h-4 w-4 text-zinc-300" />
                      ) : (
                        <Disc3 className="h-5 w-5 text-zinc-400" />
                      )}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <div
                    className={`truncate text-sm font-medium ${isCurrent ? '' : 'text-zinc-100'}`}
                    style={
                      isCurrent
                        ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                        : undefined
                    }
                  >
                    {track.title}
                  </div>
                  <div className="flex items-center gap-1.5 truncate text-xs text-zinc-400">
                    <span className="truncate">{track.artist}</span>
                    {track.source_url && !track.file_path && (
                      <span className="shrink-0 rounded bg-white/[0.07] px-1 py-0.5 text-[9px] text-zinc-400 uppercase">
                        URL
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Album */}
              <div className="truncate text-xs text-zinc-400">{track.album}</div>

              {/* Duration */}
              <div className="text-right font-mono text-xs text-zinc-400">
                {track.duration > 0 ? formatDuration(track.duration) : '—'}
              </div>

              {/* Actions */}
              <div className="relative flex items-center justify-end gap-1">
                {playlists.length > 0 && !isPlaylistView && (
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenuTrackId(openMenuTrackId === track.id ? null : track.id)
                    }
                    title="Добавить в плейлист"
                    className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-white/10 hover:text-white group-hover:opacity-100"
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                  </button>
                )}

                {isPlaylistView && playlistId !== null ? (
                  <button
                    type="button"
                    onClick={() => void removeTrackFromPlaylist(playlistId, track.id)}
                    title="Убрать из плейлиста"
                    className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-red-500/20 hover:text-red-400 group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void deleteTrack(track.id)}
                    title="Удалить трек"
                    className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-red-500/20 hover:text-red-400 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}

                {openMenuTrackId === track.id && (
                  <div
                    className="glass-panel absolute top-8 right-0 z-40 w-48 rounded-xl p-1 shadow-2xl"
                    onMouseLeave={() => setOpenMenuTrackId(null)}
                  >
                    <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                      Добавить в плейлист
                    </div>
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => {
                          void addTrackToPlaylist(pl.id, track.id)
                          setOpenMenuTrackId(null)
                        }}
                        className="flex w-full items-center truncate rounded-lg px-2 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        {pl.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ImportUrlView(): React.JSX.Element {
  const addTrackFromUrl = useAppStore((s) => s.addTrackFromUrl)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    if (!url.trim()) {
      setError('Введите прямую ссылку http:// или https:// на аудиофайл или поток')
      return
    }
    setSubmitting(true)
    try {
      await addTrackFromUrl({ url, title, artist, album })
      setUrl('')
      setTitle('')
      setArtist('')
      setAlbum('')
      setActiveView('tracks')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить ссылку')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6">
        <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
          <Link2 className="h-3 w-3" />
          Онлайн-источник
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Импорт по ссылке</h1>
        <p className="mt-1 text-xs text-zinc-400">
          Добавьте прямую ссылку на аудиофайл или радиопоток (MP3, AAC, OGG, M4A) в локальную базу SQLite.
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="glass-card space-y-4 rounded-2xl p-6">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-zinc-300">
            URL аудиофайла или потока *
          </label>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/audio/track.mp3"
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-white/30"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">Название</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Автоматически из URL"
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-sm text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">Исполнитель</label>
            <input
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Неизвестный исполнитель"
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-sm text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-zinc-300">Альбом</label>
          <input
            type="text"
            value={album}
            onChange={(e) => setAlbum(e.target.value)}
            placeholder="Онлайн-поток"
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-sm text-white placeholder-zinc-500 outline-none focus:border-white/30"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60"
            style={{
              backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
            }}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{submitting ? 'Сохранение...' : 'Добавить в медиатеку'}</span>
          </button>
        </div>
      </form>
    </div>
  )
}

function SettingsView(): React.JSX.Element {
  const appInfo = useAppStore((s) => s.appInfo)
  const ambientGlowEnabled = usePlayerStore((s) => s.ambientGlowEnabled)
  const setAmbientGlowEnabled = usePlayerStore((s) => s.setAmbientGlowEnabled)
  const mediaSessionSupported =
    typeof navigator !== 'undefined' && 'mediaSession' in navigator

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-white">Настройки</h1>
        <p className="mt-1 text-xs text-zinc-400">
          Внешний вид, системная интеграция и информация о хранилище SoundWave.
        </p>
      </div>

      {/* Ambient Glow Toggle */}
      <div className="glass-card flex items-center justify-between rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
            <Sparkles
              className="h-5 w-5"
              style={{ color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
            />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">Динамическая подсветка (Ambient Glow)</div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Подстраивает фоновое свечение интерфейса под доминирующий цвет обложки текущего трека.
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={ambientGlowEnabled}
          onClick={() => setAmbientGlowEnabled(!ambientGlowEnabled)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            ambientGlowEnabled ? '' : 'bg-white/15'
          }`}
          style={
            ambientGlowEnabled
              ? { backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
              : undefined
          }
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              ambientGlowEnabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Windows Media Keys */}
      <div className="glass-card flex items-center justify-between rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
            <Headphones className="h-5 w-5 text-zinc-200" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">Медиа-клавиши Windows</div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Интеграция через <code className="text-zinc-300">navigator.mediaSession</code> (название, исполнитель, обложка, Play/Pause/Prev/Next).
            </div>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
            mediaSessionSupported
              ? 'bg-[#1DB954]/15 text-[#4ae07f]'
              : 'bg-white/10 text-zinc-400'
          }`}
        >
          {mediaSessionSupported ? 'Активно' : 'Недоступно'}
        </span>
      </div>

      {/* SQLite DB Path */}
      <div className="glass-card flex items-start gap-3.5 rounded-2xl p-5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
          <Database className="h-5 w-5 text-zinc-200" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-white">База данных SQLite</div>
          <div className="mt-1 break-all rounded-lg bg-black/35 px-3 py-2 font-mono text-[11px] text-zinc-300">
            {appInfo?.dbPath ?? 'userData/soundwave.db'}
          </div>
          <div className="mt-2 flex items-center gap-3 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <HardDrive className="h-3 w-3" />
              Таблицы: tracks, playlists, playlist_tracks
            </span>
            {appInfo?.version && <span>v{appInfo.version}</span>}
          </div>
        </div>
      </div>

      {/* Hotkeys */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <Keyboard className="h-4 w-4 text-zinc-300" />
          Горячие клавиши
        </div>
        <div className="grid gap-2 text-xs text-zinc-400 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>Пауза / Воспроизведение</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Space
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>Закрыть Ambient Screensaver</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Esc
            </kbd>
          </div>
        </div>
      </div>
    </div>
  )
}

export function MainContent(): React.JSX.Element {
  const activeView = useAppStore((s) => s.activeView)
  const tracks = useAppStore((s) => s.tracks)
  const playlists = useAppStore((s) => s.playlists)
  const playlistTracks = useAppStore((s) => s.playlistTracks)
  const selectedPlaylistId = useAppStore((s) => s.selectedPlaylistId)
  const searchQuery = useAppStore((s) => s.searchQuery)
  const importFiles = useAppStore((s) => s.importFiles)
  const importFolder = useAppStore((s) => s.importFolder)
  const setActiveView = useAppStore((s) => s.setActiveView)

  const playQueue = usePlayerStore((s) => s.playQueue)
  const setScreensaverOpen = usePlayerStore((s) => s.setScreensaverOpen)

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? null
  const totalSeconds = tracks.reduce((sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0), 0)

  const renderEmptyState = (isPlaylist: boolean): React.JSX.Element => (
    <div className="glass-card flex flex-col items-center justify-center rounded-2xl border-dashed px-6 py-14 text-center">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF5500]/20 to-[#1DB954]/20 ring-1 ring-white/10">
        {isPlaylist ? (
          <ListMusic className="h-8 w-8 text-zinc-300" />
        ) : (
          <Upload className="h-8 w-8 text-zinc-300" />
        )}
      </div>
      <h2 className="text-base font-semibold text-zinc-100">
        {isPlaylist
          ? 'В этом плейлисте пока пусто'
          : searchQuery.trim()
            ? 'Ничего не найдено'
            : 'Перетащите музыку прямо сюда'}
      </h2>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
        {isPlaylist
          ? 'Откройте раздел «Все треки» и добавьте композиции в этот плейлист.'
          : searchQuery.trim()
            ? 'Попробуйте изменить поисковый запрос.'
            : 'Поддерживается Drag & Drop файлов MP3, FLAC, WAV, M4A, OGG и целых папок. Теги и обложки извлекаются автоматически.'}
      </p>
      {!isPlaylist && !searchQuery.trim() && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => void importFiles()}
            className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
            style={{
              backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
            }}
          >
            <FolderPlus className="h-4 w-4" />
            <span>Выбрать файлы</span>
          </button>
          <button
            type="button"
            onClick={() => void importFolder()}
            className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.1]"
          >
            <FolderOpen className="h-4 w-4" />
            <span>Выбрать папку</span>
          </button>
        </div>
      )}
    </div>
  )

  return (
    <main className="relative flex-1 overflow-y-auto px-6 py-5">
      <AnimatePresence mode="wait">
        <motion.div
          key={`${activeView}-${selectedPlaylistId ?? 'none'}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="relative z-10 flex flex-col"
        >
          {activeView === 'import-url' && <ImportUrlView />}

          {activeView === 'settings' && <SettingsView />}

          {activeView === 'home' && (
            <div className="space-y-6">
              {/* Hero Card */}
              <section
                className="glass-card ambient-transition relative overflow-hidden rounded-3xl p-6"
                style={{
                  background:
                    'linear-gradient(125deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.22), rgba(18, 18, 26, 0.65) 55%, rgba(255, 85, 0, 0.12))'
                }}
              >
                <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/25 px-3 py-1 text-[10px] font-medium tracking-wider text-zinc-300 uppercase">
                      <span
                        className="ambient-transition h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      />
                      SoundWave Studio
                    </div>
                    <h1 className="text-3xl font-bold tracking-tight text-white">
                      Твоя музыка, твоя атмосфера
                    </h1>
                    <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-300/80">
                      Перетащи аудиофайлы или папки в окно для мгновенного импорта, либо открой режим Ambient Screensaver для визуализации звука.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {tracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => playQueue(tracks, 0)}
                        className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Слушать</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setScreensaverOpen(true)}
                      className="flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 py-2.5 text-xs font-medium text-zinc-100 backdrop-blur transition-colors hover:bg-white/10"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Ambient</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Quick Stats */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="glass-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-zinc-400">Треков в базе</div>
                  <div className="mt-1 text-2xl font-bold text-white">{tracks.length}</div>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-zinc-400">Плейлистов</div>
                  <div className="mt-1 text-2xl font-bold text-white">{playlists.length}</div>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <div className="text-[11px] font-medium text-zinc-400">Общая длительность</div>
                  <div className="mt-1 text-2xl font-bold text-white">
                    {formatTotalDuration(totalSeconds)}
                  </div>
                </div>
              </div>

              {/* Recent Tracks */}
              <section>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-white">Недавно добавленные</h2>
                  {tracks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveView('tracks')}
                      className="text-xs font-medium text-zinc-400 transition-colors hover:text-white"
                    >
                      Все треки →
                    </button>
                  )}
                </div>
                {tracks.length === 0 ? (
                  renderEmptyState(false)
                ) : (
                  <TrackTable items={tracks.slice(0, 8)} isPlaylistView={false} playlistId={null} />
                )}
              </section>
            </div>
          )}

          {activeView === 'tracks' && (
            <div>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">Все треки</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {searchQuery.trim()
                      ? `Результаты поиска: «${searchQuery.trim()}» (${tracks.length})`
                      : `${tracks.length} трек(ов) в медиатеке`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void importFiles()}
                    className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>Файлы</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void importFolder()}
                    className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>Папка</span>
                  </button>
                </div>
              </div>
              {tracks.length === 0 ? (
                renderEmptyState(false)
              ) : (
                <TrackTable items={tracks} isPlaylistView={false} playlistId={null} />
              )}
            </div>
          )}

          {activeView === 'playlist' && (
            <div>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
                    Плейлист
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">
                    {selectedPlaylist?.name ?? 'Плейлист'}
                  </h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {playlistTracks.length} трек(ов)
                  </p>
                </div>
                {playlistTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => playQueue(playlistTracks, 0)}
                    className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                    style={{
                      backgroundColor:
                        'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                    }}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>Слушать всё</span>
                  </button>
                )}
              </div>
              {playlistTracks.length === 0 ? (
                renderEmptyState(true)
              ) : (
                <TrackTable
                  items={playlistTracks}
                  isPlaylistView={true}
                  playlistId={selectedPlaylistId}
                />
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </main>
  )
}
