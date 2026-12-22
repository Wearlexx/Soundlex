import { create } from 'zustand'
import type { ThemeConfig, ThemePresetId } from '@shared/types'
import { setAmbientAccentOverride, type RgbColor } from '@renderer/utils/colorExtractor'

export interface ThemePresetDefinition {
  id: ThemePresetId
  name: string
  description: string
  gradient: string
  previewGradient: string
  defaultAccent: RgbColor
  auroraColors: [string, string, string]
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    description: 'Глубокий графит',
    gradient: 'linear-gradient(145deg, #0b0c12 0%, #090a0f 55%, #11131d 100%)',
    previewGradient: 'linear-gradient(135deg, #1b1e2e 0%, #0b0c12 60%, #1db954 140%)',
    defaultAccent: { r: 29, g: 185, b: 84 },
    auroraColors: ['rgba(29, 185, 84, 0.24)', 'rgba(139, 92, 246, 0.2)', 'rgba(56, 189, 248, 0.14)']
  },
  {
    id: 'cyber-neon',
    name: 'Cyber Neon',
    description: 'Фиолет и циан',
    gradient: 'linear-gradient(145deg, #120824 0%, #090b18 55%, #071928 100%)',
    previewGradient: 'linear-gradient(135deg, #7c3aed 0%, #1e1b4b 55%, #06b6d4 100%)',
    defaultAccent: { r: 168, g: 85, b: 247 },
    auroraColors: ['rgba(168, 85, 247, 0.3)', 'rgba(6, 182, 212, 0.26)', 'rgba(236, 72, 153, 0.18)']
  },
  {
    id: 'sakura',
    name: 'Sakura',
    description: 'Тёплый закат Токио',
    gradient: 'linear-gradient(145deg, #1f0d1c 0%, #120b18 55%, #1a0f1f 100%)',
    previewGradient: 'linear-gradient(135deg, #ec4899 0%, #4a1942 55%, #f9a8d4 100%)',
    defaultAccent: { r: 244, g: 114, b: 182 },
    auroraColors: ['rgba(244, 114, 182, 0.28)', 'rgba(192, 132, 252, 0.2)', 'rgba(251, 146, 60, 0.16)']
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Северное сияние',
    gradient: 'linear-gradient(145deg, #061b1a 0%, #07131e 55%, #0d1124 100%)',
    previewGradient: 'linear-gradient(135deg, #10b981 0%, #0e7490 55%, #6366f1 100%)',
    defaultAccent: { r: 45, g: 212, b: 191 },
    auroraColors: ['rgba(45, 212, 191, 0.28)', 'rgba(52, 211, 153, 0.22)', 'rgba(99, 102, 241, 0.22)']
  },
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Неоновый янтарь',
    gradient: 'linear-gradient(145deg, #21100a 0%, #140b14 55%, #0d0c18 100%)',
    previewGradient: 'linear-gradient(135deg, #f97316 0%, #9f1239 55%, #4c1d95 100%)',
    defaultAccent: { r: 251, g: 113, b: 56 },
    auroraColors: ['rgba(251, 113, 56, 0.28)', 'rgba(244, 63, 94, 0.22)', 'rgba(168, 85, 247, 0.18)']
  },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Глубина океана',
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
  { label: 'Teal', rgb: { r: 45, g: 212, b: 191 } },
  { label: 'Gold', rgb: { r: 250, g: 204, b: 21 } }
]

export const DEFAULT_THEME_CONFIG: ThemeConfig = {
  presetId: 'obsidian',
  accentMode: 'dynamic',
  customAccent: { r: 139, g: 92, b: 246 },
  wallpaperPath: null,
  wallpaperBlur: 12,
  wallpaperDim: 55,
  glassOpacity: 52,
  auroraMesh: true,
  applyWallpaperToScreensaver: false
}

export function getThemePreset(presetId: ThemePresetId): ThemePresetDefinition {
  return THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0]
}

export function applyThemeCss(config: ThemeConfig): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  const root = document.documentElement.style
  const alpha = Math.max(0.25, Math.min(0.88, config.glassOpacity / 100))
  const sidebarAlpha = Math.max(0.22, Math.min(0.82, alpha * 0.92))
  const cardAlpha = config.wallpaperPath
    ? Math.max(0.06, Math.min(0.2, 0.04 + (alpha - 0.25) * 0.14))
    : 0.04

  root.setProperty('--glass-alpha', alpha.toFixed(2))
  root.setProperty('--bg-sidebar', `rgba(10, 10, 18, ${sidebarAlpha.toFixed(2)})`)
  root.setProperty('--bg-shell', config.wallpaperPath ? 'rgba(8, 8, 14, 0.94)' : 'rgba(10, 10, 15, 0.92)')
  root.setProperty('--glass-card-bg', `rgba(255, 255, 255, ${cardAlpha.toFixed(3)})`)

  if (config.accentMode === 'custom') {
    setAmbientAccentOverride(config.customAccent)
  } else {
    setAmbientAccentOverride(null)
  }
}

interface ThemeStoreState {
  config: ThemeConfig
  loaded: boolean
  studioOpen: boolean
  initTheme: () => Promise<() => void>
  setStudioOpen: (open: boolean) => void
  toggleStudio: () => void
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
