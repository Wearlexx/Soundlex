import { app, BrowserWindow, screen, type Rectangle } from 'electron'
import fs from 'fs'
import path from 'path'
import { getLatestPlayerState } from './ipc'

export const WIDGET_WIDTH = 360
export const WIDGET_HEIGHT = 412
const BOUNDS_VERSION = 2
const DEFAULT_TRAY_OFFSET = 180
const TOPMOST_GUARD_MS = 2500

interface SavedBounds {
  version: number
  x: number
}

interface DragState {
  startMouseX: number
  startWinX: number
}

let widgetWindow: BrowserWindow | null = null
let dragState: DragState | null = null
let topMostGuardTimer: ReturnType<typeof setInterval> | null = null
let displayMetricsListener: (() => void) | null = null

function getBoundsPath(): string {
  return path.join(app.getPath('userData'), 'widget-bounds.json')
}

function readSavedBounds(): SavedBounds | null {
  try {
    const file = getBoundsPath()
    if (!fs.existsSync(file)) return null
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedBounds>
    if (
      raw.version === BOUNDS_VERSION &&
      typeof raw.x === 'number' &&
      Number.isFinite(raw.x)
    ) {
      return { version: BOUNDS_VERSION, x: Math.round(raw.x) }
    }
    // Ignore legacy v1 floating desktop coordinates
    return null
  } catch {
    return null
  }
}

function saveBounds(x: number): void {
  try {
    const file = getBoundsPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const payload: SavedBounds = { version: BOUNDS_VERSION, x: Math.round(x) }
    fs.writeFileSync(file, JSON.stringify(payload), 'utf-8')
  } catch {
    // Ignore persistence errors
  }
}

function getDockedY(displayBounds: Rectangle, winHeight = WIDGET_HEIGHT): number {
  return Math.round(displayBounds.y + displayBounds.height - winHeight)
}

export function clampPositionToTaskbar(
  candidateX: number | null,
  displayBoundsList: Rectangle[],
  primaryBounds: Rectangle,
  winWidth = WIDGET_WIDTH,
  winHeight = WIDGET_HEIGHT
): { x: number; y: number } {
  const defaultX = Math.round(
    primaryBounds.x + primaryBounds.width - winWidth - DEFAULT_TRAY_OFFSET
  )

  if (candidateX === null || !Number.isFinite(candidateX)) {
    return {
      x: Math.max(
        primaryBounds.x,
        Math.min(primaryBounds.x + primaryBounds.width - winWidth, defaultX)
      ),
      y: getDockedY(primaryBounds, winHeight)
    }
  }

  const pillCenterX = candidateX + winWidth / 2
  const matchedDisplay =
    displayBoundsList.find(
      (b) => pillCenterX >= b.x && pillCenterX <= b.x + b.width
    ) ?? primaryBounds

  const clampedX = Math.max(
    matchedDisplay.x,
    Math.min(matchedDisplay.x + matchedDisplay.width - winWidth, Math.round(candidateX))
  )

  return {
    x: clampedX,
    y: getDockedY(matchedDisplay, winHeight)
  }
}

function getInitialPosition(): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  const saved = readSavedBounds()
  return clampPositionToTaskbar(saved ? saved.x : null, allBounds, primary)
}

function assertWidgetOnTop(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  try {
    win.setAlwaysOnTop(true, 'screen-saver')
  } catch {
    // Ignore platform-specific errors
  }
}

function redockWidgetToTaskbar(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  const [currentX] = win.getPosition()
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  const pos = clampPositionToTaskbar(currentX, allBounds, primary)
  win.setPosition(pos.x, pos.y)
  assertWidgetOnTop(win)
}

function clearGuards(): void {
  if (topMostGuardTimer) {
    clearInterval(topMostGuardTimer)
    topMostGuardTimer = null
  }
  if (displayMetricsListener) {
    screen.removeListener('display-metrics-changed', displayMetricsListener)
    displayMetricsListener = null
  }
}

export function createWidgetWindow(): BrowserWindow {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    return widgetWindow
  }

  const pos = getInitialPosition()
  const win = new BrowserWindow({
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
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
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {
    // Ignore platform-specific flags
  }

  // Click-through everywhere outside interactive widget capsule/card
  win.setIgnoreMouseEvents(true, { forward: true })

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('player:state-updated', getLatestPlayerState())
    }
  })

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.showInactive()
      assertWidgetOnTop(win)
    }
  })

  win.on('show', () => assertWidgetOnTop(win))
  win.on('blur', () => assertWidgetOnTop(win))

  clearGuards()
  displayMetricsListener = () => redockWidgetToTaskbar(win)
  screen.on('display-metrics-changed', displayMetricsListener)
  topMostGuardTimer = setInterval(() => {
    assertWidgetOnTop(win)
  }, TOPMOST_GUARD_MS)

  win.on('closed', () => {
    clearGuards()
    widgetWindow = null
    dragState = null
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    const devUrl = new URL(process.env['ELECTRON_RENDERER_URL'])
    devUrl.searchParams.set('mode', 'widget')
    void win.loadURL(devUrl.toString())
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      search: 'mode=widget'
    })
  }

  widgetWindow = win
  return win
}

export function getWidgetWindow(): BrowserWindow | null {
  return widgetWindow && !widgetWindow.isDestroyed() ? widgetWindow : null
}

export function toggleWidgetVisibility(): boolean {
  const win = getWidgetWindow()
  if (!win) {
    createWidgetWindow()
    return true
  }
  if (win.isVisible()) {
    win.hide()
    return false
  }
  redockWidgetToTaskbar(win)
  win.showInactive()
  assertWidgetOnTop(win)
  return true
}

export function setWidgetIgnoreMouseEvents(ignore: boolean): void {
  const win = getWidgetWindow()
  if (!win) return
  if (ignore && dragState) return
  win.setIgnoreMouseEvents(ignore, { forward: true })
}

export function startWidgetDrag(screenX: number, _screenY: number): void {
  const win = getWidgetWindow()
  if (!win) return
  const [x] = win.getPosition()
  dragState = {
    startMouseX: screenX,
    startWinX: x
  }
  win.setIgnoreMouseEvents(false, { forward: true })
}

export function moveWidgetDrag(screenX: number, _screenY: number): void {
  const win = getWidgetWindow()
  if (!win || !dragState) return
  const rawX = Math.round(dragState.startWinX + (screenX - dragState.startMouseX))
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  const pos = clampPositionToTaskbar(rawX, allBounds, primary)
  win.setPosition(pos.x, pos.y)
}

export function endWidgetDrag(): void {
  const win = getWidgetWindow()
  if (win && dragState) {
    const [x] = win.getPosition()
    saveBounds(x)
  }
  dragState = null
  assertWidgetOnTop(win)
}

export function destroyWidgetWindow(): void {
  clearGuards()
  const win = getWidgetWindow()
  if (win) {
    const [x] = win.getPosition()
    saveBounds(x)
    win.destroy()
  }
  widgetWindow = null
  dragState = null
}
