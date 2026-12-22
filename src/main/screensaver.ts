import { app, BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import { getLatestPlayerState } from './ipc'
import { setWidgetHiddenForScreensaver } from './widget'

function resolveScreensaverIcon(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'icon.png')]
    : [path.resolve(app.getAppPath(), 'build', 'icon.png')]
  return candidates.find((p) => fs.existsSync(p))
}

let screensaverWindow: BrowserWindow | null = null
let mainWindowGetter: (() => BrowserWindow | null) | null = null
let screensaverOpen = false
let isQuittingApp = false

export function setScreensaverMainWindowGetter(getter: () => BrowserWindow | null): void {
  mainWindowGetter = getter
}

export function isScreensaverOpen(): boolean {
  return screensaverOpen
}

function notifyScreensaverOpenState(open: boolean): void {
  if (screensaverOpen === open) return
  screensaverOpen = open
  const mainWin = mainWindowGetter?.()
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('screensaver:open-state', open)
  }
}

export function setScreensaverQuitting(quitting: boolean): void {
  isQuittingApp = quitting
}

export function getScreensaverWindow(): BrowserWindow | null {
  return screensaverWindow && !screensaverWindow.isDestroyed() ? screensaverWindow : null
}

function hideWidgetForScreensaver(): void {
  setWidgetHiddenForScreensaver(true)
}

function restoreWidgetAfterScreensaver(): void {
  setWidgetHiddenForScreensaver(false)
}

export function openScreensaverWindow(): BrowserWindow {
  const existing = getScreensaverWindow()
  if (existing) {
    hideWidgetForScreensaver()
    if (existing.isMinimized()) existing.restore()
    existing.setFullScreen(true)
    existing.show()
    existing.focus()
    existing.webContents.send('player:state-updated', getLatestPlayerState())
    existing.webContents.send('screensaver:visibility', true)
    notifyScreensaverOpenState(true)
    return existing
  }

  hideWidgetForScreensaver()

  const iconPath = resolveScreensaverIcon()
  const win = new BrowserWindow({
    fullscreen: true,
    alwaysOnTop: true,
    frame: false,
    backgroundColor: '#05060a',
    autoHideMenuBar: true,
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  try {
    win.setAlwaysOnTop(true, 'screen-saver')
  } catch {
    // Ignore platform-specific level errors
  }

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.setFullScreen(true)
      win.show()
      win.focus()
      win.webContents.send('player:state-updated', getLatestPlayerState())
      win.webContents.send('screensaver:visibility', true)
      notifyScreensaverOpenState(true)
    }
  })

  win.on('close', (event) => {
    if (!isQuittingApp) {
      event.preventDefault()
      closeScreensaverWindow()
    }
  })

  win.on('closed', () => {
    screensaverWindow = null
    notifyScreensaverOpenState(false)
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    const devUrl = new URL(process.env['ELECTRON_RENDERER_URL'])
    devUrl.searchParams.set('mode', 'screensaver')
    void win.loadURL(devUrl.toString())
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      search: 'mode=screensaver'
    })
  }

  screensaverWindow = win
  return win
}

export function closeScreensaverWindow(): void {
  notifyScreensaverOpenState(false)
  const win = getScreensaverWindow()
  if (!win) {
    restoreWidgetAfterScreensaver()
    return
  }
  win.setFullScreen(false)
  win.hide()
  restoreWidgetAfterScreensaver()
}

export function minimizeScreensaverWindow(): void {
  notifyScreensaverOpenState(false)
  const win = getScreensaverWindow()
  if (!win) return
  win.setFullScreen(false)
  win.minimize()
  restoreWidgetAfterScreensaver()
}

export function toggleScreensaverWindow(): void {
  const win = getScreensaverWindow()
  if (win && win.isVisible() && !win.isMinimized()) {
    closeScreensaverWindow()
  } else {
    openScreensaverWindow()
  }
}

export function destroyScreensaverWindow(): void {
  isQuittingApp = true
  notifyScreensaverOpenState(false)
  const win = getScreensaverWindow()
  if (win) {
    win.destroy()
  }
  screensaverWindow = null
}
