import { Copy, Minus, Palette, Search, Square, X } from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'
import { useDiscoverStore } from '@renderer/store/useDiscoverStore'
import { useThemeStore } from '@renderer/store/useThemeStore'
import { useLanguageStore, useT } from '@renderer/store/useLanguageStore'

export function TitleBar({ onOpenCommandPalette }: { onOpenCommandPalette?: () => void }): React.JSX.Element {
  const activeView = useAppStore((s) => s.activeView)
  const searchQuery = useAppStore((s) => s.searchQuery)
  const setSearchQuery = useAppStore((s) => s.setSearchQuery)
  const discoverQuery = useDiscoverStore((s) => s.query)
  const setDiscoverQuery = useDiscoverStore((s) => s.setQuery)
  const isMaximized = useAppStore((s) => s.isMaximized)
  const setIsMaximized = useAppStore((s) => s.setIsMaximized)
  const toggleStudio = useThemeStore((s) => s.toggleStudio)
  const studioOpen = useThemeStore((s) => s.studioOpen)
  const lang = useLanguageStore((s) => s.lang)
  const toggleLang = useLanguageStore((s) => s.toggleLang)
  const t = useT()

  const isDiscoverView = activeView === 'discover'
  const inputValue = isDiscoverView ? discoverQuery : searchQuery
  const handleInputChange = (val: string): void => {
    if (isDiscoverView) {
      setDiscoverQuery(val)
    } else {
      void setSearchQuery(val)
    }
  }

  const handleToggleMaximize = async (): Promise<void> => {
    const maximized = await window.api.window.toggleMaximize()
    setIsMaximized(maximized)
  }

  return (
    <header
      className="app-drag relative z-30 flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-black/25 px-3"
      onDoubleClick={handleToggleMaximize}
    >
      {/* Brand */}
      <div className="flex min-w-0 items-center gap-2.5 pl-1 lg:min-w-[160px]">
        <div className="relative flex h-6 w-6 items-center justify-center rounded-lg border border-white/15 bg-gradient-to-br from-[#0e1426] to-[#070a13] shadow-[0_0_14px_rgba(139,92,246,0.45)]">
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="slLogoGrad" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="50%" stopColor="#8B5CF6" />
                <stop offset="100%" stopColor="#1DB954" />
              </linearGradient>
            </defs>
            <rect x="3" y="6.5" width="2.4" height="7" rx="1.2" fill="url(#slLogoGrad)" />
            <rect x="6.9" y="4" width="2.4" height="11.5" rx="1.2" fill="url(#slLogoGrad)" />
            <rect x="10.8" y="4.5" width="2.4" height="15" rx="1.2" fill="url(#slLogoGrad)" />
            <rect x="14.7" y="8.5" width="2.4" height="11.5" rx="1.2" fill="url(#slLogoGrad)" />
            <rect x="18.6" y="10.5" width="2.4" height="7" rx="1.2" fill="url(#slLogoGrad)" />
          </svg>
        </div>
        <span className="hidden text-[13px] font-semibold tracking-tight text-zinc-100 md:inline">
          Sound<span className="text-[#1DB954]">lex</span>
        </span>
      </div>

      {/* Centered pill search */}
      <div className="app-no-drag flex max-w-md flex-1 items-center justify-center px-4">
        <div className="group relative w-full">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500 transition-colors group-focus-within:text-[#1DB954]" />
          <input
            type="text"
            value={inputValue}
            onChange={(e) => handleInputChange(e.target.value)}
            placeholder={
              isDiscoverView ? t.searchOnline : t.searchLocal
            }
            className="h-7 w-full rounded-full border border-white/[0.07] bg-white/[0.05] pr-16 pl-8 text-xs text-zinc-200 placeholder-zinc-500 outline-none transition-all focus:border-white/25 focus:bg-white/[0.08]"
          />
          {inputValue ? (
            <button
              type="button"
              onClick={() => handleInputChange('')}
              aria-label={t.clearSearch}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                title="Быстрый поиск и команды (Ctrl+K)"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] text-zinc-400 transition-colors hover:bg-white/[0.12] hover:text-white"
              >
                Ctrl K
              </button>
            )
          )}
        </div>
      </div>

      {/* Window controls */}
      <div className="app-no-drag flex min-w-0 items-center justify-end gap-0.5 lg:min-w-[160px]">
        <button
          type="button"
          onClick={toggleLang}
          title={lang === 'ru' ? 'Switch to English' : 'Переключить на русский'}
          className="mr-1 flex h-7 items-center rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 text-[10.5px] font-bold tracking-wide text-zinc-300 uppercase transition-colors hover:bg-white/[0.1] hover:text-white"
        >
          {lang === 'ru' ? 'RU / EN' : 'EN / RU'}
        </button>
        <button
          type="button"
          onClick={toggleStudio}
          title="Студия тем и обоев"
          aria-label="Студия тем и обоев"
          className={`mr-1 flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-all ${
            studioOpen
              ? 'border-white/25 bg-white/[0.14] text-white'
              : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white'
          }`}
          style={
            studioOpen
              ? { boxShadow: '0 0 14px rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.35)' }
              : undefined
          }
        >
          <Palette
            className="h-3.5 w-3.5"
            style={{ color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))' }}
          />
          <span className="hidden sm:inline">{t.theme}</span>
        </button>
        <button
          type="button"
          onClick={() => void window.api.window.minimize()}
          title="Свернуть"
          aria-label="Свернуть"
          className="flex h-7 w-9 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void handleToggleMaximize()}
          title={isMaximized ? 'Восстановить' : 'Развернуть'}
          aria-label={isMaximized ? 'Восстановить' : 'Развернуть'}
          className="flex h-7 w-9 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          {isMaximized ? (
            <Copy className="h-3 w-3 -scale-x-100" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void window.api.window.closeToTray()}
          title="Свернуть в трей"
          aria-label="Свернуть в трей"
          className="flex h-7 w-9 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-[#FF5500]/90 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  )
}
