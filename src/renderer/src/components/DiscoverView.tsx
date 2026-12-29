import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Compass,
  Disc3,
  Download,
  Flame,
  ListMusic,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  ThumbsDown,
  X
} from 'lucide-react'
import type { DiscoverPlaylist, DiscoverSource, DiscoverTrack } from '@shared/types'
import { DISCOVER_MOODS, useDiscoverStore } from '@renderer/store/useDiscoverStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { formatDuration } from '@renderer/utils/format'

const SOURCES: Array<{ id: DiscoverSource; label: string; fast?: boolean; vpnHint?: boolean }> = [
  { id: 'yandex', label: 'Яндекс Музыка', fast: true },
  { id: 'deezer', label: 'Deezer', fast: true },
  { id: 'itunes', label: 'iTunes', fast: true },
  { id: 'soundcloud', label: 'SoundCloud', vpnHint: true },
  { id: 'youtube', label: 'YouTube', vpnHint: true }
]

function formatTotalDuration(seconds: number): string {
  const mins = Math.max(0, Math.round(seconds / 60))
  if (mins >= 60) {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return m > 0 ? `${h} ч ${m} мин` : `${h} ч`
  }
  return mins > 0 ? `${mins} мин` : ''
}

function PlaylistMosaicCover({
  covers,
  sizeClass = 'aspect-square w-full',
  roundedClass = 'rounded-2xl',
  showPlayButton = false,
  onPlay
}: {
  covers: string[]
  sizeClass?: string
  roundedClass?: string
  showPlayButton?: boolean
  onPlay?: () => void
}): React.JSX.Element {
  const valid = covers.filter((c) => typeof c === 'string' && c.length > 0).slice(0, 4)

  return (
    <div className={`relative overflow-hidden bg-zinc-900 ${sizeClass} ${roundedClass}`}>
      {valid.length >= 4 ? (
        <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-[1px] bg-black/50">
          {valid.map((src, i) => (
            <img key={`${src}-${i}`} src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
          ))}
        </div>
      ) : valid.length > 0 ? (
        <img src={valid[0]} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/40 via-fuchsia-500/20 to-emerald-500/25">
          <ListMusic className="h-10 w-10 text-zinc-200/80" />
        </div>
      )}

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25 opacity-80" />

      {showPlayButton && onPlay && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onPlay()
          }}
          title="Слушать весь микс"
          className="absolute right-2.5 bottom-2.5 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-xl transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 hover:scale-105"
        >
          <Play className="ml-0.5 h-4 w-4 fill-current" />
        </button>
      )}
    </div>
  )
}

