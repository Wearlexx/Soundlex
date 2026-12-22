import { app, BrowserWindow, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import type {
  ThemeBgPattern,
  ThemeBorderStyle,
  ThemeConfig,
  ThemeCornerStyle,
  ThemeFontFamily,
  ThemePresetId,
  ThemeSurfaceTint
} from '@shared/types'

const VALID_PRESETS: ThemePresetId[] = [
  'obsidian',
  'amoled',
  'midnight-gold',
  'crimson-noir',
  'emerald-forest',
  'velvet-plum',
  'monochrome',
  'cyber-neon',
  'sakura',
  'aurora',
  'sunset',
  'ocean'
]

const VALID_SURFACE_TINTS: ThemeSurfaceTint[] = ['dark', 'neutral', 'tinted']
const VALID_BORDER_STYLES: ThemeBorderStyle[] = ['subtle', 'glow', 'none']
const VALID_CORNER_STYLES: ThemeCornerStyle[] = ['sharp', 'rounded', 'soft']
const VALID_BG_PATTERNS: ThemeBgPattern[] = ['none', 'dots', 'grid', 'noise']
const VALID_FONT_FAMILIES: ThemeFontFamily[] = ['system', 'rounded', 'mono']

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

let cachedTheme: ThemeConfig | null = null

function getThemeConfigPath(): string {
  return path.join(app.getPath('userData'), 'theme-config.json')
}

function getWallpapersDir(): string {
  return path.join(app.getPath('userData'), 'wallpapers')
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)))
}

function sanitizeThemeConfig(raw: Partial<ThemeConfig> | null | undefined): ThemeConfig {
  const base = DEFAULT_THEME_CONFIG
  if (!raw || typeof raw !== 'object') return { ...base, customAccent: { ...base.customAccent } }

  const presetId = VALID_PRESETS.includes(raw.presetId as ThemePresetId)
    ? (raw.presetId as ThemePresetId)
    : base.presetId

  const accentMode = raw.accentMode === 'custom' ? 'custom' : 'dynamic'

  const ca = raw.customAccent
  const customAccent =
    ca &&
    typeof ca.r === 'number' &&
    typeof ca.g === 'number' &&
    typeof ca.b === 'number'
      ? {
          r: clamp(ca.r, 0, 255),
          g: clamp(ca.g, 0, 255),
          b: clamp(ca.b, 0, 255)
        }
      : { ...base.customAccent }

  let wallpaperPath: string | null = null
  if (typeof raw.wallpaperPath === 'string' && raw.wallpaperPath.trim().length > 0) {
    const candidate = raw.wallpaperPath.trim()
    if (fs.existsSync(candidate)) {
      wallpaperPath = candidate
    }
  }

  return {
    presetId,
    accentMode,
    customAccent,
    wallpaperPath,
    wallpaperBlur:
      typeof raw.wallpaperBlur === 'number' && Number.isFinite(raw.wallpaperBlur)
        ? clamp(raw.wallpaperBlur, 0, 40)
        : base.wallpaperBlur,
    wallpaperDim:
      typeof raw.wallpaperDim === 'number' && Number.isFinite(raw.wallpaperDim)
        ? clamp(raw.wallpaperDim, 15, 88)
        : base.wallpaperDim,
    glassOpacity:
      typeof raw.glassOpacity === 'number' && Number.isFinite(raw.glassOpacity)
        ? clamp(raw.glassOpacity, 25, 88)
        : base.glassOpacity,
    glassBlur:
      typeof raw.glassBlur === 'number' && Number.isFinite(raw.glassBlur)
        ? clamp(raw.glassBlur, 0, 36)
        : base.glassBlur,
    glowIntensity:
      typeof raw.glowIntensity === 'number' && Number.isFinite(raw.glowIntensity)
        ? clamp(raw.glowIntensity, 0, 100)
        : base.glowIntensity,
    surfaceTint: VALID_SURFACE_TINTS.includes(raw.surfaceTint as ThemeSurfaceTint)
      ? (raw.surfaceTint as ThemeSurfaceTint)
      : base.surfaceTint,
    borderStyle: VALID_BORDER_STYLES.includes(raw.borderStyle as ThemeBorderStyle)
      ? (raw.borderStyle as ThemeBorderStyle)
      : base.borderStyle,
    cornerStyle: VALID_CORNER_STYLES.includes(raw.cornerStyle as ThemeCornerStyle)
      ? (raw.cornerStyle as ThemeCornerStyle)
      : base.cornerStyle,
    bgPattern: VALID_BG_PATTERNS.includes(raw.bgPattern as ThemeBgPattern)
      ? (raw.bgPattern as ThemeBgPattern)
      : base.bgPattern,
    fontFamily: VALID_FONT_FAMILIES.includes(raw.fontFamily as ThemeFontFamily)
      ? (raw.fontFamily as ThemeFontFamily)
      : base.fontFamily,
    auroraMesh: typeof raw.auroraMesh === 'boolean' ? raw.auroraMesh : base.auroraMesh,
    applyWallpaperToScreensaver:
      typeof raw.applyWallpaperToScreensaver === 'boolean'
        ? raw.applyWallpaperToScreensaver
        : base.applyWallpaperToScreensaver
  }
}

