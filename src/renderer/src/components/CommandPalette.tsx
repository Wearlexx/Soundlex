import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BarChart3,
  Disc3,
  Film,
  FolderPlus,
  Headphones,
  Heart,
  ListMusic,
  Mic2,
  Palette,
  Play,
  Search,
  Shuffle,
  Sparkles,
  Waves
} from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'
import { usePlayerStore } from '@renderer/store/usePlayerStore'
import { THEME_PRESETS, useThemeStore } from '@renderer/store/useThemeStore'
import { toMediaUrl } from '@renderer/utils/format'

interface CommandItem {
  id: string
  group: string
  title: string
  subtitle?: string
  cover?: string | null
  icon: React.ReactNode
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onOpenQueue?: () => void
}

export function CommandPalette({
  open,
  onClose,
  onOpenQueue
}: CommandPaletteProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const tracks = useAppStore((s) => s.tracks)
  const playlists = useAppStore((s) => s.playlists)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const selectPlaylist = useAppStore((s) => s.selectPlaylist)
  const importFiles = useAppStore((s) => s.importFiles)

  const playTrack = usePlayerStore((s) => s.playTrack)
  const playQueue = usePlayerStore((s) => s.playQueue)
  const setEffectPreset = usePlayerStore((s) => s.setEffectPreset)
  const spatial8D = usePlayerStore((s) => s.spatial8D)
  const toggleSpatial8D = usePlayerStore((s) => s.toggleSpatial8D)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const shuffle = usePlayerStore((s) => s.shuffle)

  const setStudioOpen = useThemeStore((s) => s.setStudioOpen)
  const applyPreset = useThemeStore((s) => s.applyPreset)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'act-video',
        group: 'Действия',
        title: 'Клип на YouTube в полном экране',
        subtitle: 'Найти клип к текущему треку и включить фоном',
        icon: <Film className="h-4 w-4 text-sky-400" />,
        run: () => void window.api.screensaver.openWithVideo()
      },
      {
        id: 'act-karaoke',
        group: 'Действия',
        title: 'Караоке — синхронный текст песни',
        subtitle: 'Вывод текста в такт песне в полном экране (L)',
        icon: <Mic2 className="h-4 w-4 text-violet-400" />,
        run: () => void window.api.screensaver.openWithKaraoke()
      },
      {
        id: 'act-ambient',
        group: 'Действия',
        title: 'Открыть Ambient Screensaver',
        subtitle: 'Полноэкранный режим (Alt+S)',
        icon: <Sparkles className="h-4 w-4 text-violet-400" />,
        run: () => void window.api.screensaver.open()
      },
      {
        id: 'act-theme',
        group: 'Действия',
        title: 'Открыть студию тем и обоев',
        subtitle: 'Пресеты, свои обои, стекло и акцентный цвет',
        icon: <Palette className="h-4 w-4 text-pink-400" />,
        run: () => setStudioOpen(true)
      },
      {
        id: 'act-queue',
        group: 'Действия',
        title: 'Открыть очередь воспроизведения',
        subtitle: 'Управление порядком треков',
        icon: <ListMusic className="h-4 w-4 text-cyan-400" />,
        run: () => onOpenQueue?.()
      },
      {
        id: 'act-8d',
        group: 'Звуковой режим',
        title: spatial8D ? 'Выключить 8D Spatial Audio' : 'Включить 8D Spatial Audio',
        subtitle: 'Плавное объёмное вращение звука в наушниках',
        icon: <Headphones className="h-4 w-4 text-emerald-400" />,
        run: () => toggleSpatial8D()
      },
      {
        id: 'act-favs',
        group: 'Действия',
        title: 'Перейти в Избранное',
        subtitle: 'Все понравившиеся треки',
        icon: <Heart className="h-4 w-4 text-rose-400" />,
        run: () => setActiveView('favorites')
      },
      {
        id: 'act-wrapped',
        group: 'Действия',
        title: 'Открыть Итоги (статистика)',
        subtitle: 'Личная аналитика прослушиваний',
        icon: <BarChart3 className="h-4 w-4 text-emerald-400" />,
        run: () => setActiveView('wrapped')
      },
      {
        id: 'act-shuffle',
        group: 'Действия',
        title: 'Перемешать всю медиатеку',
        subtitle: `${tracks.length} трек(ов)`,
        icon: <Shuffle className="h-4 w-4 text-amber-400" />,
        run: () => {
          if (tracks.length === 0) return
          if (!shuffle) toggleShuffle()
          const idx = Math.floor(Math.random() * tracks.length)
          playQueue(tracks, idx, 'Все треки')
        }
      },
      {
        id: 'act-import',
        group: 'Действия',
        title: 'Импортировать аудиофайлы',
        subtitle: 'MP3, FLAC, WAV, M4A, OGG',
        icon: <FolderPlus className="h-4 w-4 text-zinc-300" />,
        run: () => void importFiles()
      },
      {
        id: 'fx-normal',
        group: 'Звуковой режим',
        title: 'Normal (1.0x)',
        subtitle: 'Оригинальное звучание',
        icon: <Waves className="h-4 w-4 text-zinc-300" />,
        run: () => setEffectPreset('normal')
      },
      {
        id: 'fx-slowed',
        group: 'Звуковой режим',
        title: 'Slowed + Reverb (0.85x)',
        subtitle: 'Атмосферное замедление с глубоким эхом',
        icon: <Waves className="h-4 w-4 text-violet-400" />,
        run: () => setEffectPreset('slowed')
      },
      {
        id: 'fx-nightcore',
        group: 'Звуковой режим',
        title: 'Nightcore (1.22x)',
        subtitle: 'Ускорение с повышенным тоном',
        icon: <Waves className="h-4 w-4 text-pink-400" />,
        run: () => setEffectPreset('nightcore')
      }
    ]

    for (const preset of THEME_PRESETS) {
      list.push({
        id: `theme-${preset.id}`,
        group: 'Темы',
        title: `Тема: ${preset.name}`,
        subtitle: preset.description,
        icon: (
          <span
            className="h-4 w-4 rounded-full border border-white/25"
            style={{ background: preset.previewGradient }}
          />
        ),
        run: () => void applyPreset(preset.id)
      })
    }

    for (const pl of playlists) {
      list.push({
        id: `pl-${pl.id}`,
        group: 'Плейлисты',
        title: pl.name,
        subtitle: `${pl.track_count ?? 0} трек(ов)`,
        icon: <ListMusic className="h-4 w-4 text-zinc-300" />,
        run: () => void selectPlaylist(pl.id)
      })
    }

    for (const tr of tracks) {
      list.push({
        id: `tr-${tr.id}`,
        group: 'Треки',
        title: tr.title,
        subtitle: tr.artist,
        cover: toMediaUrl(tr.cover_path),
        icon: <Disc3 className="h-4 w-4 text-zinc-400" />,
        run: () => playTrack(tr, tracks)
      })
    }

    const q = query.trim().toLowerCase()
    if (!q) {
      return list.slice(0, 18)
    }
    return list
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          (item.subtitle?.toLowerCase().includes(q) ?? false) ||
          item.group.toLowerCase().includes(q)
      )
      .slice(0, 24)
  }, [
    query,
    tracks,
    playlists,
    shuffle,
    spatial8D,
    setStudioOpen,
    onOpenQueue,
    toggleSpatial8D,
    setActiveView,
    toggleShuffle,
    playQueue,
    importFiles,
    setEffectPreset,
    applyPreset,
    selectPlaylist,
    playTrack
  ])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex((i) => Math.min(items.length - 1, i + 1))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex((i) => Math.max(0, i - 1))
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault()
        items[activeIndex].run()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, items, activeIndex, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 pt-[12vh] backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-[560px] max-w-[92vw] overflow-hidden rounded-2xl border border-white/[0.14] bg-[rgba(14,15,24,0.92)] shadow-[0_28px_80px_rgba(0,0,0,0.75)] backdrop-blur-2xl"
          >
            {/* Search input */}
            <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3.5">
              <Search className="h-4 w-4 shrink-0 text-zinc-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск треков, плейлистов, тем и команд..."
                className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
              />
              <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                Esc
              </kbd>
            </div>

            {/* Results */}
            <div className="max-h-[380px] overflow-y-auto p-2">
              {items.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  Ничего не найдено по запросу «{query}»
                </div>
              ) : (
                items.map((item, idx) => {
                  const selected = idx === activeIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        item.run()
                        onClose()
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        selected ? 'bg-white/[0.12] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-white/[0.05]">
                        {item.cover ? (
                          <img
                            src={item.cover}
                            alt=""
                            className="h-full w-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          item.icon
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-white">{item.title}</div>
                        {item.subtitle && (
                          <div className="truncate text-[11px] text-zinc-400">{item.subtitle}</div>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-zinc-400">
                        {item.group}
                      </span>
                      {selected && item.group === 'Треки' && (
                        <Play className="h-3.5 w-3.5 shrink-0 fill-current text-white" />
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
