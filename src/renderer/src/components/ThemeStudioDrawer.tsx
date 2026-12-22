import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ImagePlus, Palette, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import type {
  ThemeBgPattern,
  ThemeBorderStyle,
  ThemeConfig,
  ThemeCornerStyle,
  ThemeFontFamily,
  ThemeSurfaceTint
} from '@shared/types'
import {
  ACCENT_SWATCHES,
  THEME_PRESETS,
  useThemeStore
} from '@renderer/store/useThemeStore'
import { hexToRgb, rgbToHex } from '@renderer/utils/colorExtractor'
import { toMediaUrl } from '@renderer/utils/format'

interface ThemeSliderProps {
  label: string
  value: number
  min: number
  max: number
  unit: string
  onPreview: (val: number) => void
  onCommit: (val: number) => void
}

function ThemeSlider({
  label,
  value,
  min,
  max,
  unit,
  onPreview,
  onCommit
}: ThemeSliderProps): React.JSX.Element {
  const [localValue, setLocalValue] = useState(value)
  const draggingRef = useRef(false)

  useEffect(() => {
    if (!draggingRef.current) {
      setLocalValue(value)
    }
  }, [value])

  const finishDrag = (next: number): void => {
    if (!draggingRef.current) return
    draggingRef.current = false
    document.documentElement.classList.remove('theme-dragging')
    onCommit(next)
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono text-[11px] text-zinc-400">
          {localValue}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={localValue}
        onPointerDown={() => {
          draggingRef.current = true
          document.documentElement.classList.add('theme-dragging')
        }}
        onChange={(e) => {
          const next = Number(e.target.value)
          setLocalValue(next)
          onPreview(next)
        }}
        onPointerUp={(e) => finishDrag(Number(e.currentTarget.value))}
        onKeyUp={(e) => finishDrag(Number(e.currentTarget.value))}
        onBlur={(e) => finishDrag(Number(e.currentTarget.value))}
        className="sw-range h-1.5 w-full rounded-full bg-white/15"
      />
    </div>
  )
}

