import { AnimatePresence, motion } from 'framer-motion'
import { Check, ImagePlus, Palette, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import {
  ACCENT_SWATCHES,
  THEME_PRESETS,
  useThemeStore
} from '@renderer/store/useThemeStore'
import { hexToRgb, rgbToHex } from '@renderer/utils/colorExtractor'
import { toMediaUrl } from '@renderer/utils/format'

export function ThemeStudioDrawer(): React.JSX.Element {
  const studioOpen = useThemeStore((s) => s.studioOpen)
  const setStudioOpen = useThemeStore((s) => s.setStudioOpen)
  const config = useThemeStore((s) => s.config)
  const updateTheme = useThemeStore((s) => s.updateTheme)
  const applyPreset = useThemeStore((s) => s.applyPreset)
  const selectWallpaper = useThemeStore((s) => s.selectWallpaper)
  const clearWallpaper = useThemeStore((s) => s.clearWallpaper)
  const resetTheme = useThemeStore((s) => s.resetTheme)

  const wallpaperUrl = toMediaUrl(config.wallpaperPath)

  return (
    <AnimatePresence>
      {studioOpen && (
        <>
          {/* Click-outside light scrim so live theme changes remain clearly visible */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setStudioOpen(false)}
            className="fixed inset-0 top-11 z-40 bg-black/25 backdrop-blur-[2px]"
          />

          <motion.aside
            initial={{ x: 400, opacity: 0.85 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 400, opacity: 0.85 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="fixed top-11 right-0 bottom-0 z-50 flex w-[370px] max-w-[92vw] flex-col border-l border-white/[0.12] bg-[rgba(12,13,20,0.88)] shadow-[-24px_0_64px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div
                  className="ambient-transition flex h-8 w-8 items-center justify-center rounded-xl border border-white/15"
                  style={{
                    backgroundColor: 'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.18)',
                    color: 'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                  }}
                >
                  <Palette className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">Студия тем</h2>
                  <p className="text-[11px] text-zinc-400">Обои, стекло и цветовая атмосфера</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStudioOpen(false)}
                aria-label="Закрыть студию тем"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
              {/* Theme Presets */}
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                    Пресеты тем
                  </span>
                  <span className="text-[10px] text-zinc-500">6 стилей</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {THEME_PRESETS.map((preset) => {
                    const isActive = config.presetId === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => void applyPreset(preset.id)}
                        className={`group relative overflow-hidden rounded-xl border p-2.5 text-left transition-all ${
                          isActive
                            ? 'border-white/40 ring-2 ring-white/20'
                            : 'border-white/[0.08] hover:border-white/25'
                        }`}
                      >
                        <div
                          className="mb-2 h-11 w-full rounded-lg border border-white/10 shadow-inner"
                          style={{ background: preset.previewGradient }}
                        />
                        <div className="flex items-center justify-between gap-1">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-white">
                              {preset.name}
                            </div>
                            <div className="truncate text-[10px] text-zinc-400">
                              {preset.description}
                            </div>
                          </div>
                          {isActive && (
                            <span
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-black"
                              style={{
                                backgroundColor: `rgb(${preset.defaultAccent.r}, ${preset.defaultAccent.g}, ${preset.defaultAccent.b})`
                              }}
                            >
                              <Check className="h-2.5 w-2.5 stroke-[3]" />
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </section>

              {/* Custom Wallpaper */}
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                    Свои обои
                  </span>
                  <span className="text-[10px] text-zinc-500">PNG · JPG · WEBP · GIF</span>
                </div>

                {wallpaperUrl ? (
                  <div className="relative overflow-hidden rounded-2xl border border-white/12 bg-black/30">
                    <img
                      src={wallpaperUrl}
                      alt="Обои"
                      className="h-28 w-full object-cover"
                      style={{ filter: `blur(${Math.min(config.wallpaperBlur, 12)}px)` }}
                    />
                    <div
                      className="absolute inset-0"
                      style={{ backgroundColor: `rgba(0, 0, 0, ${config.wallpaperDim / 100})` }}
                    />
                    <div className="absolute right-2.5 bottom-2.5 left-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void selectWallpaper()}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/20 bg-black/55 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>Заменить</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void clearWallpaper()}
                        title="Убрать обои"
                        aria-label="Убрать обои"
                        className="flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-red-400/30 bg-red-500/20 text-red-300 backdrop-blur-md transition-colors hover:bg-red-500/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void selectWallpaper()}
                    className="flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] px-4 py-5 text-center transition-colors hover:border-white/35 hover:bg-white/[0.06]"
                  >
                    <ImagePlus className="h-5 w-5 text-zinc-300" />
                    <span className="text-xs font-medium text-zinc-200">Выбрать свои обои</span>
                    <span className="text-[10px] text-zinc-500">
                      Поддерживаются картинки и анимированные GIF
                    </span>
                  </button>
                )}

                {wallpaperUrl && (
                  <label className="mt-3 flex cursor-pointer items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5 text-xs text-zinc-200">
                    <span>Использовать обои в заставке</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={config.applyWallpaperToScreensaver}
                      onClick={() =>
                        void updateTheme({
                          applyWallpaperToScreensaver: !config.applyWallpaperToScreensaver
                        })
                      }
                      className={`relative h-5 w-9 rounded-full transition-colors ${
                        config.applyWallpaperToScreensaver ? '' : 'bg-white/15'
                      }`}
                      style={
                        config.applyWallpaperToScreensaver
                          ? {
                              backgroundColor:
                                'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                            }
                          : undefined
                      }
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          config.applyWallpaperToScreensaver ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </label>
                )}
              </section>

              {/* Glass & Atmosphere sliders */}
              <section className="space-y-4">
                <span className="block text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Стекло и атмосфера
                </span>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-300">Размытие обоев</span>
                    <span className="font-mono text-[11px] text-zinc-400">
                      {config.wallpaperBlur} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    step={1}
                    value={config.wallpaperBlur}
                    onChange={(e) =>
                      void updateTheme({ wallpaperBlur: Number(e.target.value) })
                    }
                    className="sw-range h-1.5 w-full rounded-full bg-white/15"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-300">Затемнение фона</span>
                    <span className="font-mono text-[11px] text-zinc-400">
                      {config.wallpaperDim}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={88}
                    step={1}
                    value={config.wallpaperDim}
                    onChange={(e) =>
                      void updateTheme({ wallpaperDim: Number(e.target.value) })
                    }
                    className="sw-range h-1.5 w-full rounded-full bg-white/15"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-300">Плотность стекла</span>
                    <span className="font-mono text-[11px] text-zinc-400">
                      {config.glassOpacity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={25}
                    max={88}
                    step={1}
                    value={config.glassOpacity}
                    onChange={(e) =>
                      void updateTheme({ glassOpacity: Number(e.target.value) })
                    }
                    className="sw-range h-1.5 w-full rounded-full bg-white/15"
                  />
                </div>

                <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-zinc-200">
                    <Sparkles className="h-3.5 w-3.5 text-zinc-300" />
                    <span>Живой Aurora-фон</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.auroraMesh}
                    onClick={() => void updateTheme({ auroraMesh: !config.auroraMesh })}
                    className={`relative h-5 w-9 rounded-full transition-colors ${
                      config.auroraMesh ? '' : 'bg-white/15'
                    }`}
                    style={
                      config.auroraMesh
                        ? {
                            backgroundColor:
                              'rgb(var(--ambient-r), var(--ambient-g), var(--ambient-b))'
                          }
                        : undefined
                    }
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        config.auroraMesh ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </section>

              {/* Accent Color */}
              <section>
                <span className="mb-2.5 block text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Акцентный цвет
                </span>

                <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1">
                  <button
                    type="button"
                    onClick={() => void updateTheme({ accentMode: 'dynamic' })}
                    className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      config.accentMode === 'dynamic'
                        ? 'bg-white/[0.14] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Из обложки
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateTheme({ accentMode: 'custom' })}
                    className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      config.accentMode === 'custom'
                        ? 'bg-white/[0.14] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Свой цвет
                  </button>
                </div>

                {config.accentMode === 'custom' && (
                  <div className="space-y-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {ACCENT_SWATCHES.map((sw) => {
                        const isSelected =
                          config.customAccent.r === sw.rgb.r &&
                          config.customAccent.g === sw.rgb.g &&
                          config.customAccent.b === sw.rgb.b
                        return (
                          <button
                            key={sw.label}
                            type="button"
                            title={sw.label}
                            onClick={() => void updateTheme({ customAccent: sw.rgb })}
                            className={`h-7 w-7 rounded-full border transition-transform hover:scale-110 ${
                              isSelected ? 'scale-110 border-white ring-2 ring-white/40' : 'border-white/20'
                            }`}
                            style={{
                              backgroundColor: `rgb(${sw.rgb.r}, ${sw.rgb.g}, ${sw.rgb.b})`
                            }}
                          />
                        )
                      })}
                    </div>

                    <label className="flex items-center justify-between text-xs text-zinc-300">
                      <span>Точный оттенок</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-zinc-400 uppercase">
                          {rgbToHex(config.customAccent)}
                        </span>
                        <input
                          type="color"
                          value={rgbToHex(config.customAccent)}
                          onChange={(e) => {
                            const rgb = hexToRgb(e.target.value)
                            if (rgb) void updateTheme({ customAccent: rgb })
                          }}
                          className="h-7 w-9 cursor-pointer rounded border border-white/15 bg-transparent"
                        />
                      </div>
                    </label>
                  </div>
                )}
              </section>
            </div>

            {/* Footer */}
            <div className="shrink-0 border-t border-white/[0.08] px-5 py-3">
              <button
                type="button"
                onClick={() => void resetTheme()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.04] py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Сбросить тему по умолчанию</span>
              </button>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
