import { BrowserWindow } from 'electron'
import path from 'path'
import { getLatestPlayerState } from './ipc'
import { setWidgetHiddenForScreensaver } from './widget'

let screensaverWindow: BrowserWindow | null = null
let isQuittingApp = false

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
    return existing
  }

  hideWidgetForScreensaver()

  const win = new BrowserWindow({
    fullscreen: true,
    alwaysOnTop: true,
    frame: false,
    backgroundColor: '#05060a',
    autoHideMenuBar: true,
    show: false,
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
  const win = getScreensaverWindow()
  if (win) {
    win.destroy()
  }
  screensaverWindow = null
}
