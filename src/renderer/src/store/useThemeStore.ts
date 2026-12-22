import { create } from 'zustand'
import type {
  ThemeConfig,
  ThemeFontFamily,
  ThemePresetId
} from '@shared/types'
import { setAmbientAccentOverride, type RgbColor } from '@renderer/utils/colorExtractor'

export interface ThemePresetDefinition {
  id: ThemePresetId
  name: string
  description: string
  category: 'dark' | 'vivid'
  gradient: string
  previewGradient: string
  defaultAccent: RgbColor
  auroraColors: [string, string, string]
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  // Dark themes
  {
    id: 'obsidian',
    name: 'Obsidian',
    description: 'Глубокий графит',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #0b0c12 0%, #090a0f 55%, #11131d 100%)',
    previewGradient: 'linear-gradient(135deg, #1b1e2e 0%, #0b0c12 60%, #1db954 140%)',
    defaultAccent: { r: 29, g: 185, b: 84 },
    auroraColors: ['rgba(29, 185, 84, 0.24)', 'rgba(139, 92, 246, 0.2)', 'rgba(56, 189, 248, 0.14)']
  },
  {
    id: 'amoled',
    name: 'AMOLED Black',
    description: 'Чистый чёрный',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #000000 0%, #020203 60%, #060608 100%)',
    previewGradient: 'linear-gradient(135deg, #000000 0%, #09090b 65%, #3f3f46 140%)',
    defaultAccent: { r: 228, g: 228, b: 231 },
    auroraColors: ['rgba(161, 161, 170, 0.08)', 'rgba(82, 82, 91, 0.06)', 'rgba(255, 255, 255, 0.04)']
  },
  {
    id: 'midnight-gold',
    name: 'Midnight Gold',
    description: 'Ночь и золото',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #09080c 0%, #0e0b09 55%, #16120a 100%)',
    previewGradient: 'linear-gradient(135deg, #0f0d12 0%, #2a2010 60%, #f5c542 125%)',
    defaultAccent: { r: 245, g: 197, b: 66 },
    auroraColors: ['rgba(245, 197, 66, 0.2)', 'rgba(180, 120, 32, 0.14)', 'rgba(120, 86, 20, 0.1)']
  },
  {
    id: 'crimson-noir',
    name: 'Crimson Noir',
    description: 'Тёмный рубин',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #14060a 0%, #090508 55%, #120609 100%)',
    previewGradient: 'linear-gradient(135deg, #1f070e 0%, #090508 55%, #e11d48 125%)',
    defaultAccent: { r: 225, g: 29, b: 72 },
    auroraColors: ['rgba(225, 29, 72, 0.22)', 'rgba(136, 19, 55, 0.2)', 'rgba(159, 18, 57, 0.14)']
  },
  {
    id: 'emerald-forest',
    name: 'Deep Forest',
    description: 'Ночной изумруд',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #04110b 0%, #060b09 55%, #071410 100%)',
    previewGradient: 'linear-gradient(135deg, #052e16 0%, #060b09 60%, #22c55e 130%)',
    defaultAccent: { r: 34, g: 197, b: 94 },
    auroraColors: ['rgba(34, 197, 94, 0.2)', 'rgba(16, 185, 129, 0.16)', 'rgba(6, 78, 59, 0.2)']
  },
  {
    id: 'velvet-plum',
    name: 'Velvet Plum',
    description: 'Бархатный индиго',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #11071c 0%, #090612 55%, #140a1f 100%)',
    previewGradient: 'linear-gradient(135deg, #2e1065 0%, #090612 60%, #c084fc 130%)',
    defaultAccent: { r: 192, g: 132, b: 252 },
    auroraColors: ['rgba(192, 132, 252, 0.22)', 'rgba(91, 33, 182, 0.2)', 'rgba(139, 92, 246, 0.14)']
  },
  {
    id: 'monochrome',
    name: 'Carbon Mono',
    description: 'Карбон и серебро',
    category: 'dark',
    gradient: 'linear-gradient(145deg, #0a0a0c 0%, #0e0e11 55%, #131317 100%)',
    previewGradient: 'linear-gradient(135deg, #18181b 0%, #09090b 60%, #d4d4d8 135%)',
    defaultAccent: { r: 212, g: 212, b: 216 },
    auroraColors: ['rgba(212, 212, 216, 0.11)', 'rgba(113, 113, 122, 0.1)', 'rgba(63, 63, 70, 0.1)']
  },
  // Vivid atmospheric themes
  {
    id: 'cyber-neon',
    name: 'Cyber Neon',
    description: 'Фиолет и циан',
    category: 'vivid',
    gradient: 'linear-gradient(145deg, #120824 0%, #090b18 55%, #071928 100%)',
    previewGradient: 'linear-gradient(135deg, #7c3aed 0%, #1e1b4b 55%, #06b6d4 100%)',
    defaultAccent: { r: 168, g: 85, b: 247 },
    auroraColors: ['rgba(168, 85, 247, 0.3)', 'rgba(6, 182, 212, 0.26)', 'rgba(236, 72, 153, 0.18)']
  },
  {
    id: 'sakura',
    name: 'Sakura',
    description: 'Тёплый закат Токио',
    category: 'vivid',
    gradient: 'linear-gradient(145deg, #1f0d1c 0%, #120b18 55%, #1a0f1f 100%)',
    previewGradient: 'linear-gradient(135deg, #ec4899 0%, #4a1942 55%, #f9a8d4 100%)',
    defaultAccent: { r: 244, g: 114, b: 182 },
    auroraColors: ['rgba(244, 114, 182, 0.28)', 'rgba(192, 132, 252, 0.2)', 'rgba(251, 146, 60, 0.16)']
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Северное сияние',
    category: 'vivid',
    gradient: 'linear-gradient(145deg, #061b1a 0%, #07131e 55%, #0d1124 100%)',
    previewGradient: 'linear-gradient(135deg, #10b981 0%, #0e7490 55%, #6366f1 100%)',
    defaultAccent: { r: 45, g: 212, b: 191 },
    auroraColors: ['rgba(45, 212, 191, 0.28)', 'rgba(52, 211, 153, 0.22)', 'rgba(99, 102, 241, 0.22)']
  },
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Неоновый янтарь',
    category: 'vivid',
    gradient: 'linear-gradient(145deg, #21100a 0%, #140b14 55%, #0d0c18 100%)',
    previewGradient: 'linear-gradient(135deg, #f97316 0%, #9f1239 55%, #4c1d95 100%)',
    defaultAccent: { r: 251, g: 113, b: 56 },
    auroraColors: ['rgba(251, 113, 56, 0.28)', 'rgba(244, 63, 94, 0.22)', 'rgba(168, 85, 247, 0.18)']
  },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Глубина океана',
    category: 'vivid',
    gradient: 'linear-gradient(145deg, #061527 0%, #060e1c 55%, #091826 100%)',
    previewGradient: 'linear-gradient(135deg, #0284c7 0%, #1e3a8a 55%, #38bdf8 100%)',
    defaultAccent: { r: 56, g: 189, b: 248 },
    auroraColors: ['rgba(56, 189, 248, 0.28)', 'rgba(59, 130, 246, 0.22)', 'rgba(45, 212, 191, 0.16)']
  }
]

