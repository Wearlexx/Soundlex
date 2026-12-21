import { app, BrowserWindow, screen } from 'electron'
import fs from 'fs'
import path from 'path'
import { getLatestPlayerState } from './ipc'

export const WIDGET_WIDTH = 360
export const WIDGET_HEIGHT = 340

interface SavedBounds {
  x: number
  y: number
}

interface DragState {
  startMouseX: number
  startMouseY: number
  startWinX: number
  startWinY: number
}

let widgetWindow: BrowserWindow | null = null
let dragState: DragState | null = null

function getBoundsPath(): string {
  return path.join(app.getPath('userData'), 'widget-bounds.json')
}

function readSavedBounds(): SavedBounds | null {
  try {
    const file = getBoundsPath()
    if (!fs.existsSync(file)) return null
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedBounds>
    if (typeof raw.x === 'number' && typeof raw.y === 'number' && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      return { x: Math.round(raw.x), y: Math.round(raw.y) }
    }
    return null
  } catch {
    return null
  }
}

function saveBounds(x: number, y: number): void {
  try {
    const file = getBoundsPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ x: Math.round(x), y: Math.round(y) }), 'utf-8')
  } catch {
    // Ignore persistence errors
  }
}

export function clampPositionToWorkAreas(
  candidate: SavedBounds | null,
  workAreas: Array<{ x: number; y: number; width: number; height: number }>,
  primaryWorkArea: { x: number; y: number; width: number; height: number },
  winWidth = WIDGET_WIDTH,
  winHeight = WIDGET_HEIGHT
): SavedBounds {
  const defaultPos: SavedBounds = {
    x: Math.round(primaryWorkArea.x + (primaryWorkArea.width - winWidth) / 2),
    y: Math.round(primaryWorkArea.y + primaryWorkArea.height - winHeight - 6)
  }

  if (!candidate) return defaultPos

  // Ensure the bottom pill anchor strip stays visible on at least one display
  const pillCenterX = candidate.x + winWidth / 2
  const pillBottomY = candidate.y + winHeight - 36

  const visibleOnSomeDisplay = workAreas.some(
    (area) =>
      pillCenterX >= area.x + 20 &&
      pillCenterX <= area.x + area.width - 20 &&
      pillBottomY >= area.y + 20 &&
      pillBottomY <= area.y + area.height
  )

  if (!visibleOnSomeDisplay) return defaultPos

  return {
    x: Math.round(candidate.x),
    y: Math.round(candidate.y)
  }
}

function getInitialPosition(): SavedBounds {
  const primary = screen.getPrimaryDisplay().workArea
  const allAreas = screen.getAllDisplays().map((d) => d.workArea)
  return clampPositionToWorkAreas(readSavedBounds(), allAreas, primary)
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
    win.setAlwaysOnTop(true, 'floating')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {
    // Ignore platform-specific flags
  }

  // Click-through everywhere outside interactive widget capsule/popover
  win.setIgnoreMouseEvents(true, { forward: true })

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('player:state-updated', getLatestPlayerState())
    }
  })

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.showInactive()
    }
  })

  win.on('closed', () => {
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
  win.showInactive()
  return true
}

export function setWidgetIgnoreMouseEvents(ignore: boolean): void {
  const win = getWidgetWindow()
  if (!win) return
  if (ignore && dragState) return
  win.setIgnoreMouseEvents(ignore, { forward: true })
}

export function startWidgetDrag(screenX: number, screenY: number): void {
  const win = getWidgetWindow()
  if (!win) return
  const [x, y] = win.getPosition()
  dragState = {
    startMouseX: screenX,
    startMouseY: screenY,
    startWinX: x,
    startWinY: y
  }
  win.setIgnoreMouseEvents(false, { forward: true })
}

export function moveWidgetDrag(screenX: number, screenY: number): void {
  const win = getWidgetWindow()
  if (!win || !dragState) return
  const nextX = Math.round(dragState.startWinX + (screenX - dragState.startMouseX))
  const nextY = Math.round(dragState.startWinY + (screenY - dragState.startMouseY))
  win.setPosition(nextX, nextY)
}

export function endWidgetDrag(): void {
  const win = getWidgetWindow()
  if (win && dragState) {
    const [x, y] = win.getPosition()
    saveBounds(x, y)
  }
  dragState = null
}

export function destroyWidgetWindow(): void {
  const win = getWidgetWindow()
  if (win) {
    const [x, y] = win.getPosition()
    saveBounds(x, y)
    win.destroy()
  }
  widgetWindow = null
  dragState = null
}