function saveThemeConfig(config: ThemeConfig): void {
  cachedTheme = config
  try {
    const filePath = getThemeConfigPath()
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
  } catch {
    // Ignore filesystem write errors
  }
}

export function broadcastThemeConfig(config: ThemeConfig): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send('theme:updated', config)
      } catch {
        // Ignore disposed webContents
      }
    }
  }
}

export function getThemeConfig(): ThemeConfig {
  if (cachedTheme) return cachedTheme
  try {
    const filePath = getThemeConfigPath()
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<ThemeConfig>
      cachedTheme = sanitizeThemeConfig(parsed)
      return cachedTheme
    }
  } catch {
    // Fall back to default theme
  }
  cachedTheme = sanitizeThemeConfig(DEFAULT_THEME_CONFIG)
  return cachedTheme
}

export function updateThemeConfig(patch: Partial<ThemeConfig>): ThemeConfig {
  const current = getThemeConfig()
  const merged = sanitizeThemeConfig({
    ...current,
    ...patch,
    customAccent: patch.customAccent
      ? { ...current.customAccent, ...patch.customAccent }
      : current.customAccent
  })
  saveThemeConfig(merged)
  broadcastThemeConfig(merged)
  return merged
}

function cleanupOldWallpapers(keepPath: string | null): void {
  try {
    const dir = getWallpapersDir()
    if (!fs.existsSync(dir)) return
    const keepResolved = keepPath ? path.resolve(keepPath).toLowerCase() : null
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry)
      if (keepResolved && path.resolve(full).toLowerCase() === keepResolved) continue
      try {
        fs.unlinkSync(full)
      } catch {
        // Ignore locked file
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function selectWallpaperFile(
  parentWin: BrowserWindow | null
): Promise<ThemeConfig | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Выберите обои (изображение или GIF)',
    properties: ['openFile'],
    filters: [
      {
        name: 'Изображения и GIF',
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif']
      }
    ]
  }

  const result =
    parentWin && !parentWin.isDestroyed()
      ? await dialog.showOpenDialog(parentWin, options)
      : await dialog.showOpenDialog(options)

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const sourcePath = result.filePaths[0]
  const ext = path.extname(sourcePath).toLowerCase() || '.png'
  const destDir = getWallpapersDir()
  fs.mkdirSync(destDir, { recursive: true })
  const destPath = path.join(destDir, `wallpaper-${Date.now()}${ext}`)
  fs.copyFileSync(sourcePath, destPath)
  cleanupOldWallpapers(destPath)

  return updateThemeConfig({ wallpaperPath: destPath })
}

export function clearWallpaper(): ThemeConfig {
  cleanupOldWallpapers(null)
  return updateThemeConfig({ wallpaperPath: null })
}

export function resetThemeConfig(): ThemeConfig {
  cleanupOldWallpapers(null)
  const fresh = sanitizeThemeConfig(DEFAULT_THEME_CONFIG)
  saveThemeConfig(fresh)
  broadcastThemeConfig(fresh)
  return fresh
}
