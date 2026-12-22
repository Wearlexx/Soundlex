import { app, BrowserWindow, screen, type Rectangle } from 'electron'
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
let enforcingFullscreen = false

function getTargetDisplayBounds(): Rectangle {
  const mainWin = mainWindowGetter?.()
  if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()) {
    const winBounds = mainWin.getBounds()
    if (
      winBounds.width > 0 &&
      winBounds.height > 0 &&
      winBounds.x > -10000 &&
      winBounds.y > -10000
    ) {
      return screen.getDisplayMatching(winBounds).bounds
    }
  }
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds
}

function applyStrictFullscreen(win: BrowserWindow): void {
  if (win.isDestroyed() || enforcingFullscreen) return
  enforcingFullscreen = true
  try {
    const bounds = getTargetDisplayBounds()
    win.setSkipTaskbar(true)
    win.setMinimizable(false)
    win.setMaximizable(false)
    // Temporarily allow resize/fullscreenable so Windows honors setBounds & setFullScreen
    win.setResizable(true)
    win.setFullScreenable(true)
    win.setBounds(bounds, false)
    win.setFullScreen(true)
    win.setBounds(bounds, false)
    try {
      win.setAlwaysOnTop(true, 'screen-saver')
    } catch {
      // Ignore platform-specific level errors
    }
    win.setResizable(false)
    win.setMovable(false)
  } finally {
    enforcingFullscreen = false
  }
}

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

export function openScreensaverWindow(options?: {
  autoVideo?: boolean
  autoKaraoke?: boolean
}): BrowserWindow {
  const autoVideo = Boolean(options?.autoVideo)
  const autoKaraoke = Boolean(options?.autoKaraoke)
  const existing = getScreensaverWindow()
  if (existing) {
    hideWidgetForScreensaver()
    notifyScreensaverOpenState(true)
    if (existing.isMinimized()) existing.restore()
    applyStrictFullscreen(existing)
    existing.show()
    applyStrictFullscreen(existing)
    existing.focus()
    existing.webContents.send('player:state-updated', getLatestPlayerState())
    existing.webContents.send('screensaver:visibility', true)
    if (autoVideo) {
      existing.webContents.send('screensaver:auto-video')
    }
    if (autoKaraoke) {
      existing.webContents.send('screensaver:auto-karaoke')
    }
    notifyScreensaverOpenState(true)
    return existing
  }

  hideWidgetForScreensaver()

  const bounds = getTargetDisplayBounds()
  const iconPath = resolveScreensaverIcon()
  const win = new BrowserWindow({
    title: 'Soundlex',
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    fullscreen: true,
    fullscreenable: true,
    alwaysOnTop: true,
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    hasShadow: false,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    movable: false,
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

  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) {
      event.preventDefault()
    }
  })

  const enforceIfActive = (): void => {
    if (screensaverOpen && !isQuittingApp && !enforcingFullscreen && !win.isDestroyed() && win.isVisible()) {
      applyStrictFullscreen(win)
    }
  }

  win.on('leave-full-screen', enforceIfActive)
  win.on('restore', enforceIfActive)
  win.on('unmaximize', enforceIfActive)
  win.on('resize', enforceIfActive)
  win.on('move', enforceIfActive)

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      notifyScreensaverOpenState(true)
      applyStrictFullscreen(win)
      win.show()
      applyStrictFullscreen(win)
      win.focus()
      win.webContents.send('player:state-updated', getLatestPlayerState())
      win.webContents.send('screensaver:visibility', true)
      if (autoVideo) {
        win.webContents.send('screensaver:auto-video')
      }
      if (autoKaraoke) {
        win.webContents.send('screensaver:auto-karaoke')
      }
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
  win.hide()
  restoreWidgetAfterScreensaver()
}

export function minimizeScreensaverWindow(): void {
  // Screensaver is strictly fullscreen-only; never minimize into a windowed taskbar item.
  closeScreensaverWindow()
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
