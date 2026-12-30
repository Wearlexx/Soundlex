import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  Database,
  Disc3,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Flame,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  Headphones,
  Heart,
  History,
  ImagePlus,
  Keyboard,
  Link2,
  ListEnd,
  ListMusic,
  ListPlus,
  Loader2,
  MessageSquare,
  Mic2,
  Palette,
  PanelBottom,
  Pause,
  Pencil,
  Play,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Share2,
  Shield,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Waves,
  X
} from 'lucide-react'
import type { DiscordStatus, SystemSettings, Track, UpdateStatus } from '@shared/types'
import { DiscoverView } from '@renderer/components/DiscoverView'
import { ImportQueuePanel } from '@renderer/components/ImportQueuePanel'
import { ListenTogetherView } from '@renderer/components/ListenTogetherView'
import { LiveSpectrumBar } from '@renderer/components/LiveSpectrumBar'
import { ProfileFriendsView } from '@renderer/components/ProfileFriendsView'
import { WrappedView } from '@renderer/components/WrappedView'
import { useAppStore } from '@renderer/store/useAppStore'
import { useImportStore } from '@renderer/store/useImportStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { useRoomStore } from '@renderer/store/useRoomStore'
import { THEME_PRESETS, useThemeStore } from '@renderer/store/useThemeStore'
import { useLanguageStore, useT } from '@renderer/store/useLanguageStore'
import {
  checkCloudHealth,
  isCloudApiEnabled,
  setCloudApiEnabled,
  type CloudHealthStatus
} from '@renderer/services/cloudApi'
import { formatDuration, formatTotalDuration, toMediaUrl } from '@renderer/utils/format'

const TRACK_ROW_HEIGHT = 60