function DiscoverPlaylistCard({
  playlist,
  onOpen,
  onPlay,
  onRefresh,
  isRefreshing
}: {
  playlist: DiscoverPlaylist
  onOpen: (pl: DiscoverPlaylist) => void
  onPlay: (pl: DiscoverPlaylist) => void
  onRefresh?: (pl: DiscoverPlaylist) => void
  isRefreshing?: boolean
}): React.JSX.Element {
  const durLabel = formatTotalDuration(playlist.total_duration)

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(playlist)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(playlist)
        }
      }}
      className="group flex cursor-pointer flex-col gap-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-2.5 transition-all hover:border-white/[0.16] hover:bg-white/[0.07]"
    >
      <div className="relative">
        <PlaylistMosaicCover
          covers={playlist.covers}
          roundedClass="rounded-xl"
          showPlayButton
          onPlay={() => onPlay(playlist)}
        />
        {playlist.tag && (
          <span className="pointer-events-none absolute top-2 left-2 rounded-full border border-white/15 bg-black/60 px-2 py-0.5 text-[9px] font-semibold tracking-wide text-zinc-100 backdrop-blur-md">
            {playlist.tag}
          </span>
        )}
        {onRefresh && (
          <button
            type="button"
            disabled={isRefreshing}
            onClick={(e) => {
              e.stopPropagation()
              onRefresh(playlist)
            }}
            title="Подобрать другие треки"
            className={`absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/65 text-zinc-100 backdrop-blur-md transition-all hover:scale-105 hover:bg-black/85 disabled:opacity-70 ${
              isRefreshing ? 'opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100'
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      <div className="min-w-0 px-0.5 pb-0.5">
        <div className="truncate text-xs font-bold text-white">{playlist.title}</div>
        <div className="mt-0.5 line-clamp-2 min-h-[28px] text-[10px] leading-snug text-zinc-400">
          {playlist.subtitle}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
          <span>{playlist.track_count} тр.</span>
          {durLabel && (
            <>
              <span>•</span>
              <span>{durLabel}</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function DiscoverTrackRow({
  item,
  index,
  showRank,
  contextList,
  contextLabel
}: {
  item: DiscoverTrack
  index: number
  showRank?: boolean
  contextList: DiscoverTrack[]
  contextLabel: string
}): React.JSX.Element {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const resolvingKey = useDiscoverStore((s) => s.resolvingKey)
  const downloadingKeys = useDiscoverStore((s) => s.downloadingKeys)
  const playDiscoverTrack = useDiscoverStore((s) => s.playDiscoverTrack)
  const downloadDiscoverTrack = useDiscoverStore((s) => s.downloadDiscoverTrack)
  const dislikeTrack = useDiscoverStore((s) => s.dislikeTrack)
  const setResolvingKey = useDiscoverStore((s) => s.setResolvingKey)

  const isCurrent =
    currentTrack !== null &&
    currentTrack.title.toLowerCase() === item.title.toLowerCase() &&
    currentTrack.artist.toLowerCase() === item.artist.toLowerCase()
  const isResolving =
    resolvingKey === item.key && isCurrent && currentTrack?.source_url?.startsWith('discover://')
  const isDownloading = Boolean(downloadingKeys[item.key])

  useEffect(() => {
    if (
      resolvingKey === item.key &&
      isCurrent &&
      !currentTrack?.source_url?.startsWith('discover://')
    ) {
      setResolvingKey(null)
    }
  }, [resolvingKey, item.key, isCurrent, currentTrack?.source_url, setResolvingKey])

  return (
    <div
      className={`group flex items-center gap-3 rounded-2xl border px-3 py-2 transition-all ${
        isCurrent
          ? 'border-violet-400/35 bg-violet-500/[0.12]'
          : 'border-transparent bg-white/[0.03] hover:border-white/[0.08] hover:bg-white/[0.07]'
      }`}
    >
      {showRank && (
        <span className="w-6 shrink-0 text-center font-mono text-xs font-bold text-zinc-500">
          {index + 1}
        </span>
      )}

      <button
        type="button"
        onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-zinc-900"
      >
        {item.cover_url ? (
          <img src={item.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/35 to-emerald-500/20">
            <Disc3 className="h-5 w-5 text-zinc-300" />
          </div>
        )}
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity ${
            isCurrent || isResolving ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isResolving ? (
            <Loader2 className="h-4 w-4 animate-spin text-white" />
          ) : isCurrent && isPlaying ? (
            <Pause className="h-4 w-4 fill-white text-white" />
          ) : (
            <Play className="h-4 w-4 fill-white text-white" />
          )}
        </div>
      </button>

      <div
        className="min-w-0 flex-1 cursor-pointer"
        onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
      >
        <div className={`truncate text-xs font-semibold ${isCurrent ? 'text-violet-200' : 'text-white'}`}>
          {item.title}
        </div>
        <div className="truncate text-[11px] text-zinc-400">
          {item.artist}
          {item.album ? ` • ${item.album}` : ''}
        </div>
      </div>

      <span className="hidden shrink-0 font-mono text-[11px] text-zinc-500 sm:inline">
        {item.duration > 0 ? formatDuration(item.duration) : '—'}
      </span>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => playDiscoverTrack(item, contextList, contextLabel)}
          title="Слушать онлайн"
          className="flex h-8 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-2.5 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.14]"
        >
          {isResolving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isCurrent && isPlaying ? (
            <Pause className="h-3 w-3 fill-current" />
          ) : (
            <Play className="h-3 w-3 fill-current" />
          )}
          <span className="hidden md:inline">{isCurrent && isPlaying ? 'Пауза' : 'Слушать'}</span>
        </button>

        {item.in_library ? (
          <span
            title="Уже в вашей медиатеке"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-500/12 text-emerald-300"
          >
            <Check className="h-3.5 w-3.5" />
          </span>
        ) : (
          <button
            type="button"
            disabled={isDownloading}
            onClick={() => void downloadDiscoverTrack(item)}
            title="Скачать в медиатеку (MP3 320 kbps)"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 transition-colors hover:border-emerald-400/35 hover:bg-emerald-500/15 hover:text-emerald-200 disabled:opacity-50"
          >
            {isDownloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => dislikeTrack(item)}
          title="Не предлагать этот трек"
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-zinc-500 transition-colors hover:border-rose-400/35 hover:bg-rose-500/15 hover:text-rose-200"
        >
          <ThumbsDown className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

export function DiscoverView(): React.JSX.Element {
  const query = useDiscoverStore((s) => s.query)
  const source = useDiscoverStore((s) => s.source)
  const cloudOnline = useDiscoverStore((s) => s.cloudOnline)
  const searchResults = useDiscoverStore((s) => s.searchResults)
  const searching = useDiscoverStore((s) => s.searching)
  const searchError = useDiscoverStore((s) => s.searchError)

  const playlistSearchResults = useDiscoverStore((s) => s.playlistSearchResults)
  const playlistSearching = useDiscoverStore((s) => s.playlistSearching)

  const chartRegion = useDiscoverStore((s) => s.chartRegion)
  const charts = useDiscoverStore((s) => s.charts)
  const chartsLoading = useDiscoverStore((s) => s.chartsLoading)

  const waveTracks = useDiscoverStore((s) => s.waveTracks)
  const waveMood = useDiscoverStore((s) => s.waveMood)
  const waveBasedOn = useDiscoverStore((s) => s.waveBasedOn)
  const waveLoading = useDiscoverStore((s) => s.waveLoading)
  const dislikedKeys = useDiscoverStore((s) => s.dislikedKeys)
  const clearDislikes = useDiscoverStore((s) => s.clearDislikes)

  const mixes = useDiscoverStore((s) => s.mixes)
  const mixesLoading = useDiscoverStore((s) => s.mixesLoading)
  const refreshingMixIds = useDiscoverStore((s) => s.refreshingMixIds)
  const refreshMix = useDiscoverStore((s) => s.refreshMix)

  const selectedPlaylist = useDiscoverStore((s) => s.selectedPlaylist)
  const selectedPlaylistLoading = useDiscoverStore((s) => s.selectedPlaylistLoading)
  const savingPlaylistIds = useDiscoverStore((s) => s.savingPlaylistIds)

  const setQuery = useDiscoverStore((s) => s.setQuery)
  const setSource = useDiscoverStore((s) => s.setSource)
  const search = useDiscoverStore((s) => s.search)
  const searchPlaylists = useDiscoverStore((s) => s.searchPlaylists)
  const loadCharts = useDiscoverStore((s) => s.loadCharts)
  const loadWave = useDiscoverStore((s) => s.loadWave)
  const loadMixes = useDiscoverStore((s) => s.loadMixes)
  const openPlaylist = useDiscoverStore((s) => s.openPlaylist)
  const closePlaylist = useDiscoverStore((s) => s.closePlaylist)
  const playPlaylist = useDiscoverStore((s) => s.playPlaylist)
  const savePlaylistToLibrary = useDiscoverStore((s) => s.savePlaylistToLibrary)
  const playDiscoverTrack = useDiscoverStore((s) => s.playDiscoverTrack)

  const [sectionTab, setSectionTab] = useState<'wave' | 'charts'>('wave')
  const [searchTab, setSearchTab] = useState<'tracks' | 'playlists'>('tracks')

  useEffect(() => {
    if (charts.length === 0) void loadCharts('ru')
    if (waveTracks.length === 0) void loadWave('personal')
    if (mixes.length === 0) void loadMixes()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    const timer = setTimeout(() => {
      void search(undefined, source)
      void searchPlaylists(q)
    }, 320)
    return () => clearTimeout(timer)
  }, [query, source, search, searchPlaylists])

  const hasQuery = query.trim().length >= 2

  // Inline Playlist Detail View
  if (selectedPlaylist) {
    const tracks = selectedPlaylist.tracks ?? []
    const isSaving = Boolean(savingPlaylistIds[selectedPlaylist.id])
    const durLabel = formatTotalDuration(selectedPlaylist.total_duration)

    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-6">
        <button
          type="button"
          onClick={closePlaylist}
          className="inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:bg-white/[0.1]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Назад к обзору</span>
        </button>

        <div
          className="glass-card relative overflow-hidden rounded-3xl p-6"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 75% 110% at 10% 10%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.28), transparent 60%), radial-gradient(ellipse 55% 90% at 95% 90%, rgba(124,92,255,0.2), transparent 65%)'
          }}
        >
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
            <PlaylistMosaicCover
              covers={selectedPlaylist.covers}
              sizeClass="h-36 w-36 shrink-0 shadow-2xl"
              roundedClass="rounded-2xl"
            />
            <div className="min-w-0 flex-1 space-y-2">
              {selectedPlaylist.tag && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-semibold tracking-wide text-violet-200 uppercase">
                  <ListMusic className="h-3 w-3" />
                  {selectedPlaylist.tag}
                </div>
              )}
              <h1 className="truncate text-2xl font-bold tracking-tight text-white">
                {selectedPlaylist.title}
              </h1>
              <p className="text-xs text-zinc-300/85">{selectedPlaylist.subtitle}</p>
              <div className="font-mono text-[11px] text-zinc-400">
                {selectedPlaylist.track_count} треков
                {durLabel ? ` • ${durLabel}` : ''}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={selectedPlaylistLoading || tracks.length === 0}
                  onClick={() => void playPlaylist(selectedPlaylist)}
                  className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98] disabled:opacity-50"
                  style={{
                    backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Слушать весь микс</span>
                </button>

                <button
                  type="button"
                  disabled={isSaving || selectedPlaylistLoading || tracks.length === 0}
                  onClick={() => void savePlaylistToLibrary(selectedPlaylist)}
                  className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-white/[0.16] disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  <span>{isSaving ? 'Сохраняем…' : 'Сохранить плейлист'}</span>
                </button>

                {!selectedPlaylist.owner_uid && (
                  <button
                    type="button"
                    disabled={Boolean(refreshingMixIds[selectedPlaylist.id])}
                    onClick={() => void refreshMix(selectedPlaylist)}
                    title="Подобрать другие треки для этого плейлиста"
                    className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 py-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/[0.14] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshingMixIds[selectedPlaylist.id] ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {refreshingMixIds[selectedPlaylist.id] ? 'Подбираем…' : 'Другие треки'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="glass-card rounded-3xl p-4">
          {selectedPlaylistLoading && tracks.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
              <span>Загружаем треки плейлиста…</span>
            </div>
          ) : tracks.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              В этом плейлисте пока нет доступных треков.
            </div>
          ) : (
            <div className="space-y-1.5">
              {tracks.map((item, idx) => (
                <DiscoverTrackRow
                  key={item.key}
                  item={item}
                  index={idx}
                  showRank
                  contextList={tracks}
                  contextLabel={selectedPlaylist.title}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-6">
      {/* Header + Search Bar */}
      <div className="space-y-3">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/15 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-violet-200 uppercase">
              <Compass className="h-3 w-3" />
              Онлайн-музыка
            </div>
            {cloudOnline && (
              <div className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Cloud DE • Без VPN
              </div>
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Обзор и поиск</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Ищите треки и плейлисты онлайн (работают Slowed + Reverb, EQ и текст песни) или сохраняйте в медиатеку в 1 клик.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void search(query, source)
            void searchPlaylists(query)
          }}
          className="glass-card flex items-center gap-3 rounded-2xl px-4 py-3"
        >
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск трека, исполнителя или плейлиста…"
            className="w-full bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
          />
          {hasQuery && (searching || playlistSearching) && (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />
          )}
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded-lg p-1 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {SOURCES.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => setSource(src.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                source === src.id
                  ? 'border-white/25 bg-white/[0.14] text-white'
                  : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
              }`}
            >
              {(src.fast || cloudOnline) && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
              <span>{src.label}</span>
              {src.vpnHint && !cloudOnline && (
                <span className="rounded bg-white/10 px-1 py-[1px] font-mono text-[8px] font-bold text-amber-300/90 uppercase">
                  VPN
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* SEARCH RESULTS */}
      {hasQuery ? (
        <div className="glass-card rounded-3xl p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">
              Результаты по запросу «{query.trim()}»
            </h2>
            <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/30 p-0.5">
              <button
                type="button"
                onClick={() => setSearchTab('tracks')}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                  searchTab === 'tracks' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Треки{searchResults.length > 0 ? ` (${searchResults.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setSearchTab('playlists')}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                  searchTab === 'playlists' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Плейлисты{playlistSearchResults.length > 0 ? ` (${playlistSearchResults.length})` : ''}
              </button>
            </div>
          </div>

          {searchTab === 'tracks' ? (
            <>
              {searchError && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/12 px-3 py-2 text-xs text-amber-100">
                  <span>{searchError}</span>
                  {(source === 'soundcloud' || source === 'youtube') && (
                    <button
                      type="button"
                      onClick={() => setSource('yandex')}
                      className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25"
                    >
                      Искать в Яндекс Музыке
                    </button>
                  )}
                </div>
              )}

              {searching && searchResults.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
                  <span>Ищем треки…</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  Ничего не найдено — попробуйте другой запрос или источник.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {searchResults.map((item, idx) => (
                    <DiscoverTrackRow
                      key={item.key}
                      item={item}
                      index={idx}
                      contextList={searchResults}
                      contextLabel={`Поиск: ${query.trim()}`}
                    />
                  ))}
                </div>
              )}
            </>
          ) : playlistSearching && playlistSearchResults.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
              <span>Ищем плейлисты…</span>
            </div>
          ) : playlistSearchResults.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Плейлисты по запросу не найдены — попробуйте другое название.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
              {playlistSearchResults.map((pl) => (
                <DiscoverPlaylistCard
                  key={pl.id}
                  playlist={pl}
                  onOpen={(p) => void openPlaylist(p)}
                  onPlay={(p) => void playPlaylist(p)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* «Моя волна» Hero Card */}
          <div
            className="glass-card relative overflow-hidden rounded-3xl p-6"
            style={{
              backgroundImage:
                'radial-gradient(ellipse 75% 110% at 12% 10%, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.32), transparent 60%), radial-gradient(ellipse 55% 90% at 90% 90%, rgba(124,92,255,0.22), transparent 65%)'
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-violet-200 uppercase">
                  <Sparkles className="h-3.5 w-3.5" />
                  Персональная лента
                </div>
                <h2 className="text-2xl font-bold text-white">Моя волна</h2>
                <p className="mt-1 max-w-lg text-xs text-zinc-300/85">
                  {waveLoading && waveBasedOn.length === 0
                    ? 'Подбираем свежую волну…'
                    : waveBasedOn.length > 0
                      ? `На основе: ${waveBasedOn.join(' • ')}`
                      : 'Подбираем треки по вашей истории и избранному'}
                </p>
                {dislikedKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={clearDislikes}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/30 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <span>Скрыто: {dislikedKeys.length}</span>
                    <span>•</span>
                    <span>Сбросить</span>
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={waveLoading}
                  onClick={() => void loadWave(waveMood, true)}
                  title="Обновить подборку"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/30 text-zinc-200 hover:bg-black/50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${waveLoading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  disabled={waveTracks.length === 0}
                  onClick={() => {
                    if (waveTracks[0]) playDiscoverTrack(waveTracks[0], waveTracks, 'Моя волна')
                  }}
                  className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-bold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98] disabled:opacity-50"
                  style={{
                    backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Запустить волну</span>
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              {DISCOVER_MOODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSectionTab('wave')
                    void loadWave(m.id)
                  }}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                    waveMood === m.id && sectionTab === 'wave'
                      ? 'border-white/30 bg-white text-black'
                      : 'border-white/12 bg-black/25 text-zinc-200 hover:bg-white/[0.12]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* SoundCloud-style Recommended Playlists & Mixes */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 px-1">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <ListMusic className="h-4 w-4 text-violet-300" />
                  <h2 className="text-base font-bold text-white">Плейлисты и миксы для вас</h2>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Подборки в стиле SoundCloud по вашей библиотеке и настроению
                </p>
              </div>
              <button
                type="button"
                disabled={mixesLoading}
                onClick={() => void loadMixes(true)}
                title="Обновить миксы"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:bg-white/[0.1] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${mixesLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {mixesLoading && mixes.length === 0 ? (
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="animate-pulse rounded-2xl border border-white/[0.05] bg-white/[0.03] p-2.5"
                  >
                    <div className="aspect-square w-full rounded-xl bg-white/[0.06]" />
                    <div className="mt-2.5 h-3 w-3/4 rounded bg-white/[0.08]" />
                    <div className="mt-1.5 h-2.5 w-full rounded bg-white/[0.05]" />
                  </div>
                ))}
              </div>
            ) : mixes.length > 0 ? (
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
                {mixes.map((pl) => (
                  <DiscoverPlaylistCard
                    key={pl.id}
                    playlist={pl}
                    onOpen={(p) => void openPlaylist(p)}
                    onPlay={(p) => void playPlaylist(p)}
                    onRefresh={(p) => void refreshMix(p)}
                    isRefreshing={Boolean(refreshingMixIds[pl.id])}
                  />
                ))}
              </div>
            ) : null}
          </div>

          {/* Section Switcher: Wave vs Charts */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSectionTab('wave')}
                className={`flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                  sectionTab === 'wave'
                    ? 'border-white/25 bg-white/[0.12] text-white'
                    : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Рекомендации</span>
              </button>
              <button
                type="button"
                onClick={() => setSectionTab('charts')}
                className={`flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors ${
                  sectionTab === 'charts'
                    ? 'border-white/25 bg-white/[0.12] text-white'
                    : 'border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                <span>Топ чарты</span>
              </button>
            </div>

            {sectionTab === 'charts' && (
              <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/30 p-0.5">
                <button
                  type="button"
                  onClick={() => void loadCharts('ru')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    chartRegion === 'ru' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Топ РФ
                </button>
                <button
                  type="button"
                  onClick={() => void loadCharts('global')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    chartRegion === 'global' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Топ Мир
                </button>
              </div>
            )}
          </div>

          <div className="glass-card rounded-3xl p-4">
            {sectionTab === 'wave' ? (
              waveLoading && waveTracks.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
                  <span>Собираем «Мою волну»…</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {waveTracks.map((item, idx) => (
                    <DiscoverTrackRow
                      key={item.key}
                      item={item}
                      index={idx}
                      contextList={waveTracks}
                      contextLabel="Моя волна"
                    />
                  ))}
                </div>
              )
            ) : chartsLoading && charts.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-orange-300" />
                <span>Загружаем чарт…</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {charts.map((item, idx) => (
                  <DiscoverTrackRow
                    key={item.key}
                    item={item}
                    index={idx}
                    showRank
                    contextList={charts}
                    contextLabel={chartRegion === 'ru' ? 'Топ чарт РФ' : 'Топ чарт Мир'}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