export const ACCENT_SWATCHES: Array<{ label: string; rgb: RgbColor }> = [
  { label: 'Emerald', rgb: { r: 29, g: 185, b: 84 } },
  { label: 'Violet', rgb: { r: 139, g: 92, b: 246 } },
  { label: 'Cyan', rgb: { r: 56, g: 189, b: 248 } },
  { label: 'Pink', rgb: { r: 244, g: 114, b: 182 } },
  { label: 'Orange', rgb: { r: 255, g: 95, b: 36 } },
  { label: 'Rose', rgb: { r: 244, g: 63, b: 94 } },
  { label: 'Crimson', rgb: { r: 225, g: 29, b: 72 } },
  { label: 'Teal', rgb: { r: 45, g: 212, b: 191 } },
  { label: 'Lime', rgb: { r: 132, g: 204, b: 22 } },
  { label: 'Sky', rgb: { r: 14, g: 165, b: 233 } },
  { label: 'Indigo', rgb: { r: 99, g: 102, b: 241 } },
  { label: 'Amber', rgb: { r: 245, g: 158, b: 11 } },
  { label: 'Gold', rgb: { r: 250, g: 204, b: 21 } },
  { label: 'Silver', rgb: { r: 228, g: 228, b: 231 } }
]

const FONT_STACKS: Record<ThemeFontFamily, string> = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
  rounded: '"Segoe UI Variable Display", "Nunito", "Quicksand", "Trebuchet MS", system-ui, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace'
}