function TrackTable({
  items,
  isPlaylistView,
  playlistId,
  fullHeight = false,
  contextLabel = null
}: {
  items: Track[]
  isPlaylistView: boolean
  playlistId: number | null
  fullHeight?: boolean
  contextLabel?: string | null
}): React.JSX.Element {
  const playlists = useAppStore((s) => s.playlists)
  const deleteTrack = useAppStore((s) => s.deleteTrack)
  const toggleTrackFavorite = useAppStore((s) => s.toggleTrackFavorite)
  const setEditingTrack = useAppStore((s) => s.setEditingTrack)
  const openArtist = useAppStore((s) => s.openArtist)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const showToast = useAppStore((s) => s.showToast)
  const addTrackToPlaylist = useAppStore((s) => s.addTrackToPlaylist)
  const removeTrackFromPlaylist = useAppStore((s) => s.removeTrackFromPlaylist)
  const reorderPlaylistTracks = useAppStore((s) => s.reorderPlaylistTracks)
  const openShareModal = useRoomStore((s) => s.openShareModal)
  const addLocalTrackToRoom = useRoomStore((s) => s.addLocalTrackToRoom)
  const roomMode = useRoomStore((s) => s.mode)

  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const playTrack = usePlayerStore((s) => s.playTrack)
  const playNext = usePlayerStore((s) => s.playNext)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const [menuState, setMenuState] = useState<{
    trackId: number
    top: number
    right: number
  } | null>(null)
  const [contextMenu, setContextMenu] = useState<{
    track: Track
    x: number
    y: number
  } | null>(null)
  const [draggedTrackId, setDraggedTrackId] = useState<number | null>(null)
  const [dragOverTrackId, setDragOverTrackId] = useState<number | null>(null)

  const canReorder = isPlaylistView && playlistId !== null && items.length > 1

  const moveTrackInPlaylist = (fromIdx: number, toIdx: number): void => {
    if (!canReorder || playlistId === null) return
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length) return
    if (fromIdx === toIdx) return
    const nextIds = items.map((t) => t.id)
    const [moved] = nextIds.splice(fromIdx, 1)
    if (moved === undefined) return
    nextIds.splice(toIdx, 0, moved)
    void reorderPlaylistTracks(playlistId, nextIds)
  }

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => TRACK_ROW_HEIGHT,
    overscan: 10
  })

  useEffect(() => {
    if (!menuState && !contextMenu) return
    const close = (): void => {
      setMenuState(null)
      setContextMenu(null)
    }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('click', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('click', close)
    }
  }, [menuState, contextMenu])

  const virtualRows = virtualizer.getVirtualItems()

  return (
    <div
      className={`glass-card overflow-hidden rounded-2xl ${fullHeight ? 'flex min-h-0 flex-1 flex-col' : ''}`}
    >
      <div className="grid shrink-0 grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_64px_192px] items-center gap-3 border-b border-white/[0.06] px-4 py-2.5 text-[11px] font-medium tracking-wider text-zinc-500 uppercase">
        <span className="text-center">#</span>
        <span>Название</span>
        <span>Альбом</span>
        <span className="flex justify-end">
          <Clock className="h-3.5 w-3.5" />
        </span>
        <span className="sr-only">Действия</span>
      </div>

      {/* Virtualized scroll container for smooth 60+ FPS with 500+ tracks */}
      <div
        ref={scrollContainerRef}
        className={fullHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}
      >
        <div
          className="relative w-full"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualRows.map((vRow) => {
            const idx = vRow.index
            const track = items[idx]
            if (!track) return null
            const isCurrent = currentTrack?.id === track.id
            const coverUrl = toMediaUrl(track.cover_path)

            return (
              <div
                key={track.id}
                draggable={canReorder}
                onDragStart={(e) => {
                  if (!canReorder) return
                  setDraggedTrackId(track.id)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(track.id))
                }}
                onDragOver={(e) => {
                  if (!canReorder || draggedTrackId === null || draggedTrackId === track.id) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverTrackId !== track.id) {
                    setDragOverTrackId(track.id)
                  }
                }}
                onDragLeave={() => {
                  if (dragOverTrackId === track.id) {
                    setDragOverTrackId(null)
                  }
                }}
                onDrop={(e) => {
                  if (!canReorder) return
                  e.preventDefault()
                  const fromId = draggedTrackId ?? Number(e.dataTransfer.getData('text/plain'))
                  setDraggedTrackId(null)
                  setDragOverTrackId(null)
                  const fromIdx = items.findIndex((t) => t.id === fromId)
                  if (fromIdx !== -1 && fromIdx !== idx) {
                    moveTrackInPlaylist(fromIdx, idx)
                  }
                }}
                onDragEnd={() => {
                  setDraggedTrackId(null)
                  setDragOverTrackId(null)
                }}
                onDoubleClick={() => playTrack(track, items, contextLabel)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenuState(null)
                  setContextMenu({
                    track,
                    x: Math.min(window.innerWidth - 220, e.clientX),
                    y: Math.min(window.innerHeight - 340, e.clientY)
                  })
                }}
                className={`group absolute top-0 left-0 grid w-full grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_64px_192px] items-center gap-3 border-b border-white/[0.035] px-4 transition-colors hover:bg-white/[0.05] ${
                  canReorder ? 'cursor-grab active:cursor-grabbing' : ''
                } ${draggedTrackId === track.id ? 'opacity-45' : ''} ${
                  dragOverTrackId === track.id ? 'border-t-2 border-t-violet-400 bg-violet-500/10' : ''
                }`}
                style={{
                  height: `${vRow.size}px`,
                  transform: `translateY(${vRow.start}px)`,
                  ...(isCurrent
                    ? {
                        backgroundColor:
                          'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.12)'
                      }
                    : undefined)
                }}
              >
                {/* Index / equalizer / play button */}
                <button
                  type="button"
                  onClick={() => playTrack(track, items, contextLabel)}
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
                        loading="lazy"
                        decoding="async"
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openArtist(track.artist)
                        }}
                        className="truncate text-left transition-colors hover:text-white hover:underline"
                      >
                        {track.artist}
                      </button>
                      {track.source_url && !track.file_path && (
                        <span className="shrink-0 rounded bg-white/[0.07] px-1 py-0.5 text-[9px] text-zinc-400 uppercase">
                          URL
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Album */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    openAlbum(track.album, track.artist)
                  }}
                  className="truncate text-left text-xs text-zinc-400 transition-colors hover:text-white hover:underline"
                >
                  {track.album}
                </button>

                {/* Duration */}
                <div className="text-right font-mono text-xs text-zinc-400">
                  {track.duration > 0 ? formatDuration(track.duration) : '—'}
                </div>

                {/* Actions */}
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      void toggleTrackFavorite(track.id)
                    }}
                    title={track.is_favorite ? 'Убрать из избранного' : 'В избранное'}
                    aria-label={track.is_favorite ? 'Убрать из избранного' : 'В избранное'}
                    className={`rounded-md p-1.5 transition-all active:scale-90 ${
                      track.is_favorite
                        ? 'text-rose-400 opacity-100 hover:bg-rose-500/15'
                        : 'text-zinc-500 opacity-0 hover:bg-white/10 hover:text-rose-300 group-hover:opacity-100'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${track.is_favorite ? 'fill-current' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setEditingTrack(track)
                    }}
                    title="Редактировать теги и обложку"
                    aria-label="Редактировать теги и обложку"
                    className="rounded-md p-1.5 text-zinc-500 opacity-0 transition-all hover:bg-white/10 hover:text-white group-hover:opacity-100"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>

                  {track.file_path && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        void openShareModal(track)
                      }}
                      title="Поделиться треком"
                      aria-label="Поделиться треком"
                      className="rounded-md p-1.5 text-zinc-500 opacity-0 transition-all hover:bg-white/10 hover:text-violet-200 group-hover:opacity-100"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      playNext(track)
                      showToast(`Далее: «${track.title}»`, 'info')
                    }}
                    title="Играть следующим"
                    aria-label="Играть следующим"
                    className="rounded-md p-1.5 text-zinc-500 opacity-0 transition-all hover:bg-white/10 hover:text-white group-hover:opacity-100"
                  >
                    <ListEnd className="h-3.5 w-3.5" />
                  </button>

                  {playlists.length > 0 && !isPlaylistView && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (menuState?.trackId === track.id) {
                          setMenuState(null)
                          return
                        }
                        const rect = e.currentTarget.getBoundingClientRect()
                        setMenuState({
                          trackId: track.id,
                          top: Math.min(window.innerHeight - 190, rect.bottom + 6),
                          right: Math.max(12, window.innerWidth - rect.right)
                        })
                      }}
                      title="Добавить в плейлист"
                      className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-white/10 hover:text-white group-hover:opacity-100"
                    >
                      <ListPlus className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {isPlaylistView && playlistId !== null ? (
                    <>
                      {canReorder && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation()
                              moveTrackInPlaylist(idx, idx - 1)
                            }}
                            title="Переместить выше"
                            aria-label="Переместить выше"
                            className="rounded-md p-1 text-zinc-400 opacity-0 transition-all hover:bg-white/10 hover:text-white disabled:opacity-20 disabled:hover:bg-transparent group-hover:opacity-100"
                          >
                            <ChevronUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === items.length - 1}
                            onClick={(e) => {
                              e.stopPropagation()
                              moveTrackInPlaylist(idx, idx + 1)
                            }}
                            title="Переместить ниже"
                            aria-label="Переместить ниже"
                            className="rounded-md p-1 text-zinc-400 opacity-0 transition-all hover:bg-white/10 hover:text-white disabled:opacity-20 disabled:hover:bg-transparent group-hover:opacity-100"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void removeTrackFromPlaylist(playlistId, track.id)}
                        title="Убрать из плейлиста"
                        className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-red-500/20 hover:text-red-400 group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </>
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
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Fixed-position playlist menu so it never clips inside virtualized container */}
      {menuState && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="glass-panel fixed z-50 w-48 rounded-xl p-1 shadow-2xl"
          style={{ top: menuState.top, right: menuState.right }}
        >
          <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
            Добавить в плейлист
          </div>
          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => {
                void addTrackToPlaylist(pl.id, menuState.trackId)
                setMenuState(null)
              }}
              className="flex w-full items-center truncate rounded-lg px-2 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
            >
              {pl.name}
            </button>
          ))}
        </div>
      )}

      {/* Right-click context menu */}
      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="glass-panel fixed z-50 w-52 rounded-xl border border-white/10 p-1.5 shadow-2xl"
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          <button
            type="button"
            onClick={() => {
              playNext(contextMenu.track)
              showToast(`Далее: «${contextMenu.track.title}»`, 'info')
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ListEnd className="h-3.5 w-3.5 text-zinc-400" />
            <span>Играть следующим</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingTrack(contextMenu.track)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Pencil className="h-3.5 w-3.5 text-zinc-400" />
            <span>Редактировать теги и обложку</span>
          </button>
          {contextMenu.track.file_path && (
            <button
              type="button"
              onClick={() => {
                void openShareModal(contextMenu.track)
                setContextMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-violet-200"
            >
              <Share2 className="h-3.5 w-3.5 text-violet-400" />
              <span>Поделиться треком</span>
            </button>
          )}
          {roomMode !== 'idle' && contextMenu.track.file_path && (
            <button
              type="button"
              onClick={() => {
                void addLocalTrackToRoom(contextMenu.track)
                setContextMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-emerald-200 transition-colors hover:bg-emerald-500/15"
            >
              <Users className="h-3.5 w-3.5 text-emerald-400" />
              <span>Добавить в комнату</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void toggleTrackFavorite(contextMenu.track.id)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Heart
              className={`h-3.5 w-3.5 ${contextMenu.track.is_favorite ? 'fill-rose-400 text-rose-400' : 'text-zinc-400'}`}
            />
            <span>{contextMenu.track.is_favorite ? 'Убрать из избранного' : 'В избранное'}</span>
          </button>
          <div className="my-1 border-t border-white/[0.07]" />
          <button
            type="button"
            onClick={() => {
              openArtist(contextMenu.track.artist)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Mic2 className="h-3.5 w-3.5 text-zinc-400" />
            <span className="truncate">Исполнитель: {contextMenu.track.artist}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              openAlbum(contextMenu.track.album, contextMenu.track.artist)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Disc3 className="h-3.5 w-3.5 text-zinc-400" />
            <span className="truncate">Альбом: {contextMenu.track.album}</span>
          </button>
          {playlists.length > 0 && !isPlaylistView && (
            <>
              <div className="my-1 border-t border-white/[0.07]" />
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
                В плейлист
              </div>
              {playlists.slice(0, 6).map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    void addTrackToPlaylist(pl.id, contextMenu.track.id)
                    setContextMenu(null)
                  }}
                  className="flex w-full items-center truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {pl.name}
                </button>
              ))}
            </>
          )}
          <div className="my-1 border-t border-white/[0.07]" />
          {isPlaylistView && playlistId !== null ? (
            <>
              {canReorder && (
                <>
                  <button
                    type="button"
                    disabled={items.findIndex((t) => t.id === contextMenu.track.id) <= 0}
                    onClick={() => {
                      const fromIdx = items.findIndex((t) => t.id === contextMenu.track.id)
                      moveTrackInPlaylist(fromIdx, 0)
                      setContextMenu(null)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
                  >
                    <ChevronUp className="h-3.5 w-3.5 text-violet-400" />
                    <span>Переместить в начало</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      items.findIndex((t) => t.id === contextMenu.track.id) === items.length - 1
                    }
                    onClick={() => {
                      const fromIdx = items.findIndex((t) => t.id === contextMenu.track.id)
                      moveTrackInPlaylist(fromIdx, items.length - 1)
                      setContextMenu(null)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
                  >
                    <ChevronDown className="h-3.5 w-3.5 text-violet-400" />
                    <span>Переместить в конец</span>
                  </button>
                  <div className="my-1 border-t border-white/[0.07]" />
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  void removeTrackFromPlaylist(playlistId, contextMenu.track.id)
                  setContextMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/15"
              >
                <X className="h-3.5 w-3.5" />
                <span>Убрать из плейлиста</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                void deleteTrack(contextMenu.track.id)
                setContextMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-400 transition-colors hover:bg-red-500/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Удалить трек</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function detectPlatformBadge(url: string): string | null {
  const lower = url.toLowerCase()
  if (!lower.trim()) return null
  if (lower.includes('music.youtube.com')) return 'YouTube Music'
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YouTube'
  if (lower.includes('soundcloud.com')) return 'SoundCloud'
  if (lower.includes('open.spotify.com')) return 'Spotify'
  if (lower.includes('music.apple.com')) return 'Apple Music'
  if (lower.includes('vk.com') || lower.includes('vk.ru') || lower.startsWith('vk://')) return 'VK Музыка'
  if (lower.includes('music.yandex.') || lower.startsWith('yandex://') || lower.startsWith('ym://')) {
    return 'Яндекс Музыка'
  }
  if (lower.includes('t.me/') || lower.includes('telegram.me/') || lower.includes('telegram.dog/')) {
    return /\/\d+(?:\?|$)/.test(lower) ? 'Telegram' : 'Telegram Канал'
  }
  return null
}

const TG_LIMIT_STORAGE_KEY = 'soundlex.telegramLimit'
const TG_LIMIT_PRESETS: Array<number | null> = [10, 25, 50, 100, 250, null]

function readStoredTelegramLimit(): number | null {
  try {
    if (typeof localStorage === 'undefined') return 50
    const raw = localStorage.getItem(TG_LIMIT_STORAGE_KEY)
    if (raw === null) return 50
    if (raw === 'all') return null
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed) || parsed < 1) return 50
    return Math.min(5000, parsed)
  } catch {
    return 50
  }
}

function saveStoredTelegramLimit(limit: number | null): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TG_LIMIT_STORAGE_KEY, limit === null ? 'all' : String(limit))
    }
  } catch {
    // Ignore storage error
  }
}

function ImportUrlView(): React.JSX.Element {
  const addTrackFromUrl = useAppStore((s) => s.addTrackFromUrl)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const backendOnline = useImportStore((s) => s.backendOnline)
  const ensureBackendOnline = useImportStore((s) => s.ensureBackendOnline)
  const isSubmitting = useImportStore((s) => s.isSubmitting)
  const importUrl = useImportStore((s) => s.importUrl)

  const [url, setUrl] = useState('')
  const [telegramLimit, setTelegramLimit] = useState<number | null>(() => readStoredTelegramLimit())
  const [customLimitInput, setCustomLimitInput] = useState<string>(() => {
    const initial = readStoredTelegramLimit()
    return initial !== null && !TG_LIMIT_PRESETS.includes(initial) ? String(initial) : ''
  })
  const [error, setError] = useState<string | null>(null)
  const [showDirect, setShowDirect] = useState(false)
  const [directUrl, setDirectUrl] = useState('')
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [album, setAlbum] = useState('')

  const detectedPlatform = detectPlatformBadge(url)
  const isTelegramChannel = detectedPlatform === 'Telegram Канал'

  const selectTelegramPreset = (preset: number | null): void => {
    setTelegramLimit(preset)
    setCustomLimitInput('')
    saveStoredTelegramLimit(preset)
  }

  const handleCustomLimitChange = (raw: string): void => {
    const digitsOnly = raw.replace(/[^\d]/g, '')
    setCustomLimitInput(digitsOnly)
    if (!digitsOnly) return
    const parsed = Math.max(1, Math.min(5000, Number.parseInt(digitsOnly, 10)))
    if (Number.isFinite(parsed)) {
      setTelegramLimit(parsed)
      saveStoredTelegramLimit(parsed)
    }
  }

  const handleUniversalImport = async (targetUrl?: string): Promise<void> => {
    const value = (targetUrl ?? url).trim()
    setError(null)
    if (!value) {
      setError('Вставьте ссылку на трек, клип, альбом, плейлист или Telegram-канал')
      return
    }
    try {
      if (/\/share\/[A-Za-z0-9_-]{4,24}/i.test(value)) {
        await useRoomStore.getState().saveSharedTrackUrl(value)
        if (!targetUrl) setUrl('')
        return
      }
      const limit = detectPlatformBadge(value) === 'Telegram Канал' ? telegramLimit : undefined
      await importUrl(value, limit)
      if (!targetUrl) setUrl('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось импортировать ссылку')
    }
  }

  const handleDirectStreamSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    if (!directUrl.trim()) {
      setError('Введите прямую ссылку http:// или https:// на аудиофайл или поток')
      return
    }
    try {
      await addTrackFromUrl({ url: directUrl, title, artist, album })
      setDirectUrl('')
      setTitle('')
      setArtist('')
      setAlbum('')
      setActiveView('tracks')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить ссылку')
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
            <Link2 className="h-3 w-3" />
            Универсальный импорт (MP3 320 kbps)
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Импорт по ссылке</h1>
          <p className="mt-1 text-xs text-zinc-400">
            Автоматическое распознавание YouTube, YouTube Music, Shorts, SoundCloud, Spotify, Apple Music, VK Музыки, Яндекс Музыки и Telegram.
          </p>
        </div>

        {backendOnline ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1DB954]/15 px-3 py-1 text-[11px] font-medium text-[#4ae07f]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1DB954]" />
            FastAPI Онлайн
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void ensureBackendOnline()}
            title="Нажмите, чтобы переподключить сервер загрузки"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-medium text-amber-300 transition-colors hover:bg-amber-500/25"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
            Запускаем аудио-движок… (первый запуск может занять до минуты)
          </button>
        )}
      </div>

      {/* Main universal URL import form */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleUniversalImport()
        }}
        className="glass-card rounded-2xl p-5"
      >
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[240px] flex-1">
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Вставьте ссылку YouTube, SoundCloud, Spotify, Apple Music, VK, Яндекс Музыка или Telegram..."
              className="w-full rounded-xl border border-white/10 bg-black/35 px-4 py-3 pr-28 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-white/30"
            />
            {detectedPlatform && (
              <span className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                {detectedPlatform}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={isSubmitting || !url.trim()}
            className="ambient-transition flex items-center gap-2 rounded-xl px-5 py-3 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
            style={{
              backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
            }}
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            <span>{isSubmitting ? 'Анализ...' : 'Скачать'}</span>
          </button>
        </div>

        {/* Telegram channel import limit option */}
        <AnimatePresence>
          {isTelegramChannel && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-3 overflow-hidden"
            >
              <div className="space-y-2.5 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3.5 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-cyan-100">
                    Сколько последних треков загрузить из Telegram:
                  </span>
                  <span className="rounded-full border border-cyan-400/35 bg-cyan-500/20 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-cyan-100">
                    {telegramLimit === null ? 'Все треки' : `Последние ${telegramLimit}`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-black/30 p-0.5">
                    {TG_LIMIT_PRESETS.map((preset) => {
                      const isActive =
                        customLimitInput === '' && telegramLimit === preset
                      return (
                        <button
                          key={preset === null ? 'all' : preset}
                          type="button"
                          onClick={() => selectTelegramPreset(preset)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            isActive
                              ? 'bg-cyan-500/35 text-white shadow-sm'
                              : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          {preset === null ? 'Все' : preset}
                        </button>
                      )
                    })}
                  </div>

                  <input
                    type="number"
                    min={1}
                    max={5000}
                    inputMode="numeric"
                    value={customLimitInput}
                    onChange={(e) => handleCustomLimitChange(e.target.value)}
                    placeholder="Своё"
                    aria-label="Своё количество последних треков"
                    className={`h-[30px] w-20 rounded-lg border bg-black/35 px-2.5 text-center font-mono text-[11px] text-white placeholder-zinc-500 outline-none transition-colors ${
                      customLimitInput !== ''
                        ? 'border-cyan-400/60 bg-cyan-500/15'
                        : 'border-white/10 focus:border-cyan-400/45'
                    }`}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Supported platforms pills + quick VK My Music button */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {['YouTube', 'YT Music', 'SoundCloud', 'Spotify', 'Apple Music', 'VK', 'Telegram'].map((p) => (
              <span
                key={p}
                className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-0.5 text-[10px] text-zinc-400"
              >
                {p}
              </span>
            ))}
          </div>

          <button
            type="button"
            disabled={isSubmitting || !backendOnline}
            onClick={() => void handleUniversalImport('vk://my-music')}
            className="rounded-full border border-sky-500/30 bg-sky-500/15 px-3 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/25 disabled:opacity-50"
          >
            Импортировать «Мою музыку» VK
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </form>

      {/* Live WebSocket Download Queue */}
      <ImportQueuePanel />

      {/* Collapsible direct stream URL fallback */}
      <div className="mt-5">
        <button
          type="button"
          onClick={() => setShowDirect((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-200"
        >
          {showDirect ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>Добавить прямой аудиопоток без скачивания</span>
        </button>

        <AnimatePresence>
          {showDirect && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              onSubmit={(e) => void handleDirectStreamSubmit(e)}
              className="glass-card mt-3 space-y-3 overflow-hidden rounded-2xl p-5"
            >
              <input
                type="url"
                value={directUrl}
                onChange={(e) => setDirectUrl(e.target.value)}
                placeholder="https://example.com/stream.mp3"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Название"
                  className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none"
                />
                <input
                  type="text"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder="Исполнитель"
                  className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none"
                />
                <input
                  type="text"
                  value={album}
                  onChange={(e) => setAlbum(e.target.value)}
                  placeholder="Альбом"
                  className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                >
                  Сохранить поток
                </button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

function SettingsView(): React.JSX.Element {
  const appInfo = useAppStore((s) => s.appInfo)
  const tracks = useAppStore((s) => s.tracks)
  const showToast = useAppStore((s) => s.showToast)
  const ambientGlowEnabled = usePlayerStore((s) => s.ambientGlowEnabled)
  const setAmbientGlowEnabled = usePlayerStore((s) => s.setAmbientGlowEnabled)
  const loudnessNormalization = usePlayerStore((s) => s.loudnessNormalization)
  const setLoudnessNormalization = usePlayerStore((s) => s.setLoudnessNormalization)
  const crossfadeSeconds = usePlayerStore((s) => s.crossfadeSeconds)
  const setCrossfadeSeconds = usePlayerStore((s) => s.setCrossfadeSeconds)

  const analyzedCount = tracks.filter(
    (t) => typeof t.lufs === 'number' && Number.isFinite(t.lufs)
  ).length
  const waveformCount = tracks.filter(
    (t) => typeof t.waveform_json === 'string' && t.waveform_json.trim().length > 0
  ).length
  const localTracksCount = tracks.filter((t) => Boolean(t.file_path)).length

  const backendOnline = useImportStore((s) => s.backendOnline)
  const dependencies = useImportStore((s) => s.dependencies)
  const isInstallingDeps = useImportStore((s) => s.isInstallingDeps)
  const depsInstallStage = useImportStore((s) => s.depsInstallStage)
  const installMissingDependencies = useImportStore((s) => s.installMissingDependencies)
  const settings = useImportStore((s) => s.settings)
  const saveSettings = useImportStore((s) => s.saveSettings)
  const isSavingSettings = useImportStore((s) => s.isSavingSettings)

  const setStudioOpen = useThemeStore((s) => s.setStudioOpen)
  const lang = useLanguageStore((s) => s.lang)
  const setLang = useLanguageStore((s) => s.setLang)
  const t = useT()
  const roomMode = useRoomStore((s) => s.mode)
  const themeConfig = useThemeStore((s) => s.config)
  const applyPreset = useThemeStore((s) => s.applyPreset)
  const selectWallpaper = useThemeStore((s) => s.selectWallpaper)

  const [musicDir, setMusicDir] = useState(settings.music_dir)
  const [proxy, setProxy] = useState(settings.proxy)
  const [vkToken, setVkToken] = useState(settings.vk_token)
  const [showVkToken, setShowVkToken] = useState(false)
  const [showVkHelp, setShowVkHelp] = useState(false)
  const [yandexToken, setYandexToken] = useState(settings.yandex_token ?? '')
  const [showYandexToken, setShowYandexToken] = useState(false)
  const [showYandexHelp, setShowYandexHelp] = useState(false)
  const [widgetEnabled, setWidgetEnabled] = useState(true)
  const [discordStatus, setDiscordStatus] = useState<DiscordStatus>({
    enabled: true,
    connected: false,
    lastError: null
  })
  const [isSavingDiscord, setIsSavingDiscord] = useState(false)
  const [copyingDiag, setCopyingDiag] = useState(false)
  const [importingBackup, setImportingBackup] = useState(false)
  const backupInputRef = useRef<HTMLInputElement | null>(null)
  const createPlaylist = useAppStore((s) => s.createPlaylist)
  const addTrackToPlaylist = useAppStore((s) => s.addTrackToPlaylist)
  const playlists = useAppStore((s) => s.playlists)
  const importUrl = useImportStore((s) => s.importUrl)

  const handleCopyDiagnostics = async (): Promise<void> => {
    setCopyingDiag(true)
    try {
      const cloudRes = await checkCloudHealth(true).catch(() => ({
        online: false,
        latencyMs: undefined as number | undefined,
        region: 'DE',
        version: undefined as string | undefined
      }))
      const depsSummary = Object.entries(dependencies ?? {})
        .map(([name, d]) => `${name}: ${d?.installed ? d.version || 'ok' : 'missing'}`)
        .join(', ')
      const lines = [
        `Soundlex Diagnostics`,
        `Version: ${appInfo?.version ?? '1.0.0'}`,
        `Platform: ${navigator.platform || 'unknown'} | Screen: ${window.screen.width}x${window.screen.height} @ ${window.devicePixelRatio || 1}x`,
        `Window: ${window.innerWidth}x${window.innerHeight}`,
        `Cloud DE: ${isCloudApiEnabled() ? 'enabled' : 'disabled'} | status=${cloudRes.online ? 'online' : 'offline'}${cloudRes.latencyMs !== undefined ? ` (${cloudRes.latencyMs}ms)` : ''} | v=${cloudRes.version ?? '—'}`,
        `Local Backend: ${backendOnline ? 'online' : 'offline'}`,
        `Dependencies: ${depsSummary || 'unknown'}`,
        `Library: ${tracks.length} tracks (${localTracksCount} local), ${playlists.length} playlists`,
        `Analyzed: LUFS ${analyzedCount}/${localTracksCount}, Waveform ${waveformCount}/${localTracksCount}`,
        `Discord RPC: enabled=${discordStatus.enabled}, connected=${discordStatus.connected}`,
        `Timestamp: ${new Date().toISOString()}`
      ]
      await navigator.clipboard.writeText(lines.join('\n'))
      showToast('Диагностика скопирована в буфер обмена', 'success')
    } catch {
      showToast('Не удалось скопировать диагностику', 'error')
    } finally {
      setCopyingDiag(false)
    }
  }

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportingBackup(true)
    try {
      const text = await file.text()
      const lower = file.name.toLowerCase()
      let playlistName = file.name.replace(/\.(json|m3u8?)$/i, '').trim() || 'Импортированный плейлист'
      let entries: Array<{ title: string; artist: string; source_url?: string | null }> = []

      if (lower.endsWith('.json')) {
        const parsed = JSON.parse(text) as {
          name?: string
          tracks?: Array<{ title?: string; artist?: string; source_url?: string | null }>
        }
        if (parsed.name && parsed.name.trim()) playlistName = parsed.name.trim()
        entries = (parsed.tracks ?? [])
          .filter((t) => t && (t.title || t.source_url))
          .map((t) => ({
            title: String(t.title || '').trim(),
            artist: String(t.artist || '').trim(),
            source_url: t.source_url ?? null
          }))
      } else {
        const lines = text.split(/\r?\n/)
        let pendingArtist = ''
        let pendingTitle = ''
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line) continue
          if (line.startsWith('#PLAYLIST:')) {
            playlistName = line.slice('#PLAYLIST:'.length).trim() || playlistName
          } else if (line.startsWith('#EXTINF:')) {
            const commaIdx = line.indexOf(',')
            const meta = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : ''
            const dashIdx = meta.indexOf(' - ')
            if (dashIdx >= 0) {
              pendingArtist = meta.slice(0, dashIdx).trim()
              pendingTitle = meta.slice(dashIdx + 3).trim()
            } else {
              pendingArtist = ''
              pendingTitle = meta
            }
          } else if (!line.startsWith('#')) {
            const src = /^https?:\/\//i.test(line) ? line : null
            entries.push({
              title: pendingTitle || line,
              artist: pendingArtist,
              source_url: src
            })
            pendingArtist = ''
            pendingTitle = ''
          }
        }
      }

      if (entries.length === 0) {
        showToast('В файле не найдено треков для импорта', 'info')
        return
      }

      const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').trim()
      const created = await createPlaylist(playlistName)
      let matched = 0
      let queued = 0
      for (const entry of entries) {
        const found = tracks.find(
          (t) =>
            norm(t.title) === norm(entry.title) &&
            (!entry.artist || norm(t.artist) === norm(entry.artist))
        )
        if (found) {
          await addTrackToPlaylist(created.id, found.id)
          matched++
        } else if (entry.source_url && /^https?:\/\//i.test(entry.source_url)) {
          void importUrl(entry.source_url).catch(() => {})
          queued++
        }
      }
      showToast(
        `Плейлист «${created.name}» создан: добавлено ${matched}` +
          (queued > 0 ? `, в загрузке ${queued}` : ''),
        'success'
      )
    } catch {
      showToast('Не удалось разобрать файл плейлиста (.json / .m3u)', 'error')
    } finally {
      setImportingBackup(false)
    }
  }
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({
    state: 'idle',
    currentVersion: appInfo?.version ?? '0.3.0',
    supported: false
  })
  const [sysSettings, setSysSettings] = useState<SystemSettings>({
    autostartEnabled: false,
    autostartHidden: true,
    gameHotkeysEnabled: true,
    autoUpdateEnabled: true
  })
  const [obsTheme, setObsTheme] = useState<'glass' | 'minimal' | 'compact'>('glass')
  const [obsHidePaused, setObsHidePaused] = useState(false)
  const [cloudEnabled, setCloudEnabled] = useState(() => isCloudApiEnabled())
  const [cloudHealth, setCloudHealth] = useState<CloudHealthStatus | null>(null)
  const backendUrl = useImportStore((s) => s.backendUrl)

  useEffect(() => {
    let active = true
    void checkCloudHealth(true).then((st) => {
      if (active) setCloudHealth(st)
    })
    return () => {
      active = false
    }
  }, [cloudEnabled])

  useEffect(() => {
    let active = true
    void window.api.system.getSettings().then((s) => {
      if (active && s) setSysSettings(s)
    })
    return () => {
      active = false
    }
  }, [])

  const updateSysSetting = async (patch: Partial<SystemSettings>): Promise<void> => {
    const next = await window.api.system.updateSettings(patch)
    setSysSettings(next)
  }

  const obsOverlayUrl = `${backendUrl || 'http://127.0.0.1:18473'}/overlay?theme=${obsTheme}${obsHidePaused ? '&hideWhenPaused=1' : ''}`

  useEffect(() => {
    let active = true
    void window.api.widget.getEnabled().then((enabled) => {
      if (active) setWidgetEnabled(enabled)
    })
    const unsubscribe = window.api.widget.onEnabledChange((enabled) => {
      setWidgetEnabled(enabled)
    })

    void window.api.discord.getStatus().then((status) => {
      if (active) setDiscordStatus(status)
    })
    const unsubDiscord = window.api.discord.onStatusChange((status) => {
      setDiscordStatus(status)
    })

    void window.api.updater.getStatus().then((status) => {
      if (active && status) setUpdateStatus(status)
    })
    const unsubUpdater = window.api.updater.onStatusChange((status) => {
      setUpdateStatus(status)
    })

    return () => {
      active = false
      unsubscribe()
      unsubDiscord()
      unsubUpdater()
    }
  }, [])

  const handleCheckUpdates = async (): Promise<void> => {
    try {
      const next = await window.api.updater.check()
      setUpdateStatus(next)
      if (next.state === 'available') {
        showToast(`Доступно обновление Soundlex v${next.latestVersion}`, 'info')
      } else if (next.state === 'not-available') {
        showToast(
          next.supported
            ? `У вас установлена последняя версия (v${next.currentVersion})`
            : next.error || 'Автообновление доступно только в установленной версии',
          'info'
        )
      } else if (next.state === 'error') {
        showToast(next.error || 'Не удалось проверить обновления', 'error')
      }
    } catch {
      showToast('Не удалось проверить обновления', 'error')
    }
  }

  const handleToggleDiscord = async (): Promise<void> => {
    const nextEnabled = !discordStatus.enabled
    setIsSavingDiscord(true)
    try {
      const updated = await window.api.discord.setConfig({ enabled: nextEnabled })
      setDiscordStatus(updated)
      showToast(
        nextEnabled ? 'Активность в Discord включена' : 'Активность в Discord выключена',
        'info'
      )
    } catch {
      showToast('Не удалось обновить статус Discord RPC', 'error')
    } finally {
      setIsSavingDiscord(false)
    }
  }

  const handleReconnectDiscord = async (): Promise<void> => {
    setIsSavingDiscord(true)
    try {
      const updated = await window.api.discord.reconnect()
      setDiscordStatus(updated)
      showToast(
        updated.connected
          ? `Discord RPC обновлён (${updated.appName || 'Soundlex'})`
          : updated.lastError || 'Discord не запущен',
        updated.connected ? 'success' : 'info'
      )
    } catch {
      showToast('Не удалось переподключить Discord RPC', 'error')
    } finally {
      setIsSavingDiscord(false)
    }
  }

  useEffect(() => {
    setMusicDir(settings.music_dir)
    setProxy(settings.proxy)
    setVkToken(settings.vk_token)
    setYandexToken(settings.yandex_token ?? '')
  }, [settings.music_dir, settings.proxy, settings.vk_token, settings.yandex_token])

  const mediaSessionSupported =
    typeof navigator !== 'undefined' && 'mediaSession' in navigator

  const handleBrowseMusicDir = async (): Promise<void> => {
    const selected = await window.api.dialog.selectDirectory()
    if (selected) {
      setMusicDir(selected)
    }
  }

  const handleSaveBackendSettings = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    try {
      await saveSettings({
        music_dir: musicDir.trim() || settings.music_dir,
        proxy: proxy.trim(),
        vk_token: vkToken.trim(),
        yandex_token: yandexToken.trim()
      })
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ошибка сохранения настроек', 'error')
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Настройки</h1>
          <p className="mt-1 text-xs text-zinc-400">
            Папка сохранения музыки, прокси для yt-dlp / spotdl, VK Токен и внешний вид.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-medium ${
              backendOnline ? 'bg-[#1DB954]/15 text-[#4ae07f]' : 'bg-white/10 text-zinc-400'
            }`}
          >
            <Server className="h-3 w-3" />
            {backendOnline ? 'FastAPI OK' : 'Offline'}
          </span>
          {(
            [
              { key: 'ffmpeg', label: 'FFmpeg', info: dependencies.ffmpeg },
              { key: 'yt_dlp', label: 'yt-dlp', info: dependencies.yt_dlp },
              { key: 'spotdl', label: 'spotdl', info: dependencies.spotdl }
            ] as const
          ).map((dep) => (
            <span
              key={dep.key}
              title={dep.info.version ? `${dep.label} v${dep.info.version}` : dep.label}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium ${
                dep.info.available
                  ? 'bg-[#1DB954]/15 text-[#4ae07f]'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {dep.label} {dep.info.available ? 'OK' : '—'}
            </span>
          ))}
        </div>
      </div>

      {/* Theme & Wallpaper quick card */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Palette
              className="h-4 w-4"
              style={{ color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
            />
            <div>
              <div className="text-xs font-semibold text-zinc-100">Оформление и свои обои</div>
              <div className="text-[11px] text-zinc-400">
                Пресеты тем, загрузка своих обоев (PNG/JPG/WEBP/GIF), размытие, стекло и Aurora-фон.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void selectWallpaper()}
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.12]"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{themeConfig.wallpaperPath ? 'Заменить обои' : 'Выбрать обои'}</span>
            </button>
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              className="ambient-transition flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-semibold text-black transition-transform hover:scale-[1.03]"
              style={{
                backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
              }}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Студия тем</span>
            </button>
          </div>
        </div>
        <div className="mt-3.5 flex flex-wrap gap-2">
          {THEME_PRESETS.map((preset) => {
            const isActive = themeConfig.presetId === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => void applyPreset(preset.id)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium transition-all ${
                  isActive
                    ? 'border-white/35 bg-white/[0.12] text-white'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                }`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-white/20"
                  style={{ background: preset.previewGradient }}
                />
                <span>{preset.name}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Dependencies auto-install card */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-zinc-100">
            Движки загрузки и конвертации
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">
            {isInstallingDeps && depsInstallStage
              ? depsInstallStage
              : 'Проверка наличия FFmpeg, yt-dlp и spotdl выполняется автоматически при запуске.'}
          </div>
        </div>
        <button
          type="button"
          disabled={!backendOnline || isInstallingDeps}
          onClick={() => void installMissingDependencies(['ffmpeg', 'yt_dlp', 'spotdl'])}
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.12] disabled:opacity-50"
        >
          {isInstallingDeps ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          <span>{isInstallingDeps ? 'Установка...' : 'Установить / обновить'}</span>
        </button>
      </div>

      {/* Python Backend Download Settings */}
      <form
        onSubmit={(e) => void handleSaveBackendSettings(e)}
        className="glass-card space-y-4 rounded-2xl p-5"
      >
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-zinc-200">
            Папка сохранения музыки
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={musicDir}
              onChange={(e) => setMusicDir(e.target.value)}
              placeholder={settings.music_dir || 'Music/Soundlex'}
              className="flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
            <button
              type="button"
              onClick={() => void handleBrowseMusicDir()}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Обзор...</span>
            </button>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Все скачанные MP3 (320 kbps) сохраняются в эту папку. По умолчанию: <code>Music/Soundlex</code>.
          </p>
        </div>

        <div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Shield className="h-3.5 w-3.5 text-zinc-400" />
            HTTP / SOCKS5 Прокси
          </label>
          <input
            type="text"
            value={proxy}
            onChange={(e) => setProxy(e.target.value)}
            placeholder="http://127.0.0.1:7890 или socks5://127.0.0.1:1080"
            className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
          />
          <p className="mt-1 text-[11px] text-zinc-500">
            Автоматически пробрасывается в <code>yt-dlp</code>, <code>spotdl</code>, парсер Apple Music и загрузчик обложек.
          </p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-xs font-semibold text-zinc-200">VK Токен</label>
            <button
              type="button"
              onClick={() => setShowVkHelp((v) => !v)}
              className="text-[11px] font-medium text-sky-400 hover:underline"
            >
              {showVkHelp ? 'Скрыть инструкцию' : 'Как получить токен?'}
            </button>
          </div>
          <div className="relative">
            <input
              type={showVkToken ? 'text' : 'password'}
              value={vkToken}
              onChange={(e) => setVkToken(e.target.value)}
              placeholder="vk1.a.xxxx..."
              className="w-full rounded-xl border border-white/10 bg-black/35 py-2 pr-10 pl-3.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
            <button
              type="button"
              onClick={() => setShowVkToken((v) => !v)}
              aria-label={showVkToken ? 'Скрыть токен' : 'Показать токен'}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-white"
            >
              {showVkToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>

          <AnimatePresence>
            {showVkHelp && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-2 overflow-hidden rounded-xl border border-sky-500/20 bg-sky-500/10 p-3 text-[11px] leading-relaxed text-sky-100/90"
              >
                <p className="font-semibold text-sky-200">Как получить VK токен для аудио:</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>Авторизуйтесь в VK в браузере и получите токен приложения с доступом к разделу <code>audio</code> (например, через утилиту <code>vkpymusic</code> / Kate Mobile OAuth).</li>
                  <li>Скопируйте значение параметра <code>access_token=...</code> из адресной строки редиректа (начинается с <code>vk1.a.</code>).</li>
                  <li>Вставьте токен в поле выше и нажмите «Сохранить настройки» — токен хранится только локально в папке <code>userData/settings.json</code>.</li>
                </ol>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-xs font-semibold text-zinc-200">
              Яндекс Музыка Токен <span className="font-normal text-zinc-500">(необязательно)</span>
            </label>
            <button
              type="button"
              onClick={() => setShowYandexHelp((v) => !v)}
              className="text-[11px] font-medium text-amber-400 hover:underline"
            >
              {showYandexHelp ? 'Скрыть инструкцию' : 'Как получить токен?'}
            </button>
          </div>
          <div className="relative">
            <input
              type={showYandexToken ? 'text' : 'password'}
              value={yandexToken}
              onChange={(e) => setYandexToken(e.target.value)}
              placeholder="y0_AgAAAA... (можно вставить ссылку целиком)"
              className="w-full rounded-xl border border-white/10 bg-black/35 py-2 pr-10 pl-3.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
            <button
              type="button"
              onClick={() => setShowYandexToken((v) => !v)}
              aria-label={showYandexToken ? 'Скрыть токен' : 'Показать токен'}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-white"
            >
              {showYandexToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>

          <AnimatePresence>
            {showYandexHelp && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mt-2 overflow-hidden rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100/90"
              >
                <p className="font-semibold text-amber-200">Зачем нужен токен:</p>
                <p className="mt-0.5 text-amber-100/85">
                  Открывает оригиналы MP3 до 320 kbps, импорт «Мне нравится» (<code>yandex://likes</code>), приватные плейлисты и стабильный поиск. Публичные ссылки работают и без токена.
                </p>
                <p className="mt-2 font-semibold text-amber-200">Как получить токен (выбери любой способ):</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>
                    <strong>Через сайт (быстрее всего):</strong> открой{' '}
                    <a
                      href="https://ym-token.marshal.dev"
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-300 underline hover:text-white"
                    >
                      ym-token.marshal.dev
                    </a>{' '}
                    и войди в аккаунт Яндекса.
                  </li>
                  <li>
                    <strong>Через расширение Chrome / Яндекс.Браузера:</strong> установи{' '}
                    <a
                      href="https://chrome.google.com/webstore/detail/yandex-music-token/lcbjeookjibfhjjopieifgjnhlegmkib"
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-300 underline hover:text-white"
                    >
                      Yandex Music Token
                    </a>{' '}
                    и скопируй токен.
                  </li>
                  <li>
                    <strong>Через адресную строку:</strong> перейди по{' '}
                    <a
                      href="https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d"
                      target="_blank"
                      rel="noreferrer"
                      className="text-amber-300 underline hover:text-white"
                    >
                      OAuth-ссылке Яндекса
                    </a>{' '}
                    и вставь скопированный URL целиком — Soundlex сам вытащит <code>y0_...</code> при сохранении.
                  </li>
                </ol>
                <p className="mt-2 text-amber-100/75">
                  После вставки обязательно нажми <strong>«Сохранить настройки»</strong>. Токен хранится только локально — никому его не передавай.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={isSavingSettings || !backendOnline}
            className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
            style={{
              backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
            }}
          >
            {isSavingSettings ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>Сохранить настройки</span>
          </button>
        </div>
      </form>

      {/* Loudness Normalization (-14 LUFS) Toggle */}
      <div className="glass-card flex items-center justify-between rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
            <Headphones
              className="h-5 w-5"
              style={{ color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
            />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">
              Автоматическое выравнивание громкости (-14 LUFS)
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Выравнивает громкость тихих и громких треков по стандарту EBU R128 (макс. усиление +6 dB).
              {localTracksCount > 0 && (
                <span className="ml-1.5 text-zinc-500">
                  LUFS: {analyzedCount}/{localTracksCount}, волны: {waveformCount}/{localTracksCount}.
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={loudnessNormalization}
          aria-label="Автоматическое выравнивание громкости (-14 LUFS)"
          onClick={() => setLoudnessNormalization(!loudnessNormalization)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            loudnessNormalization ? '' : 'bg-white/15'
          }`}
          style={
            loudnessNormalization
              ? { backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
              : undefined
          }
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              loudnessNormalization ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Crossfade Duration Slider (0..12s) */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-white">
              Плавный переход между треками (Crossfade)
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Двухдековое сведение Deck A / Deck B за N секунд до конца трека (учитывает скорость Slowed / Nightcore).
            </div>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[11px] font-medium ${
              crossfadeSeconds > 0
                ? 'bg-white/[0.1] text-white'
                : 'bg-white/[0.05] text-zinc-400'
            }`}
          >
            {crossfadeSeconds === 0 ? 'Выключено' : `${crossfadeSeconds} сек`}
          </span>
        </div>

        <div className="mt-4">
          <div className="relative flex h-4 items-center">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className="ambient-transition h-full rounded-full"
                style={{
                  width: `${(crossfadeSeconds / 12) * 100}%`,
                  backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={crossfadeSeconds}
              onChange={(e) => setCrossfadeSeconds(Number(e.target.value))}
              aria-label="Плавный переход между треками (Crossfade)"
              className="sw-range absolute inset-0 h-full w-full"
            />
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-zinc-500">
            <span>0 сек</span>
            <span>4 сек</span>
            <span>8 сек</span>
            <span>12 сек</span>
          </div>
        </div>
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

      {/* Cloud API (DE) Toggle Card */}
      <div className="glass-card flex items-center justify-between gap-3 rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15">
            <Globe className="h-5 w-5 text-emerald-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">
                Облачный сервер Soundlex (Германия)
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  !cloudEnabled
                    ? 'bg-white/10 text-zinc-400'
                    : cloudHealth?.online
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {!cloudEnabled
                  ? 'Выключено'
                  : cloudHealth?.online
                    ? `Онлайн • ${cloudHealth.region || 'DE'}${cloudHealth.latencyMs ? ` • ${cloudHealth.latencyMs} мс` : ''}`
                    : 'Офлайн — локальный движок'}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Полные треки, SoundCloud/YouTube поиск, официальные клипы и тексты без VPN. При отключении используется локальный движок.
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={cloudEnabled}
          onClick={() => {
            const next = !cloudEnabled
            setCloudApiEnabled(next)
            setCloudEnabled(next)
          }}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            cloudEnabled ? 'bg-emerald-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              cloudEnabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Discord Rich Presence */}
      <div className="glass-card flex items-center justify-between gap-3 rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15">
            <MessageSquare className="h-5 w-5 text-indigo-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">
                Показывать активность в Discord
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  !discordStatus.enabled
                    ? 'bg-white/10 text-zinc-400'
                    : discordStatus.connected
                      ? 'bg-[#1DB954]/15 text-[#4ae07f]'
                      : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {!discordStatus.enabled
                  ? 'Выключено'
                  : discordStatus.connected
                    ? `Подключено • ${discordStatus.appName || 'Soundlex'}`
                    : discordStatus.lastError || 'Discord не запущен'}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Отображает текущий трек, исполнителя, обложку, режим звучания и таймер окончания.
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {discordStatus.enabled && (
            <button
              type="button"
              disabled={isSavingDiscord}
              onClick={() => void handleReconnectDiscord()}
              title="Переподключить Discord RPC и обновить название приложения"
              className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isSavingDiscord ? 'animate-spin' : ''}`} />
              <span>Обновить</span>
            </button>
          )}
          <button
            type="button"
            role="switch"
            disabled={isSavingDiscord}
            aria-checked={discordStatus.enabled}
            aria-label="Показывать активность в Discord"
            onClick={() => void handleToggleDiscord()}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
              discordStatus.enabled ? 'bg-indigo-500' : 'bg-white/15'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                discordStatus.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* App Updates Card (GitHub Releases via electron-updater) */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15">
            <RefreshCw
              className={`h-5 w-5 text-sky-400 ${
                updateStatus.state === 'checking' ? 'animate-spin' : ''
              }`}
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">Обновления приложения</span>
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                v{updateStatus.currentVersion || appInfo?.version || '0.2.0'}
              </span>
              {updateStatus.state === 'available' && (
                <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                  Доступна v{updateStatus.latestVersion}
                </span>
              )}
              {updateStatus.state === 'downloaded' && (
                <span className="rounded-full bg-[#1DB954]/20 px-2 py-0.5 text-[10px] font-medium text-[#4ae07f]">
                  Готово к установке v{updateStatus.latestVersion}
                </span>
              )}
              {updateStatus.state === 'not-available' && updateStatus.supported && (
                <span className="rounded-full bg-[#1DB954]/15 px-2 py-0.5 text-[10px] font-medium text-[#4ae07f]">
                  Актуальная версия
                </span>
              )}
              {updateStatus.state === 'downloading' && (
                <span className="rounded-full bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-200">
                  Загрузка {updateStatus.progress ?? 0}%
                </span>
              )}
              {updateStatus.state === 'error' && (
                <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-medium text-red-200">
                  Ошибка
                </span>
              )}
            </div>
            <div className="mt-0.5 text-xs text-zinc-400">
              {updateStatus.state === 'error' && updateStatus.error
                ? updateStatus.error
                : updateStatus.state === 'available'
                  ? `Найдена новая версия Soundlex v${updateStatus.latestVersion} на GitHub Releases.`
                  : updateStatus.state === 'downloaded'
                    ? 'Нажмите «Перезапустить и установить» — все треки и настройки сохранятся.'
                    : 'Автоматическая проверка обновлений через GitHub Releases при запуске.'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {updateStatus.state === 'available' ? (
            <button
              type="button"
              onClick={() => void window.api.updater.download()}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-400 px-3.5 py-1.5 text-[11px] font-semibold text-black transition-colors hover:bg-sky-300"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Скачать v{updateStatus.latestVersion}</span>
            </button>
          ) : updateStatus.state === 'downloaded' ? (
            <button
              type="button"
              onClick={() => void window.api.updater.install()}
              className="ambient-transition flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-semibold text-black transition-transform hover:scale-[1.03]"
              style={{
                backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Перезапустить и установить</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
              onClick={() => void handleCheckUpdates()}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.12] disabled:opacity-50"
            >
              {updateStatus.state === 'checking' || updateStatus.state === 'downloading' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>
                {updateStatus.state === 'checking'
                  ? 'Проверка...'
                  : updateStatus.state === 'downloading'
                    ? `${updateStatus.progress ?? 0}%`
                    : 'Проверить обновления'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Background Auto-Update Toggle */}
      <div className="glass-card flex items-center justify-between rounded-2xl p-5">
        <div>
          <div className="text-sm font-semibold text-white">Автообновление в фоне</div>
          <div className="mt-0.5 text-xs text-zinc-400">
            Автоматически скачивать новые версии через Cloud DE и устанавливать при выходе.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={sysSettings.autoUpdateEnabled}
          aria-label="Автообновление в фоне"
          onClick={() => void updateSysSetting({ autoUpdateEnabled: !sysSettings.autoUpdateEnabled })}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            sysSettings.autoUpdateEnabled ? 'bg-emerald-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              sysSettings.autoUpdateEnabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Taskbar Mini-Widget Toggle */}
      <div className="glass-card flex items-center justify-between rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
            <PanelBottom className="h-5 w-5 text-sky-400" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">Мини-виджет в панели задач</div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Компактная капсула управления в трее. Автоматически скрывается вместе с панелью задач Windows.
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={widgetEnabled}
          aria-label="Мини-виджет в панели задач"
          onClick={() => {
            const next = !widgetEnabled
            setWidgetEnabled(next)
            void window.api.widget.setEnabled(next)
          }}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            widgetEnabled ? 'bg-sky-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              widgetEnabled ? 'translate-x-5' : 'translate-x-0'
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
            {appInfo?.dbPath ?? 'userData/soundlex.db'}
          </div>
          <div className="mt-2 flex items-center gap-3 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <HardDrive className="h-3 w-3" />
              Таблицы: tracks, playlists, playlist_tracks, play_history
            </span>
            {appInfo?.version && <span>v{appInfo.version}</span>}
          </div>
        </div>
      </div>

      {/* OBS Now Playing Overlay */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
            <Radio className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white">OBS-виджет «Сейчас играет»</div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Прозрачный Browser Source для OBS Studio / Streamlabs с обновлением в реальном времени.
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(['glass', 'minimal', 'compact'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setObsTheme(t)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                    obsTheme === t
                      ? 'border-violet-400/50 bg-violet-500/20 text-white'
                      : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t === 'glass' ? 'Стекло' : t === 'minimal' ? 'Минимал' : 'Компакт'}
                </button>
              ))}
              <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={obsHidePaused}
                  onChange={(e) => setObsHidePaused(e.target.checked)}
                  className="accent-violet-500"
                />
                <span>Скрывать на паузе</span>
              </label>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <div className="min-w-0 flex-1 truncate rounded-lg bg-black/40 px-3 py-2 font-mono text-[11px] text-zinc-200">
                {obsOverlayUrl}
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(obsOverlayUrl)
                  showToast('Ссылка для OBS скопирована', 'success')
                }}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.12]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Копировать</span>
              </button>
              <button
                type="button"
                onClick={() => void window.api.system.openExternal(obsOverlayUrl)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-white/[0.12]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Открыть</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Autostart & Game Hotkeys */}
      <div className="glass-card space-y-3.5 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-3.5 py-2.5">
          <div>
            <div className="text-xs font-medium text-zinc-100">Режим быстродействия</div>
            <div className="text-[11px] text-zinc-500">
              Отключает размытие, анимации фона и лишние эффекты для плавной работы на слабых ПК.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={document.documentElement.dataset.perf === 'true'}
            onClick={(e) => {
              const next = document.documentElement.dataset.perf !== 'true'
              if (next) document.documentElement.dataset.perf = 'true'
              else delete document.documentElement.dataset.perf
              try {
                localStorage.setItem('soundlex.perfMode', next ? '1' : '0')
              } catch {
                // Ignore
              }
              e.currentTarget.setAttribute('aria-checked', String(next))
              e.currentTarget.classList.toggle('bg-emerald-500', next)
              e.currentTarget.classList.toggle('bg-white/15', !next)
              const dot = e.currentTarget.firstElementChild as HTMLElement | null
              if (dot) {
                dot.classList.toggle('translate-x-4', next)
                dot.classList.toggle('translate-x-0', !next)
              }
            }}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              document.documentElement.dataset.perf === 'true' ? 'bg-emerald-500' : 'bg-white/15'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                document.documentElement.dataset.perf === 'true' ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
            <Power className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">Автозапуск и игровые хоткеи</div>
            <div className="mt-0.5 text-xs text-zinc-400">
              Запуск Soundlex вместе с Windows и управление музыкой поверх любых окон и игр.
            </div>
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-zinc-100">Запускать вместе с Windows</div>
              <div className="text-[11px] text-zinc-500">Работает в установленной версии приложения.</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sysSettings.autostartEnabled}
              onClick={() => void updateSysSetting({ autostartEnabled: !sysSettings.autostartEnabled })}
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                sysSettings.autostartEnabled ? 'bg-emerald-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  sysSettings.autostartEnabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-zinc-100">Запускать свёрнутым в трей</div>
              <div className="text-[11px] text-zinc-500">Не открывать главное окно при входе в систему (--hidden).</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sysSettings.autostartHidden}
              onClick={() => void updateSysSetting({ autostartHidden: !sysSettings.autostartHidden })}
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                sysSettings.autostartHidden ? 'bg-emerald-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  sysSettings.autostartHidden ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-zinc-100">Глобальные игровые хоткеи</div>
              <div className="text-[11px] text-zinc-500">Ctrl+Alt+Space / ← / → / L / R поверх любых окон.</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sysSettings.gameHotkeysEnabled}
              onClick={() => void updateSysSetting({ gameHotkeysEnabled: !sysSettings.gameHotkeysEnabled })}
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                sysSettings.gameHotkeysEnabled ? 'bg-emerald-500' : 'bg-white/15'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  sysSettings.gameHotkeysEnabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Interface Language */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-white">
          <Globe className="h-4 w-4 text-sky-300" />
          {t.languageTitle}
        </div>
        <p className="mb-3 text-xs text-zinc-400">{t.languageDesc}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setLang('ru')}
            className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
              lang === 'ru'
                ? 'border-white/35 bg-white/[0.16] text-white'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Русский (RU)
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
              lang === 'en'
                ? 'border-white/35 bg-white/[0.16] text-white'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            English (EN)
          </button>
        </div>
      </div>

      {/* Backup & Playlist Import */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <Upload className="h-4 w-4 text-emerald-300" />
          Бэкап и импорт плейлистов
        </div>
        <p className="mb-3 text-xs text-zinc-400">
          Экспортируйте любой плейлист в формате <span className="font-mono text-zinc-200">.json</span> или <span className="font-mono text-zinc-200">.m3u</span> прямо на странице плейлиста, либо восстановите сохранённый список здесь.
        </p>
        <input
          ref={backupInputRef}
          type="file"
          accept=".json,.m3u,.m3u8"
          className="hidden"
          onChange={(e) => void handleImportBackupFile(e)}
        />
        <button
          type="button"
          disabled={importingBackup}
          onClick={() => backupInputRef.current?.click()}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:opacity-50"
        >
          {importingBackup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          <span>{importingBackup ? 'Импортируем…' : 'Импортировать плейлист (.json / .m3u)'}</span>
        </button>
      </div>

      {/* Diagnostics & Support */}
      <div className="glass-card rounded-2xl p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <Shield className="h-4 w-4 text-violet-300" />
          Диагностика и поддержка
        </div>
        <p className="mb-3 text-xs text-zinc-400">
          Скопируйте сводку состояния приложения (версия, экран, статус Cloud DE и локального бэкенда без токенов и паролей) или повторно откройте мастер первого запуска.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={copyingDiag}
            onClick={() => void handleCopyDiagnostics()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:opacity-50"
          >
            {copyingDiag ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copyingDiag ? 'Собираем…' : 'Скопировать диагностику'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('soundlex:open-onboarding'))}
            className="inline-flex items-center gap-2 rounded-xl border border-violet-400/25 bg-violet-500/12 px-4 py-2 text-xs font-semibold text-violet-100 transition-colors hover:bg-violet-500/22"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Мастер первого запуска</span>
          </button>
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
            <span>Ambient Screensaver (глобальная)</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Alt + S
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>Пауза / Плей (глобальная)</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Ctrl+Alt+Space
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>Пред. / След. трек (глобальная)</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Ctrl+Alt+← / →
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>В избранное (глобальная)</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Ctrl+Alt+L
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2">
            <span>Slowed + Reverb (глобальная)</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Ctrl+Alt+R
            </kbd>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 sm:col-span-2">
            <span>Выйти из Ambient Screensaver</span>
            <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
              Esc
            </kbd>
          </div>
        </div>
      </div>

      {/* About / Authorship */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div>
          <div className="text-xs font-semibold text-white">Soundlex • Сделано Wearlex</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">
            © 2026 Wearlex. Все права защищены.
          </div>
        </div>
        <a
          href="https://github.com/Wearlexx/Soundlex"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.1] hover:text-white"
        >
          <span>GitHub</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  )
}

