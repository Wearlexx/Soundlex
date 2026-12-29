import { app, globalShortcut, type BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import type { SystemSettings } from '@shared/types'
import { dispatchPlayerCommand } from './ipc'
import { toggleScreensaverWindow } from './screensaver'
import { setAutoDownloadEnabled } from './updater'

const DEFAULT_SETTINGS: SystemSettings = {
  autostartEnabled: false,
  autostartHidden: true,
  gameHotkeysEnabled: true,
  autoUpdateEnabled: true
}

let currentSettings: SystemSettings = { ...DEFAULT_SETTINGS }
let mainWindowGetter: (() => BrowserWindow | null) | null = null

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'system-settings.json')
}

function loadSettings(): SystemSettings {
  try {
    const file = getSettingsPath()
    if (!fs.existsSync(file)) return { ...DEFAULT_SETTINGS }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SystemSettings>
    return {
      autostartEnabled:
        typeof raw.autostartEnabled === 'boolean'
          ? raw.autostartEnabled
          : DEFAULT_SETTINGS.autostartEnabled,
      autostartHidden:
        typeof raw.autostartHidden === 'boolean'
          ? raw.autostartHidden
          : DEFAULT_SETTINGS.autostartHidden,
      gameHotkeysEnabled:
        typeof raw.gameHotkeysEnabled === 'boolean'
          ? raw.gameHotkeysEnabled
          : DEFAULT_SETTINGS.gameHotkeysEnabled,
      autoUpdateEnabled:
        typeof raw.autoUpdateEnabled === 'boolean'
          ? raw.autoUpdateEnabled
          : DEFAULT_SETTINGS.autoUpdateEnabled
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings(next: SystemSettings): void {
  try {
    const file = getSettingsPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8')
  } catch (err) {
    console.warn('[system] failed to save system-settings.json:', err)
  }
}

function applyLoginItemSettings(settings: SystemSettings): void {
  if (!app.isPackaged) return
  try {
    if (process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: settings.autostartEnabled,
        path: process.execPath,
        args: settings.autostartHidden ? ['--hidden'] : []
      })
    } else if (process.platform === 'darwin') {
      app.setLoginItemSettings({
        openAtLogin: settings.autostartEnabled,
        args: settings.autostartHidden ? ['--hidden'] : []
      })
    }
  } catch (err) {
    console.warn('[system] setLoginItemSettings failed:', err)
  }
}

function safeRegister(accelerator: string, handler: () => void): void {
  try {
    const ok = globalShortcut.register(accelerator, handler)
    if (!ok) {
      console.warn(`[hotkeys] could not register ${accelerator}`)
    }
  } catch (err) {
    console.warn(`[hotkeys] failed registering ${accelerator}:`, err)
  }
}

export function applyGlobalHotkeys(settings: SystemSettings): void {
  globalShortcut.unregisterAll()

  // Screensaver hotkey is always registered
  safeRegister('Alt+S', () => {
    toggleScreensaverWindow()
  })

  if (!settings.gameHotkeysEnabled || !mainWindowGetter) return

  const getter = mainWindowGetter
  safeRegister('CommandOrControl+Alt+Space', () => {
    dispatchPlayerCommand(getter, { type: 'togglePlay' })
  })
  safeRegister('CommandOrControl+Alt+Left', () => {
    dispatchPlayerCommand(getter, { type: 'prev' })
  })
  safeRegister('CommandOrControl+Alt+Right', () => {
    dispatchPlayerCommand(getter, { type: 'next' })
  })
  safeRegister('CommandOrControl+Alt+L', () => {
    dispatchPlayerCommand(getter, { type: 'toggleFavoriteCurrent' })
  })
  safeRegister('CommandOrControl+Alt+R', () => {
    dispatchPlayerCommand(getter, { type: 'toggleSlowed' })
  })
}

export function initSystemSettings(getMainWindow: () => BrowserWindow | null): void {
  mainWindowGetter = getMainWindow
  currentSettings = loadSettings()
  applyLoginItemSettings(currentSettings)
  applyGlobalHotkeys(currentSettings)
}

export function getSystemSettings(): SystemSettings {
  return { ...currentSettings }
}

export function updateSystemSettings(patch: Partial<SystemSettings>): SystemSettings {
  currentSettings = {
    autostartEnabled:
      typeof patch.autostartEnabled === 'boolean'
        ? patch.autostartEnabled
        : currentSettings.autostartEnabled,
    autostartHidden:
      typeof patch.autostartHidden === 'boolean'
        ? patch.autostartHidden
        : currentSettings.autostartHidden,
    gameHotkeysEnabled:
      typeof patch.gameHotkeysEnabled === 'boolean'
        ? patch.gameHotkeysEnabled
        : currentSettings.gameHotkeysEnabled,
    autoUpdateEnabled:
      typeof patch.autoUpdateEnabled === 'boolean'
        ? patch.autoUpdateEnabled
        : currentSettings.autoUpdateEnabled
  }
  saveSettings(currentSettings)
  applyLoginItemSettings(currentSettings)
  applyGlobalHotkeys(currentSettings)
  setAutoDownloadEnabled(currentSettings.autoUpdateEnabled)
  return { ...currentSettings }
}