export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  presetId: 'obsidian',
  accentMode: 'dynamic',
  customAccent: { r: 139, g: 92, b: 246 },
  wallpaperPath: null,
  wallpaperBlur: 12,
  wallpaperDim: 55,
  glassOpacity: 52,
  glassBlur: 24,
  glowIntensity: 60,
  surfaceTint: 'dark',
  borderStyle: 'subtle',
  cornerStyle: 'rounded',
  bgPattern: 'none',
  fontFamily: 'system',
  auroraMesh: true,
  applyWallpaperToScreensaver: false
}

export function getThemePreset(presetId: ThemePresetId): ThemePresetDefinition {
  return THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0]
}

export function applyThemeCss(config: ThemeConfig): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  const docEl = document.documentElement
  const root = docEl.style

  const alpha = Math.max(0.25, Math.min(0.88, config.glassOpacity / 100))
  const sidebarAlpha = Math.max(0.22, Math.min(0.86, alpha * 0.92))
  const blurPx = Math.max(0, Math.min(36, Math.round(config.glassBlur ?? 24)))
  const glowScale = Math.max(0, Math.min(1, (config.glowIntensity ?? 60) / 100))

  const cardAlpha = config.wallpaperPath
    ? Math.max(0.06, Math.min(0.22, 0.04 + (alpha - 0.25) * 0.14))
    : 0.04

  if (config.surfaceTint === 'neutral') {
    root.setProperty('--glass-panel-bg', `rgba(26, 28, 40, ${alpha.toFixed(2)})`)
    root.setProperty('--bg-sidebar', `rgba(20, 22, 32, ${sidebarAlpha.toFixed(2)})`)
    root.setProperty('--glass-card-bg', `rgba(255, 255, 255, ${(cardAlpha + 0.02).toFixed(3)})`)
  } else if (config.surfaceTint === 'tinted') {
    root.setProperty(
      '--glass-panel-bg',
      `linear-gradient(135deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.1), rgba(10, 10, 16, ${alpha.toFixed(2)}))`
    )
    root.setProperty(
      '--bg-sidebar',
      `linear-gradient(180deg, rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.09), rgba(9, 9, 14, ${sidebarAlpha.toFixed(2)}))`
    )
    root.setProperty(
      '--glass-card-bg',
      `rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), ${(cardAlpha * 1.4).toFixed(3)})`
    )
  } else {
    root.setProperty('--glass-panel-bg', `rgba(12, 12, 18, ${alpha.toFixed(2)})`)
    root.setProperty('--bg-sidebar', `rgba(9, 9, 14, ${sidebarAlpha.toFixed(2)})`)
    root.setProperty('--glass-card-bg', `rgba(255, 255, 255, ${cardAlpha.toFixed(3)})`)
  }

  if (config.borderStyle === 'glow') {
    root.setProperty(
      '--glass-border',
      'rgba(var(--ambient-r), var(--ambient-g), var(--ambient-b), 0.34)'
    )
  } else if (config.borderStyle === 'none') {
    root.setProperty('--glass-border', 'rgba(255, 255, 255, 0)')
  } else {
    root.setProperty('--glass-border', 'rgba(255, 255, 255, 0.09)')
  }

  const radius =
    config.cornerStyle === 'sharp' ? '8px' : config.cornerStyle === 'soft' ? '24px' : '16px'
  root.setProperty('--ui-radius-card', radius)
  root.setProperty('--ui-radius-panel', radius)
  docEl.dataset.corner = config.cornerStyle ?? 'rounded'

  root.setProperty('--glass-alpha', alpha.toFixed(2))
  root.setProperty('--glass-blur', `${blurPx}px`)
  root.setProperty('--glow-scale', glowScale.toFixed(2))
  root.setProperty('--bg-shell', config.wallpaperPath ? 'rgba(8, 8, 14, 0.94)' : 'rgba(10, 10, 15, 0.92)')
  root.setProperty('--app-font', FONT_STACKS[config.fontFamily] ?? FONT_STACKS.system)

  if (config.accentMode === 'custom') {
    setAmbientAccentOverride(config.customAccent)
  } else {
    setAmbientAccentOverride(null)
  }
}