function sanitizeFileName(name: string): string {
  return (name || 'playlist').replace(/[<>:"/\\|?*]+/g, '_').trim().slice(0, 64) || 'playlist'
}

function triggerTextDownload(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function exportPlaylistAsJson(name: string, items: Track[]): void {
  const payload = {
    app: 'Soundlex',
    version: 1,
    name,
    exportedAt: new Date().toISOString(),
    tracks: items.map((t) => ({
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: t.duration,
      source_url: t.source_url ?? null,
      file_path: t.file_path ?? null
    }))
  }
  triggerTextDownload(
    JSON.stringify(payload, null, 2),
    `${sanitizeFileName(name)}.json`,
    'application/json;charset=utf-8'
  )
}

function exportPlaylistAsM3u(name: string, items: Track[]): void {
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`]
  for (const t of items) {
    const dur = Math.round(Number(t.duration) || -1)
    lines.push(`#EXTINF:${dur},${t.artist || 'Unknown Artist'} - ${t.title || 'Untitled'}`)
    lines.push(t.file_path || t.source_url || `${t.artist} - ${t.title}`)
  }
  triggerTextDownload(
    lines.join('\r\n'),
    `${sanitizeFileName(name)}.m3u`,
    'audio/x-mpegurl;charset=utf-8'
  )
}

export function MainContent(): React.JSX.Element {
  const activeView = useAppStore((s) => s.activeView)
  const tracks = useAppStore((s) => s.tracks)
  const playlists = useAppStore((s) => s.playlists)
  const playlistTracks = useAppStore((s) => s.playlistTracks)
  const smartPlaylistTracks = useAppStore((s) => s.smartPlaylistTracks)
  const selectedPlaylistId = useAppStore((s) => s.selectedPlaylistId)
  const selectedArtist = useAppStore((s) => s.selectedArtist)
  const selectedAlbum = useAppStore((s) => s.selectedAlbum)
  const selectedSmartPlaylist = useAppStore((s) => s.selectedSmartPlaylist)
  const openArtist = useAppStore((s) => s.openArtist)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const searchQuery = useAppStore((s) => s.searchQuery)
  const importFiles = useAppStore((s) => s.importFiles)
  const importFolder = useAppStore((s) => s.importFolder)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setPlaylistAutoSync = useAppStore((s) => s.setPlaylistAutoSync)
  const reorderPlaylistTracks = useAppStore((s) => s.reorderPlaylistTracks)
  const showToast = useAppStore((s) => s.showToast)

  const [playlistSearch, setPlaylistSearch] = useState('')
  const [playlistSort, setPlaylistSort] = useState<
    'custom' | 'artist_asc' | 'artist_desc' | 'title_asc'
  >('custom')
  const [reversedViews, setReversedViews] = useState<Record<string, boolean>>({})
  const initialPlaylistOrdersRef = useRef<Record<number, number[]>>({})

  const toggleReverseView = (key: string): void => {
    setReversedViews((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const resetReverseView = (key: string): void => {
    setReversedViews((prev) => ({ ...prev, [key]: false }))
  }

  const shuffleTrackList = (items: Track[]): Track[] => {
    const copy = items.slice()
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    return copy
  }

  const handlePlayShuffled = (items: Track[], contextLabel: string): void => {
    if (items.length === 0) return
    playQueue(shuffleTrackList(items), 0, contextLabel)
  }

  useEffect(() => {
    setPlaylistSearch('')
    setPlaylistSort('custom')
  }, [selectedPlaylistId])

  useEffect(() => {
    if (
      selectedPlaylistId !== null &&
      playlistTracks.length > 0 &&
      !initialPlaylistOrdersRef.current[selectedPlaylistId]
    ) {
      initialPlaylistOrdersRef.current[selectedPlaylistId] = playlistTracks.map((t) => t.id)
    }
  }, [selectedPlaylistId, playlistTracks])

  const hasPlaylistOrderChanged = useMemo(() => {
    if (selectedPlaylistId === null || playlistTracks.length < 2) return false
    const initial = initialPlaylistOrdersRef.current[selectedPlaylistId]
    if (!initial || initial.length === 0) return false
    const currentSet = new Set(playlistTracks.map((t) => t.id))
    const initialFiltered = initial.filter((id) => currentSet.has(id))
    for (let i = 0; i < initialFiltered.length; i += 1) {
      if (playlistTracks[i]?.id !== initialFiltered[i]) return true
    }
    return false
  }, [selectedPlaylistId, playlistTracks])

  const canRestorePlaylistOrder = playlistSort !== 'custom' || hasPlaylistOrderChanged

  const handleRestorePlaylistOrder = async (): Promise<void> => {
    setPlaylistSort('custom')
    if (!selectedPlaylist || playlistTracks.length < 2) return
    const initialIds = initialPlaylistOrdersRef.current[selectedPlaylist.id]
    if (initialIds && initialIds.length > 0) {
      const currentIds = playlistTracks.map((t) => t.id)
      const currentSet = new Set(currentIds)
      const restored = initialIds.filter((id) => currentSet.has(id))
      const restoredSet = new Set(restored)
      for (const id of currentIds) {
        if (!restoredSet.has(id)) restored.push(id)
      }
      const differs = restored.some((id, idx) => currentIds[idx] !== id)
      if (differs) {
        await reorderPlaylistTracks(selectedPlaylist.id, restored)
      }
    }
    showToast('Изначальный порядок восстановлен', 'success')
  }

  const displayedPlaylistTracks = useMemo(() => {
    const q = (playlistSearch.trim() || searchQuery.trim()).toLowerCase()
    let list = q
      ? playlistTracks.filter(
          (tr) =>
            (tr.title || '').toLowerCase().includes(q) ||
            (tr.artist || '').toLowerCase().includes(q) ||
            (tr.album || '').toLowerCase().includes(q)
        )
      : playlistTracks.slice()

    if (playlistSort === 'artist_asc') {
      list.sort(
        (a, b) =>
          (a.artist || '').localeCompare(b.artist || '', 'ru', { sensitivity: 'base' }) ||
          (a.title || '').localeCompare(b.title || '', 'ru', { sensitivity: 'base' })
      )
    } else if (playlistSort === 'artist_desc') {
      list.sort(
        (a, b) =>
          (b.artist || '').localeCompare(a.artist || '', 'ru', { sensitivity: 'base' }) ||
          (a.title || '').localeCompare(b.title || '', 'ru', { sensitivity: 'base' })
      )
    } else if (playlistSort === 'title_asc') {
      list.sort((a, b) =>
        (a.title || '').localeCompare(b.title || '', 'ru', { sensitivity: 'base' })
      )
    }
    return list
  }, [playlistTracks, playlistSearch, searchQuery, playlistSort])

  const handleReversePlaylistOrder = async (): Promise<void> => {
    if (!selectedPlaylist || playlistTracks.length < 2) return
    const reversedIds = [...playlistTracks].reverse().map((t) => t.id)
    await reorderPlaylistTracks(selectedPlaylist.id, reversedIds)
    setPlaylistSort('custom')
    showToast('Порядок треков перевёрнут', 'success')
  }

  const handleApplySortedOrderToPlaylist = async (): Promise<void> => {
    if (
      !selectedPlaylist ||
      playlistSort === 'custom' ||
      playlistSearch.trim() ||
      displayedPlaylistTracks.length < 2
    ) {
      return
    }
    await reorderPlaylistTracks(
      selectedPlaylist.id,
      displayedPlaylistTracks.map((t) => t.id)
    )
    setPlaylistSort('custom')
    showToast('Порядок плейлиста сохранён', 'success')
  }

  const syncingPlaylistIds = useImportStore((s) => s.syncingPlaylistIds)
  const syncPlaylist = useImportStore((s) => s.syncPlaylist)
  const backendOnline = useImportStore((s) => s.backendOnline)

  const playQueue = usePlayerStore((s) => s.playQueue)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const isPlaying = usePlayerStore((s) => s.isPlaying)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const ambientColor = usePlayerStore((s) => s.ambientColor)
  const setEffectPreset = usePlayerStore((s) => s.setEffectPreset)
  const setEqPreset = usePlayerStore((s) => s.setEqPreset)
  const spatial8D = usePlayerStore((s) => s.spatial8D)
  const toggleSpatial8D = usePlayerStore((s) => s.toggleSpatial8D)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const setStudioOpen = useThemeStore((s) => s.setStudioOpen)
  const roomMode = useRoomStore((s) => s.mode)

  const favoriteTracks = tracks.filter((t) => Boolean(t.is_favorite))
  const heroCoverUrl = toMediaUrl(currentTrack?.cover_path ?? tracks[0]?.cover_path)

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? null
  const isSyncingSelected = selectedPlaylist ? Boolean(syncingPlaylistIds[selectedPlaylist.id]) : false
  const hasSyncSource = Boolean(selectedPlaylist?.source_url && selectedPlaylist.source_url.trim())
  const totalSeconds = tracks.reduce((sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0), 0)

  const formatSyncTime = (raw?: string | null): string | null => {
    if (!raw) return null
    const dt = new Date(raw)
    if (Number.isNaN(dt.getTime())) return null
    return dt.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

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

  const isFullHeightView =
    activeView === 'tracks' ||
    activeView === 'playlist' ||
    activeView === 'favorites' ||
    activeView === 'artist' ||
    activeView === 'album' ||
    activeView === 'smart-playlist' ||
    (activeView === 'room' && roomMode !== 'idle')

  const artistTracks = selectedArtist
    ? tracks.filter((t) => (t.artist || 'Unknown Artist').toLowerCase() === selectedArtist.toLowerCase())
    : []
  const artistAlbums = (() => {
    const map = new Map<string, { album: string; artist: string; coverPath: string | null; count: number }>()
    for (const t of artistTracks) {
      const alb = t.album || 'Unknown Album'
      const existing = map.get(alb.toLowerCase())
      if (existing) {
        existing.count += 1
        if (!existing.coverPath && t.cover_path) existing.coverPath = t.cover_path
      } else {
        map.set(alb.toLowerCase(), {
          album: alb,
          artist: selectedArtist || t.artist,
          coverPath: t.cover_path,
          count: 1
        })
      }
    }
    return Array.from(map.values())
  })()

  const albumTracks = selectedAlbum
    ? tracks.filter(
        (t) =>
          (t.album || 'Unknown Album').toLowerCase() === selectedAlbum.album.toLowerCase() &&
          (!selectedAlbum.artist ||
            (t.artist || 'Unknown Artist').toLowerCase() === selectedAlbum.artist.toLowerCase())
      )
    : []

  const smartMeta: Record<string, { title: string; subtitle: string; icon: typeof Clock }> = {
    recent: {
      title: 'Недавно добавленные',
      subtitle: 'Последние 50 треков в вашей медиатеке',
      icon: Clock
    },
    'most-played': {
      title: 'Часто слушаешь',
      subtitle: 'Топ треков по количеству прослушиваний и времени',
      icon: Flame
    },
    forgotten: {
      title: 'Забытые треки',
      subtitle: 'Ни разу не запускались или не звучали больше 14 дней',
      icon: History
    }
  }

  return (
    <main
      className={`relative flex-1 px-6 py-5 ${isFullHeightView ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={`${activeView}-${selectedPlaylistId ?? selectedArtist ?? selectedAlbum?.album ?? selectedSmartPlaylist ?? 'none'}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className={`relative z-10 flex flex-col ${isFullHeightView ? 'min-h-0 flex-1' : ''}`}
        >
          {activeView === 'import-url' && <ImportUrlView />}

          {activeView === 'discover' && <DiscoverView />}

          {activeView === 'room' && <ListenTogetherView />}

          {activeView === 'friends' && <ProfileFriendsView />}

          {activeView === 'wrapped' && <WrappedView />}

          {activeView === 'settings' && <SettingsView />}

          {activeView === 'home' && (
            <div className="space-y-6">
              {/* Bento Interactive Now-Playing Hero Stage */}
              <section
                className="glass-card ambient-transition relative overflow-hidden rounded-3xl p-6"
                style={{
                  background:
                    'linear-gradient(125deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.24), rgba(14, 15, 24, 0.72) 55%, rgba(139, 92, 246, 0.14))'
                }}
              >
                <div className="relative z-10 flex flex-wrap items-center justify-between gap-6">
                  <div className="flex min-w-0 flex-1 items-center gap-5">
                    {/* Glowing active cover */}
                    <div
                      className="ambient-transition hidden h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-black/40 sm:block"
                      style={{
                        boxShadow:
                          '0 14px 36px -10px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.55)'
                      }}
                    >
                      {heroCoverUrl ? (
                        <img
                          src={heroCoverUrl}
                          alt=""
                          className="h-full w-full object-cover"
                          draggable={false}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/35 to-sky-500/20">
                          <Disc3
                            className={`h-10 w-10 text-zinc-200 ${isPlaying ? 'animate-spin' : ''}`}
                            style={{ animationDuration: '8s' }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/25 px-3 py-0.5 text-[10px] font-medium tracking-wider text-zinc-300 uppercase">
                        <span
                          className={`ambient-transition h-1.5 w-1.5 rounded-full ${isPlaying ? 'animate-pulse' : ''}`}
                          style={{
                            backgroundColor:
                              'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                          }}
                        />
                        {currentTrack ? (isPlaying ? 'Сейчас играет' : 'На паузе') : 'Soundlex Studio'}
                      </div>
                      <h1 className="truncate text-2xl font-bold tracking-tight text-white sm:text-3xl">
                        {currentTrack ? currentTrack.title : 'Твоя музыка, твоя атмосфера'}
                      </h1>
                      <p className="mt-1 truncate text-xs text-zinc-300/80">
                        {currentTrack
                          ? `${currentTrack.artist} • ${currentTrack.album}`
                          : 'Перетащи аудиофайлы или папки в окно, либо нажми Ctrl+K для быстрого поиска.'}
                      </p>

                      {/* Live Audio Spectrum Visualizer */}
                      <div className="mt-3 max-w-md">
                        <LiveSpectrumBar
                          isPlaying={isPlaying}
                          ambientColor={ambientColor}
                          bars={38}
                          className="h-8"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {currentTrack ? (
                      <button
                        type="button"
                        onClick={togglePlay}
                        className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                        style={{
                          backgroundColor:
                            'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      >
                        {isPlaying ? (
                          <Pause className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current" />
                        )}
                        <span>{isPlaying ? 'Пауза' : 'Играть'}</span>
                      </button>
                    ) : (
                      tracks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => playQueue(tracks, 0, null)}
                          className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                          style={{
                            backgroundColor:
                              'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                          }}
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Слушать</span>
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      disabled={!currentTrack}
                      onClick={() => void window.api.screensaver.openWithVideo()}
                      title="Найти клип на YouTube и включить фоном в полном экране"
                      className="flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/15 px-3.5 py-2.5 text-xs font-medium text-sky-100 backdrop-blur transition-colors hover:bg-sky-500/25 disabled:opacity-45"
                    >
                      <Film className="h-3.5 w-3.5" />
                      <span>Клип</span>
                    </button>

                    <button
                      type="button"
                      disabled={!currentTrack}
                      onClick={() => void window.api.screensaver.openWithKaraoke()}
                      title="Синхронный текст песни в полном экране"
                      className="flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-3.5 py-2.5 text-xs font-medium text-violet-100 backdrop-blur transition-colors hover:bg-violet-500/25 disabled:opacity-45"
                    >
                      <Mic2 className="h-3.5 w-3.5" />
                      <span>Текст песни</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void window.api.screensaver.open()}
                      title="Ambient Screensaver (Alt+S)"
                      className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/30 px-3.5 py-2.5 text-xs font-medium text-zinc-100 backdrop-blur transition-colors hover:bg-white/10"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Ambient</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStudioOpen(true)}
                      title="Студия тем и обоев"
                      className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/30 px-3.5 py-2.5 text-xs font-medium text-zinc-100 backdrop-blur transition-colors hover:bg-white/10"
                    >
                      <Palette className="h-3.5 w-3.5" />
                      <span>Тема</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Quick Vibe Launcher */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <button
                  type="button"
                  onClick={() => setActiveView('discover')}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-emerald-400/40 hover:bg-emerald-500/15"
                >
                  <Compass className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Обзор и поиск</div>
                    <div className="truncate text-[10px] text-zinc-400">Моя волна и чарты</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setEffectPreset('slowed')}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-violet-400/40 hover:bg-violet-500/15"
                >
                  <Waves className="h-4 w-4 shrink-0 text-violet-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Slowed</div>
                    <div className="truncate text-[10px] text-zinc-400">0.85x + Reverb</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setEffectPreset('nightcore')}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-pink-400/40 hover:bg-pink-500/15"
                >
                  <Sparkles className="h-4 w-4 shrink-0 text-pink-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Nightcore</div>
                    <div className="truncate text-[10px] text-zinc-400">1.22x энергия</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={toggleSpatial8D}
                  className={`glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all ${
                    spatial8D
                      ? 'border-cyan-400/50 bg-cyan-500/20 shadow-[0_0_20px_-6px_rgba(34,211,238,0.55)]'
                      : 'hover:border-cyan-400/40 hover:bg-cyan-500/15'
                  }`}
                >
                  <Headphones className="h-4 w-4 shrink-0 text-cyan-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">8D Звук</div>
                    <div className="truncate text-[10px] text-zinc-400">
                      {spatial8D ? 'Включён' : '3D в наушниках'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setEqPreset('bass')}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-amber-400/40 hover:bg-amber-500/15"
                >
                  <Headphones className="h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Bass Boost</div>
                    <div className="truncate text-[10px] text-zinc-400">Мощный низ</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('favorites')}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-rose-400/40 hover:bg-rose-500/15"
                >
                  <Heart className="h-4 w-4 shrink-0 text-rose-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Избранное</div>
                    <div className="truncate text-[10px] text-zinc-400">{favoriteTracks.length} трек(ов)</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (tracks.length === 0) return
                    if (!shuffle) toggleShuffle()
                    playQueue(tracks, Math.floor(Math.random() * tracks.length), 'Все треки')
                  }}
                  className="glass-card group flex items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left transition-all hover:border-emerald-400/40 hover:bg-emerald-500/15"
                >
                  <Shuffle className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">Микс</div>
                    <div className="truncate text-[10px] text-zinc-400">Случайный старт</div>
                  </div>
                </button>
              </div>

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
                  <TrackTable items={tracks.slice(0, 8)} isPlaylistView={false} playlistId={null} contextLabel={null} />
                )}
              </section>
            </div>
          )}

          {activeView === 'favorites' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-5 flex shrink-0 flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-rose-500/25 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-rose-300 uppercase">
                    <Heart className="h-3 w-3 fill-current" />
                    Избранное
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">
                    Любимые треки
                  </h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {favoriteTracks.length} трек(ов) отмечено сердцем
                  </p>
                </div>
                {favoriteTracks.length > 0 && (() => {
                  const displayedFavorites = reversedViews.favorites
                    ? [...favoriteTracks].reverse()
                    : favoriteTracks
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleReverseView('favorites')}
                        title="Перевернуть порядок треков"
                        className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                          reversedViews.favorites
                            ? 'border-white/25 bg-white/[0.14] text-white'
                            : 'border-white/[0.09] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]'
                        }`}
                      >
                        <ArrowUpDown className="h-3.5 w-3.5" />
                        <span>Перевернуть</span>
                      </button>
                      {reversedViews.favorites && (
                        <button
                          type="button"
                          onClick={() => resetReverseView('favorites')}
                          title="Вернуть изначальный порядок"
                          className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Изначальный порядок</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handlePlayShuffled(displayedFavorites, 'Избранное')}
                        title="Смешать и воспроизвести"
                        className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                      >
                        <Shuffle className="h-3.5 w-3.5" />
                        <span>Смешать</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => playQueue(displayedFavorites, 0, 'Избранное')}
                        className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                        style={{
                          backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Слушать избранное</span>
                      </button>
                    </div>
                  )
                })()}
              </div>
              {favoriteTracks.length === 0 ? (
                <div className="glass-card flex flex-col items-center justify-center rounded-3xl px-8 py-14 text-center">
                  <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 ring-1 ring-rose-400/25">
                    <Heart className="h-7 w-7 text-rose-400" />
                  </div>
                  <h3 className="text-base font-semibold text-white">Пока нет любимых треков</h3>
                  <p className="mt-1.5 max-w-md text-xs text-zinc-400">
                    Нажмите на сердечко рядом с треком в медиатеке, плеере или в полноэкранной заставке.
                  </p>
                </div>
              ) : (
                <TrackTable
                  items={reversedViews.favorites ? [...favoriteTracks].reverse() : favoriteTracks}
                  isPlaylistView={false}
                  playlistId={null}
                  fullHeight
                  contextLabel="Избранное"
                />
              )}
            </div>
          )}

          {activeView === 'tracks' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-5 flex shrink-0 flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">Все треки</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {searchQuery.trim()
                      ? `Результаты поиска: «${searchQuery.trim()}» (${tracks.length})`
                      : `${tracks.length} трек(ов) в медиатеке`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {tracks.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => toggleReverseView('tracks')}
                        title="Перевернуть порядок треков"
                        className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                          reversedViews.tracks
                            ? 'border-white/25 bg-white/[0.14] text-white'
                            : 'border-white/10 bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12] hover:text-white'
                        }`}
                      >
                        <ArrowUpDown className="h-3.5 w-3.5" />
                        <span>Перевернуть</span>
                      </button>
                      {reversedViews.tracks && (
                        <button
                          type="button"
                          onClick={() => resetReverseView('tracks')}
                          title="Вернуть изначальный порядок"
                          className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Изначальный порядок</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handlePlayShuffled(
                            reversedViews.tracks ? [...tracks].reverse() : tracks,
                            'Все треки'
                          )
                        }
                        title="Смешать и воспроизвести"
                        className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] hover:text-white"
                      >
                        <Shuffle className="h-3.5 w-3.5" />
                        <span>Смешать</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const bUrl = useImportStore.getState().backendUrl
                      useAppStore.getState().showToast('AI проверяет теги и обложки...', 'info')
                      try {
                        const res = await fetch(`${bUrl}/api/tracks/ai-tags-batch?limit=25`, {
                          method: 'POST'
                        })
                        if (!res.ok) throw new Error(`HTTP ${res.status}`)
                        const data = (await res.json()) as { updated?: number; dirty_found?: number }
                        await useAppStore.getState().refreshTracks()
                        useAppStore.getState().showToast(
                          data.updated
                            ? `AI обновил ${data.updated} из ${data.dirty_found ?? data.updated} трек(ов)`
                            : 'Все треки уже аккуратно оформлены',
                          'success'
                        )
                      } catch {
                        useAppStore.getState().showToast('Бэкенд недоступен для AI-подбора тегов', 'error')
                      }
                    }}
                    title="Автоочистка мусорных названий, подбор обложек и жанров"
                    className="flex items-center gap-2 rounded-full border border-violet-400/35 bg-gradient-to-r from-violet-500/20 to-fuchsia-500/15 px-4 py-2 text-xs font-semibold text-violet-100 transition-colors hover:from-violet-500/30 hover:to-fuchsia-500/25"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    <span>AI-теги</span>
                  </button>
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
                <TrackTable
                  items={reversedViews.tracks ? [...tracks].reverse() : tracks}
                  isPlaylistView={false}
                  playlistId={null}
                  fullHeight
                  contextLabel={null}
                />
              )}
            </div>
          )}

          {activeView === 'playlist' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-5 flex shrink-0 flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-400 uppercase">
                    Плейлист
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">
                    {selectedPlaylist?.name ?? 'Плейлист'}
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                    <span>{playlistTracks.length} трек(ов)</span>
                    {hasSyncSource && selectedPlaylist?.last_synced_at && (
                      <span className="text-[11px] text-zinc-500">
                        Синхронизирован: {formatSyncTime(selectedPlaylist.last_synced_at)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {hasSyncSource && selectedPlaylist && (
                    <>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(selectedPlaylist.auto_sync)}
                        aria-label="Автообновление раз в сутки"
                        onClick={() =>
                          void setPlaylistAutoSync(
                            selectedPlaylist.id,
                            !Boolean(selectedPlaylist.auto_sync)
                          )
                        }
                        className="flex items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.08]"
                      >
                        <span>Автообновление раз в сутки</span>
                        <span
                          className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
                            selectedPlaylist.auto_sync ? '' : 'bg-white/15'
                          }`}
                          style={
                            selectedPlaylist.auto_sync
                              ? {
                                  backgroundColor:
                                    'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                                }
                              : undefined
                          }
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${
                              selectedPlaylist.auto_sync ? 'translate-x-3' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={!backendOnline || isSyncingSelected}
                        onClick={() => void syncPlaylist(selectedPlaylist.id)}
                        className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.07] px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/[0.13] disabled:opacity-55"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isSyncingSelected ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {isSyncingSelected ? 'Синхронизация...' : 'Синхронизировать сейчас'}
                        </span>
                      </button>
                    </>
                  )}

                  {playlistTracks.length > 0 && selectedPlaylist && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => exportPlaylistAsJson(selectedPlaylist.name, playlistTracks)}
                        title="Экспортировать плейлист в JSON"
                        className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-3 py-2 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-white/[0.12]"
                      >
                        <Download className="h-3 w-3" />
                        <span>JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => exportPlaylistAsM3u(selectedPlaylist.name, playlistTracks)}
                        title="Экспортировать плейлист в M3U"
                        className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-3 py-2 text-[11px] font-semibold text-zinc-200 transition-colors hover:bg-white/[0.12]"
                      >
                        <Download className="h-3 w-3" />
                        <span>M3U</span>
                      </button>
                    </div>
                  )}

                  {playlistTracks.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        playQueue(
                          displayedPlaylistTracks.length > 0 ? displayedPlaylistTracks : playlistTracks,
                          0,
                          selectedPlaylist?.name ?? 'Плейлист'
                        )
                      }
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
              </div>

              {playlistTracks.length > 0 && (
                <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={playlistSearch}
                      onChange={(e) => setPlaylistSearch(e.target.value)}
                      placeholder="Поиск в плейлисте..."
                      className="w-full rounded-full border border-white/[0.09] bg-white/[0.04] py-1.5 pr-8 pl-8 text-xs text-white placeholder-zinc-500 outline-none transition-colors focus:border-white/25 focus:bg-white/[0.07]"
                    />
                    {playlistSearch && (
                      <button
                        type="button"
                        onClick={() => setPlaylistSearch('')}
                        aria-label="Очистить поиск"
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {(playlistSearch.trim() || searchQuery.trim()) && (
                    <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-400">
                      Найдено: {displayedPlaylistTracks.length} / {playlistTracks.length}
                    </span>
                  )}

                  <select
                    value={playlistSort}
                    onChange={(e) =>
                      setPlaylistSort(
                        e.target.value as 'custom' | 'artist_asc' | 'artist_desc' | 'title_asc'
                      )
                    }
                    aria-label="Сортировка плейлиста"
                    className="rounded-full border border-white/[0.09] bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-200 outline-none transition-colors hover:border-white/20 focus:border-white/30"
                  >
                    <option value="custom">По порядку</option>
                    <option value="artist_asc">Исполнитель А–Я</option>
                    <option value="artist_desc">Исполнитель Я–А</option>
                    <option value="title_asc">Название А–Я</option>
                  </select>

                  {playlistSort !== 'custom' && !playlistSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => void handleApplySortedOrderToPlaylist()}
                      title="Сохранить текущий порядок сортировки в плейлисте"
                      className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>Сохранить порядок</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={playlistTracks.length < 2}
                    onClick={() => void handleReversePlaylistOrder()}
                    title="Перевернуть порядок треков (сверху вниз ↔ снизу вверх)"
                    className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] disabled:opacity-45"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    <span>Перевернуть</span>
                  </button>

                  <button
                    type="button"
                    disabled={playlistTracks.length < 2}
                    onClick={() =>
                      handlePlayShuffled(
                        displayedPlaylistTracks.length > 0
                          ? displayedPlaylistTracks
                          : playlistTracks,
                        selectedPlaylist?.name ?? 'Плейлист'
                      )
                    }
                    title="Смешать и воспроизвести плейлист"
                    className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] disabled:opacity-45"
                  >
                    <Shuffle className="h-3.5 w-3.5" />
                    <span>Смешать</span>
                  </button>

                  {playlistTracks.length >= 2 && (
                    <button
                      type="button"
                      disabled={!canRestorePlaylistOrder}
                      onClick={() => void handleRestorePlaylistOrder()}
                      title="Вернуть изначальный порядок треков"
                      className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12] disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Изначальный порядок</span>
                    </button>
                  )}
                </div>
              )}

              {playlistTracks.length === 0 ? (
                renderEmptyState(true)
              ) : (
                <TrackTable
                  items={displayedPlaylistTracks}
                  isPlaylistView={true}
                  playlistId={selectedPlaylistId}
                  fullHeight
                  contextLabel={selectedPlaylist?.name ?? 'Плейлист'}
                />
              )}
            </div>
          )}

          {activeView === 'artist' && selectedArtist && (
            <div className="flex min-h-0 flex-1 flex-col gap-4">
              <div className="flex shrink-0 flex-wrap items-end justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-full border border-white/15 bg-zinc-900 shadow-xl">
                    {toMediaUrl(artistTracks.find((t) => t.cover_path)?.cover_path) ? (
                      <img
                        src={toMediaUrl(artistTracks.find((t) => t.cover_path)?.cover_path) ?? ''}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/40 to-sky-500/20">
                        <Mic2 className="h-8 w-8 text-zinc-200" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setActiveView('tracks')}
                      className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 transition-colors hover:text-white"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      <span>Назад к трекам</span>
                    </button>
                    <h1 className="truncate text-2xl font-bold tracking-tight text-white">
                      {selectedArtist}
                    </h1>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {artistTracks.length} трек(ов) • {artistAlbums.length} альбом(ов) •{' '}
                      {formatTotalDuration(
                        artistTracks.reduce((s, t) => s + (Number.isFinite(t.duration) ? t.duration : 0), 0)
                      )}
                    </p>
                  </div>
                </div>
                {artistTracks.length > 0 && (() => {
                  const displayedArtistTracks = reversedViews.artist
                    ? [...artistTracks].reverse()
                    : artistTracks
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleReverseView('artist')}
                        title="Перевернуть порядок треков"
                        className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                          reversedViews.artist
                            ? 'border-white/25 bg-white/[0.14] text-white'
                            : 'border-white/[0.09] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]'
                        }`}
                      >
                        <ArrowUpDown className="h-3.5 w-3.5" />
                        <span>Перевернуть</span>
                      </button>
                      {reversedViews.artist && (
                        <button
                          type="button"
                          onClick={() => resetReverseView('artist')}
                          title="Вернуть изначальный порядок"
                          className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Изначальный порядок</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handlePlayShuffled(displayedArtistTracks, selectedArtist)}
                        title="Смешать и воспроизвести"
                        className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                      >
                        <Shuffle className="h-3.5 w-3.5" />
                        <span>Смешать</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => playQueue(displayedArtistTracks, 0, selectedArtist)}
                        className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                        style={{
                          backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Слушать</span>
                      </button>
                    </div>
                  )
                })()}
              </div>

              {artistAlbums.length > 1 && (
                <div className="flex shrink-0 gap-2.5 overflow-x-auto pb-1">
                  {artistAlbums.map((alb) => (
                    <button
                      key={alb.album}
                      type="button"
                      onClick={() => openAlbum(alb.album, alb.artist)}
                      className="glass-card flex w-44 shrink-0 items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-white/[0.08]"
                    >
                      <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                        {toMediaUrl(alb.coverPath) ? (
                          <img
                            src={toMediaUrl(alb.coverPath) ?? ''}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Disc3 className="h-4 w-4 text-zinc-400" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-white">{alb.album}</div>
                        <div className="text-[10px] text-zinc-500">{alb.count} трек(ов)</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              <TrackTable
                items={reversedViews.artist ? [...artistTracks].reverse() : artistTracks}
                isPlaylistView={false}
                playlistId={null}
                fullHeight
                contextLabel={selectedArtist}
              />
            </div>
          )}

          {activeView === 'album' && selectedAlbum && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-5 flex shrink-0 flex-wrap items-end justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-zinc-900 shadow-xl">
                    {toMediaUrl(albumTracks.find((t) => t.cover_path)?.cover_path) ? (
                      <img
                        src={toMediaUrl(albumTracks.find((t) => t.cover_path)?.cover_path) ?? ''}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-sky-600/35 to-violet-500/20">
                        <Disc3 className="h-8 w-8 text-zinc-200" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => openArtist(selectedAlbum.artist)}
                      className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 transition-colors hover:text-white"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      <span>{selectedAlbum.artist}</span>
                    </button>
                    <h1 className="truncate text-2xl font-bold tracking-tight text-white">
                      {selectedAlbum.album}
                    </h1>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Альбом • {albumTracks.length} трек(ов) •{' '}
                      {formatTotalDuration(
                        albumTracks.reduce((s, t) => s + (Number.isFinite(t.duration) ? t.duration : 0), 0)
                      )}
                    </p>
                  </div>
                </div>
                {albumTracks.length > 0 && (() => {
                  const displayedAlbumTracks = reversedViews.album
                    ? [...albumTracks].reverse()
                    : albumTracks
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleReverseView('album')}
                        title="Перевернуть порядок треков"
                        className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                          reversedViews.album
                            ? 'border-white/25 bg-white/[0.14] text-white'
                            : 'border-white/[0.09] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]'
                        }`}
                      >
                        <ArrowUpDown className="h-3.5 w-3.5" />
                        <span>Перевернуть</span>
                      </button>
                      {reversedViews.album && (
                        <button
                          type="button"
                          onClick={() => resetReverseView('album')}
                          title="Вернуть изначальный порядок"
                          className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Изначальный порядок</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handlePlayShuffled(displayedAlbumTracks, selectedAlbum.album)}
                        title="Смешать и воспроизвести"
                        className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                      >
                        <Shuffle className="h-3.5 w-3.5" />
                        <span>Смешать</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => playQueue(displayedAlbumTracks, 0, selectedAlbum.album)}
                        className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                        style={{
                          backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                        }}
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Слушать альбом</span>
                      </button>
                    </div>
                  )
                })()}
              </div>
              <TrackTable
                items={reversedViews.album ? [...albumTracks].reverse() : albumTracks}
                isPlaylistView={false}
                playlistId={null}
                fullHeight
                contextLabel={selectedAlbum.album}
              />
            </div>
          )}

          {activeView === 'smart-playlist' && selectedSmartPlaylist && (() => {
            const meta = smartMeta[selectedSmartPlaylist] ?? smartMeta.recent
            const SmartIcon = meta.icon
            return (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="mb-5 flex shrink-0 flex-wrap items-end justify-between gap-4">
                  <div>
                    <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-300 uppercase">
                      <SmartIcon className="h-3 w-3" />
                      Умная подборка
                    </div>
                    <h1 className="text-2xl font-bold tracking-tight text-white">{meta.title}</h1>
                    <p className="mt-1 text-xs text-zinc-400">
                      {meta.subtitle} • {smartPlaylistTracks.length} трек(ов)
                    </p>
                  </div>
                  {smartPlaylistTracks.length > 0 && (() => {
                    const displayedSmartTracks = reversedViews.smart
                      ? [...smartPlaylistTracks].reverse()
                      : smartPlaylistTracks
                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleReverseView('smart')}
                          title="Перевернуть порядок треков"
                          className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors ${
                            reversedViews.smart
                              ? 'border-white/25 bg-white/[0.14] text-white'
                              : 'border-white/[0.09] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]'
                          }`}
                        >
                          <ArrowUpDown className="h-3.5 w-3.5" />
                          <span>Перевернуть</span>
                        </button>
                        {reversedViews.smart && (
                          <button
                            type="button"
                            onClick={() => resetReverseView('smart')}
                            title="Вернуть изначальный порядок"
                            className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Изначальный порядок</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePlayShuffled(displayedSmartTracks, meta.title)}
                          title="Смешать и воспроизвести"
                          className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.12]"
                        >
                          <Shuffle className="h-3.5 w-3.5" />
                          <span>Смешать</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => playQueue(displayedSmartTracks, 0, meta.title)}
                          className="ambient-transition flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-black shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
                          style={{
                            backgroundColor: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                          }}
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Слушать</span>
                        </button>
                      </div>
                    )
                  })()}
                </div>
                {smartPlaylistTracks.length === 0 ? (
                  <div className="glass-card flex flex-col items-center justify-center rounded-3xl px-8 py-14 text-center">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/10">
                      <SmartIcon className="h-7 w-7 text-zinc-300" />
                    </div>
                    <h3 className="text-base font-semibold text-white">Пока пусто</h3>
                    <p className="mt-1.5 max-w-md text-xs text-zinc-400">
                      Послушайте больше музыки — подборка сформируется автоматически на основе вашей медиатеки и истории прослушиваний.
                    </p>
                  </div>
                ) : (
                  <TrackTable
                    items={reversedViews.smart ? [...smartPlaylistTracks].reverse() : smartPlaylistTracks}
                    isPlaylistView={false}
                    playlistId={null}
                    fullHeight
                    contextLabel={meta.title}
                  />
                )}
              </div>
            )
          })()}
        </motion.div>
      </AnimatePresence>
    </main>
  )
}
