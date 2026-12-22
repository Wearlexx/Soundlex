import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  BarChart3,
  Clock,
  Flame,
  FolderOpen,
  FolderPlus,
  Heart,
  History,
  Home,
  Link2,
  ListMusic,
  Loader2,
  Music2,
  Plus,
  Settings,
  Trash2
} from 'lucide-react'
import type { SmartPlaylistKind } from '@shared/types'
import { useAppStore } from '@renderer/store/useAppStore'

export function Sidebar(): React.JSX.Element {
  const activeView = useAppStore((s) => s.activeView)
  const selectedPlaylistId = useAppStore((s) => s.selectedPlaylistId)
  const selectedSmartPlaylist = useAppStore((s) => s.selectedSmartPlaylist)
  const playlists = useAppStore((s) => s.playlists)
  const tracks = useAppStore((s) => s.tracks)
  const tracksCount = tracks.length
  const favoritesCount = tracks.filter((t) => Boolean(t.is_favorite)).length
  const isImporting = useAppStore((s) => s.isImporting)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const selectPlaylist = useAppStore((s) => s.selectPlaylist)
  const openSmartPlaylist = useAppStore((s) => s.openSmartPlaylist)
  const createPlaylist = useAppStore((s) => s.createPlaylist)
  const deletePlaylist = useAppStore((s) => s.deletePlaylist)
  const importFiles = useAppStore((s) => s.importFiles)
  const importFolder = useAppStore((s) => s.importFolder)

  const smartItems: Array<{ id: SmartPlaylistKind; label: string; icon: typeof Clock }> = [
    { id: 'recent', label: 'Недавно добавленные', icon: Clock },
    { id: 'most-played', label: 'Часто слушаешь', icon: Flame },
    { id: 'forgotten', label: 'Забытые треки', icon: History }
  ]

  const [isCreating, setIsCreating] = useState(false)
  const [newPlaylistName, setNewPlaylistName] = useState('')

  const handleCreatePlaylist = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const trimmed = newPlaylistName.trim()
    if (!trimmed) return
    const created = await createPlaylist(trimmed)
    setNewPlaylistName('')
    setIsCreating(false)
    await selectPlaylist(created.id)
  }

  const navItems = [
    { id: 'home' as const, label: 'Главная', icon: Home },
    { id: 'favorites' as const, label: 'Избранное', icon: Heart, badge: favoritesCount },
    { id: 'tracks' as const, label: 'Все треки', icon: Music2, badge: tracksCount },
    { id: 'import-url' as const, label: 'Импорт по ссылке', icon: Link2 },
    { id: 'wrapped' as const, label: 'Итоги', icon: BarChart3 },
    { id: 'settings' as const, label: 'Настройки', icon: Settings }
  ]

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.06] bg-[var(--bg-sidebar)] p-3 backdrop-blur-xl">
      {/* Main Navigation */}
      <nav className="flex flex-col gap-1">
        {navItems.map((item) => {
          const isActive = activeView === item.id
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`relative flex items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors ${
                isActive ? 'text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="activeNav"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="ambient-transition absolute inset-0 rounded-xl ring-1"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.22), rgba(255, 255, 255, 0.05))',
                    borderColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.35)',
                    boxShadow: 'inset 0 0 0 1px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.28)'
                  }}
                />
              )}
              <span className="relative z-10 flex items-center gap-3">
                <Icon
                  className="ambient-transition h-4 w-4"
                  style={
                    isActive
                      ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                      : undefined
                  }
                />
                <span>{item.label}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="relative z-10 rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {item.badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Import actions */}
      <div className="mt-4 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void importFiles()}
          disabled={isImporting}
          className="ambient-transition flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold text-white shadow-lg transition-transform hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          style={{
            background:
              'linear-gradient(135deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.92), rgba(255, 85, 0, 0.85))',
            boxShadow: '0 8px 20px -6px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.38)'
          }}
        >
          {isImporting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FolderPlus className="h-3.5 w-3.5" />
          )}
          <span>{isImporting ? 'Импорт...' : 'Файлы'}</span>
        </button>

        <button
          type="button"
          onClick={() => void importFolder()}
          disabled={isImporting}
          title="Импортировать папку"
          aria-label="Импортировать папку"
          className="flex h-[36px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.05] text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white disabled:opacity-60"
        >
          <FolderOpen className="h-4 w-4" />
        </button>
      </div>

      {/* Smart Playlists */}
      <div className="mt-5 px-2">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
          Умные подборки
        </span>
      </div>
      <div className="mt-1.5 flex flex-col gap-0.5">
        {smartItems.map((item) => {
          const isActive = activeView === 'smart-playlist' && selectedSmartPlaylist === item.id
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => void openSmartPlaylist(item.id)}
              className={`relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                isActive ? 'text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="activeNav"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="ambient-transition absolute inset-0 rounded-xl"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.18), rgba(255, 255, 255, 0.04))',
                    boxShadow: 'inset 0 0 0 1px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.25)'
                  }}
                />
              )}
              <Icon
                className="relative z-10 h-3.5 w-3.5 shrink-0"
                style={
                  isActive
                    ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                    : undefined
                }
              />
              <span className="relative z-10 truncate">{item.label}</span>
            </button>
          )
        })}
      </div>

      {/* Playlists header */}
      <div className="mt-5 flex items-center justify-between px-2">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
          Плейлисты
        </span>
        <button
          type="button"
          onClick={() => setIsCreating((prev) => !prev)}
          title="Создать плейлист"
          aria-label="Создать плейлист"
          className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Inline create playlist form */}
      <AnimatePresence>
        {isCreating && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            onSubmit={(e) => void handleCreatePlaylist(e)}
            className="mt-2 overflow-hidden px-1"
          >
            <input
              type="text"
              autoFocus
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setIsCreating(false)
                  setNewPlaylistName('')
                }
              }}
              placeholder="Название плейлиста..."
              className="w-full rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
          </motion.form>
        )}
      </AnimatePresence>

      {/* Playlist list */}
      <div className="mt-2 flex-1 space-y-1 overflow-y-auto pr-1">
        {playlists.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] px-3 py-4 text-center text-xs text-zinc-500">
            Нет плейлистов. Нажмите + чтобы создать первый.
          </div>
        ) : (
          playlists.map((pl) => {
            const isActive = activeView === 'playlist' && selectedPlaylistId === pl.id
            return (
              <div
                key={pl.id}
                className={`group relative flex items-center justify-between rounded-xl px-2.5 py-2 transition-colors ${
                  isActive
                    ? 'text-white'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeNav"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="ambient-transition absolute inset-0 rounded-xl"
                    style={{
                      background:
                        'linear-gradient(90deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.18), rgba(255, 255, 255, 0.04))',
                      boxShadow: 'inset 0 0 0 1px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.25)'
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => void selectPlaylist(pl.id)}
                  className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06]">
                    <ListMusic
                      className="h-3.5 w-3.5"
                      style={
                        isActive
                          ? { color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }
                          : undefined
                      }
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">{pl.name}</div>
                    <div className="text-[10px] text-zinc-500">
                      {pl.track_count ?? 0} трек(ов)
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deletePlaylist(pl.id)
                  }}
                  title="Удалить плейлист"
                  aria-label="Удалить плейлист"
                  className="relative z-10 rounded-md p-1 text-zinc-500 opacity-0 transition-all hover:bg-red-500/20 hover:text-red-400 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })
        )}
      </div>

      {/* Subtle shortcut hint footer */}
      <div className="mt-2 flex shrink-0 items-center justify-between border-t border-white/[0.06] px-2 pt-2.5 text-[10px] text-zinc-500">
        <span>Поиск</span>
        <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-zinc-400">
          Ctrl + K
        </kbd>
      </div>
    </aside>
  )
}