let previewRafId = 0
let pendingPreviewConfig: ThemeConfig | null = null

interface ThemeStoreState {
  config: ThemeConfig
  loaded: boolean
  studioOpen: boolean
  initTheme: () => Promise<() => void>
  setStudioOpen: (open: boolean) => void
  toggleStudio: () => void
  previewThemeCss: (patch: Partial<ThemeConfig>) => void
  updateTheme: (patch: Partial<ThemeConfig>) => Promise<void>
  applyPreset: (presetId: ThemePresetId) => Promise<void>
  selectWallpaper: () => Promise<boolean>
  clearWallpaper: () => Promise<void>
  resetTheme: () => Promise<void>
}

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  config: DEFAULT_THEME_CONFIG,
  loaded: false,
  studioOpen: false,

  initTheme: async () => {
    try {
      const initial = await window.api.theme.get()
      applyThemeCss(initial)
      set({ config: initial, loaded: true })
    } catch {
      applyThemeCss(DEFAULT_THEME_CONFIG)
      set({ loaded: true })
    }

    const unsub = window.api.theme.onUpdate((next) => {
      applyThemeCss(next)
      set({ config: next, loaded: true })
    })
    return unsub
  },

  setStudioOpen: (open) => set({ studioOpen: open }),
  toggleStudio: () => set((s) => ({ studioOpen: !s.studioOpen })),

  previewThemeCss: (patch) => {
    pendingPreviewConfig = {
      ...get().config,
      ...patch,
      customAccent: patch.customAccent
        ? { ...get().config.customAccent, ...patch.customAccent }
        : get().config.customAccent
    }
    if (previewRafId) return
    previewRafId = window.requestAnimationFrame(() => {
      previewRafId = 0
      if (pendingPreviewConfig) {
        applyThemeCss(pendingPreviewConfig)
        pendingPreviewConfig = null
      }
    })
  },

  updateTheme: async (patch) => {
    const optimistic: ThemeConfig = {
      ...get().config,
      ...patch,
      customAccent: patch.customAccent
        ? { ...get().config.customAccent, ...patch.customAccent }
        : get().config.customAccent
    }
    applyThemeCss(optimistic)
    set({ config: optimistic })
    const saved = await window.api.theme.update(patch)
    applyThemeCss(saved)
    set({ config: saved })
  },

  applyPreset: async (presetId) => {
    const preset = getThemePreset(presetId)
    await get().updateTheme({
      presetId,
      customAccent: preset.defaultAccent
    })
  },

  selectWallpaper: async () => {
    const updated = await window.api.theme.selectWallpaper()
    if (!updated) return false
    applyThemeCss(updated)
    set({ config: updated })
    return true
  },

  clearWallpaper: async () => {
    const updated = await window.api.theme.clearWallpaper()
    applyThemeCss(updated)
    set({ config: updated })
  },

  resetTheme: async () => {
    const updated = await window.api.theme.reset()
    applyThemeCss(updated)
    set({ config: updated })
  }
}))
