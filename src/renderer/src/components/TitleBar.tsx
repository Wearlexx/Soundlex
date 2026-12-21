import { AudioWaveform, Copy, Minus, Search, Square, X } from 'lucide-react'
import { useAppStore } from '@renderer/store/useAppStore'

export function TitleBar(): React.JSX.Element {
  const searchQuery = useAppStore((s) => s.searchQuery)
  const setSearchQuery = useAppStore((s) => s.setSearchQuery)
  const isMaximized = useAppStore((s) => s.isMaximized)
  const setIsMaximized = useAppStore((s) => s.setIsMaximized)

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
      <div className="flex min-w-[160px] items-center gap-2.5 pl-1">
        <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-[#FF5500] to-[#1DB954] shadow-sm shadow-[#FF5500]/20">
          <AudioWaveform className="h-3.5 w-3.5 text-black" strokeWidth={2.5} />
        </div>
        <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
          Sound<span className="text-[#1DB954]">Wave</span>
        </span>
      </div>

      {/* Centered pill search */}
      <div className="app-no-drag flex max-w-md flex-1 items-center justify-center px-4">
        <div className="group relative w-full">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500 transition-colors group-focus-within:text-[#1DB954]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              void setSearchQuery(e.target.value)
            }}
            placeholder="Поиск треков, исполнителей, альбомов..."
            className="h-7 w-full rounded-full border border-white/[0.07] bg-white/[0.05] pr-3 pl-8 text-xs text-zinc-200 placeholder-zinc-500 outline-none transition-all focus:border-[#1DB954]/50 focus:bg-white/[0.08]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                void setSearchQuery('')
              }}
              aria-label="Очистить поиск"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Window controls */}
      <div className="app-no-drag flex min-w-[160px] items-center justify-end gap-0.5">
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