function SegmentedRow<T extends string>({
  label,
  options,
  value,
  onChange
}: {
  label: string
  options: Array<{ id: T; label: string }>
  value: T
  onChange: (next: T) => void
}): React.JSX.Element {
  return (
    <div>
      <span className="mb-1.5 block text-xs text-zinc-300">{label}</span>
      <div
        className="grid gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`rounded-lg px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
              value === opt.id
                ? 'bg-white/[0.16] text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const SURFACE_OPTIONS: Array<{ id: ThemeSurfaceTint; label: string }> = [
  { id: 'dark', label: 'Угольный' },
  { id: 'neutral', label: 'Графит' },
  { id: 'tinted', label: 'В тон' }
]

const BORDER_OPTIONS: Array<{ id: ThemeBorderStyle; label: string }> = [
  { id: 'subtle', label: 'Тонкие' },
  { id: 'glow', label: 'Неон' },
  { id: 'none', label: 'Нет' }
]

const CORNER_OPTIONS: Array<{ id: ThemeCornerStyle; label: string }> = [
  { id: 'sharp', label: 'Острые' },
  { id: 'rounded', label: 'Стандарт' },
  { id: 'soft', label: 'Мягкие' }
]

const PATTERN_OPTIONS: Array<{ id: ThemeBgPattern; label: string }> = [
  { id: 'none', label: 'Нет' },
  { id: 'dots', label: 'Точки' },
  { id: 'grid', label: 'Сетка' },
  { id: 'noise', label: 'Зерно' }
]

const FONT_OPTIONS: Array<{ id: ThemeFontFamily; label: string }> = [
  { id: 'system', label: 'Системный' },
  { id: 'rounded', label: 'Округлый' },
  { id: 'mono', label: 'Моно' }
]

export function ThemeStudioDrawer(): React.JSX.Element {
  const studioOpen = useThemeStore((s) => s.studioOpen)
  const setStudioOpen = useThemeStore((s) => s.setStudioOpen)
  const config = useThemeStore((s) => s.config)
  const previewThemeCss = useThemeStore((s) => s.previewThemeCss)
  const updateTheme = useThemeStore((s) => s.updateTheme)
  const applyPreset = useThemeStore((s) => s.applyPreset)
  const selectWallpaper = useThemeStore((s) => s.selectWallpaper)
  const clearWallpaper = useThemeStore((s) => s.clearWallpaper)
  const resetTheme = useThemeStore((s) => s.resetTheme)

  const appliedHex = rgbToHex(config.customAccent).toLowerCase()
  const [draftHex, setDraftHex] = useState(appliedHex)
  const colorInputRef = useRef<HTMLInputElement | null>(null)
  const updateThemeRef = useRef(updateTheme)
  updateThemeRef.current = updateTheme

  // Sync draft color when config changes externally (preset click, reset, other window)
  useEffect(() => {
    setDraftHex(appliedHex)
  }, [appliedHex])

  // Commit native <input type="color"> ONLY on native 'change' (when picker closes/confirms),
  // avoiding hundreds of global CSS/IPC updates while moving the mouse across the palette!
  useEffect(() => {
    const el = colorInputRef.current
    if (!el) return
    const handleNativeCommit = (): void => {
      const rgb = hexToRgb(el.value)
      if (rgb) {
        setDraftHex(el.value.toLowerCase())
        void updateThemeRef.current({ accentMode: 'custom', customAccent: rgb })
      }
    }
    el.addEventListener('change', handleNativeCommit)
    return () => {
      el.removeEventListener('change', handleNativeCommit)
    }
  }, [studioOpen, config.accentMode])

  const commitDraftHex = (): void => {
    const rgb = hexToRgb(draftHex)
    if (!rgb) return
    const normalized = rgbToHex(rgb).toLowerCase()
    setDraftHex(normalized)
    void updateTheme({ accentMode: 'custom', customAccent: rgb })
  }

  const normalizedDraft = (() => {
    const rgb = hexToRgb(draftHex)
    return rgb ? rgbToHex(rgb).toLowerCase() : null
  })()
  const hasPendingColor = normalizedDraft !== null && normalizedDraft !== appliedHex

  const wallpaperUrl = toMediaUrl(config.wallpaperPath)
  const darkPresets = THEME_PRESETS.filter((p) => p.category === 'dark')
  const vividPresets = THEME_PRESETS.filter((p) => p.category === 'vivid')

  const renderPresetGrid = (items: typeof THEME_PRESETS): React.JSX.Element => (
    <div className="grid grid-cols-2 gap-2.5">
      {items.map((preset) => {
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
              className="mb-2 h-10 w-full rounded-lg border border-white/10 shadow-inner"
              style={{ background: preset.previewGradient }}
            />
            <div className="flex items-center justify-between gap-1">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-white">{preset.name}</div>
                <div className="truncate text-[10px] text-zinc-400">{preset.description}</div>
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
  )

  const patchAndPreview = (patch: Partial<ThemeConfig>): void => {
    previewThemeCss(patch)
  }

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
            className="fixed top-11 right-0 bottom-0 z-50 flex w-[382px] max-w-[92vw] flex-col border-l border-white/[0.12] bg-[rgba(12,13,20,0.9)] shadow-[-24px_0_64px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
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
                  <p className="text-[11px] text-zinc-400">Обои, стекло, формы и цветовая атмосфера</p>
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
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                    Тёмные темы
                  </span>
                  <span className="text-[10px] text-zinc-500">{THEME_PRESETS.length} стилей</span>
                </div>
                {renderPresetGrid(darkPresets)}

                <div className="pt-1">
                  <span className="mb-2 block text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                    Атмосферные
                  </span>
                  {renderPresetGrid(vividPresets)}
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
                            className={`h-6.5 w-6.5 rounded-full border transition-transform hover:scale-110 ${
                              isSelected ? 'scale-110 border-white ring-2 ring-white/40' : 'border-white/20'
                            }`}
                            style={{
                              backgroundColor: `rgb(${sw.rgb.r}, ${sw.rgb.g}, ${sw.rgb.b})`
                            }}
                          />
                        )
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-2">
                        <input
                          ref={colorInputRef}
                          type="color"
                          value={normalizedDraft ?? appliedHex}
                          onChange={(e) => {
                            // Strictly local state during drag so palette never lags!
                            setDraftHex(e.target.value.toLowerCase())
                          }}
                          title="Открыть палитру (цвет применится при подтверждении)"
                          className="h-8 w-10 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-transparent"
                        />
                        <input
                          type="text"
                          value={draftHex.toUpperCase()}
                          onChange={(e) => setDraftHex(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitDraftHex()
                          }}
                          placeholder="#8B5CF6"
                          maxLength={7}
                          aria-label="HEX код цвета"
                          className="w-24 rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 uppercase outline-none focus:border-white/30"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={!normalizedDraft}
                        onClick={commitDraftHex}
                        className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-all disabled:opacity-40 ${
                          hasPendingColor
                            ? 'bg-white text-black shadow-md hover:bg-zinc-200'
                            : 'border border-white/10 bg-white/[0.07] text-zinc-200 hover:bg-white/[0.14]'
                        }`}
                      >
                        Применить
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Interface Style Controls */}
              <section className="space-y-3.5">
                <span className="block text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Стиль интерфейса
                </span>

                <SegmentedRow
                  label="Оттенок панелей"
                  options={SURFACE_OPTIONS}
                  value={config.surfaceTint ?? 'dark'}
                  onChange={(surfaceTint) => void updateTheme({ surfaceTint })}
                />

                <SegmentedRow
                  label="Границы карточек"
                  options={BORDER_OPTIONS}
                  value={config.borderStyle ?? 'subtle'}
                  onChange={(borderStyle) => void updateTheme({ borderStyle })}
                />

                <SegmentedRow
                  label="Скругление углов"
                  options={CORNER_OPTIONS}
                  value={config.cornerStyle ?? 'rounded'}
                  onChange={(cornerStyle) => void updateTheme({ cornerStyle })}
                />

                <SegmentedRow
                  label="Текстура фона"
                  options={PATTERN_OPTIONS}
                  value={config.bgPattern ?? 'none'}
                  onChange={(bgPattern) => void updateTheme({ bgPattern })}
                />

                <SegmentedRow
                  label="Шрифт интерфейса"
                  options={FONT_OPTIONS}
                  value={config.fontFamily ?? 'system'}
                  onChange={(fontFamily) => void updateTheme({ fontFamily })}
                />
              </section>

              {/* Glass & Atmosphere sliders (local preview + single commit on release) */}
              <section className="space-y-4">
                <span className="block text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Стекло и атмосфера
                </span>

                <ThemeSlider
                  label="Плотность стекла"
                  value={config.glassOpacity}
                  min={25}
                  max={88}
                  unit="%"
                  onPreview={(glassOpacity) => patchAndPreview({ glassOpacity })}
                  onCommit={(glassOpacity) => void updateTheme({ glassOpacity })}
                />

                <ThemeSlider
                  label="Размытие стекла"
                  value={config.glassBlur ?? 24}
                  min={0}
                  max={36}
                  unit=" px"
                  onPreview={(glassBlur) => patchAndPreview({ glassBlur })}
                  onCommit={(glassBlur) => void updateTheme({ glassBlur })}
                />

                <ThemeSlider
                  label="Яркость свечения"
                  value={config.glowIntensity ?? 60}
                  min={0}
                  max={100}
                  unit="%"
                  onPreview={(glowIntensity) => patchAndPreview({ glowIntensity })}
                  onCommit={(glowIntensity) => void updateTheme({ glowIntensity })}
                />

                <ThemeSlider
                  label="Размытие обоев"
                  value={config.wallpaperBlur}
                  min={0}
                  max={40}
                  unit=" px"
                  onPreview={(wallpaperBlur) => patchAndPreview({ wallpaperBlur })}
                  onCommit={(wallpaperBlur) => void updateTheme({ wallpaperBlur })}
                />

                <ThemeSlider
                  label="Затемнение фона"
                  value={config.wallpaperDim}
                  min={15}
                  max={88}
                  unit="%"
                  onPreview={(wallpaperDim) => patchAndPreview({ wallpaperDim })}
                  onCommit={(wallpaperDim) => void updateTheme({ wallpaperDim })}
                />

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
