import { app, BrowserWindow, screen, type Rectangle } from 'electron'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { getBackendUrl } from './backend'
import { getLatestPlayerState } from './ipc'

export const WIDGET_WIDTH = 360
export const WIDGET_HEIGHT = 412
const BOUNDS_VERSION = 2
const DEFAULT_TRAY_OFFSET = 180
const TOPMOST_GUARD_MS = 2500
const SSE_RECONNECT_MS = 2000

interface SavedConfig {
  version: number
  x: number | null
  enabled: boolean
}

interface DragState {
  startMouseX: number
  startWinX: number
}

export interface TaskbarState {
  supported: boolean
  found: boolean
  visible: boolean
  auto_hide: boolean
  fullscreen: boolean
  top_dip: number
  bottom_dip: number
  height_dip: number
  visible_height_dip: number
  scale: number
}

let widgetWindow: BrowserWindow | null = null
let dragState: DragState | null = null
let topMostGuardTimer: ReturnType<typeof setInterval> | null = null
let displayMetricsListener: (() => void) | null = null

let widgetEnabled: boolean | null = null
let hiddenForScreensaver = false
let hiddenByTaskbar = false
let isWidgetExpanded = false
let lastTaskbarState: TaskbarState | null = null

let sseReq: http.ClientRequest | null = null
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null
let sseStopped = false

function getBoundsPath(): string {
  return path.join(app.getPath('userData'), 'widget-bounds.json')
}

function readSavedConfig(): SavedConfig {
  try {
    const file = getBoundsPath()
    if (!fs.existsSync(file)) {
      return { version: BOUNDS_VERSION, x: null, enabled: true }
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedConfig>
    const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true
    const x =
      raw.version === BOUNDS_VERSION && typeof raw.x === 'number' && Number.isFinite(raw.x)
        ? Math.round(raw.x)
        : null
    return { version: BOUNDS_VERSION, x, enabled }
  } catch {
    return { version: BOUNDS_VERSION, x: null, enabled: true }
  }
}

function saveConfig(partial: Partial<{ x: number | null; enabled: boolean }>): void {
  try {
    const prev = readSavedConfig()
    const next: SavedConfig = {
      version: BOUNDS_VERSION,
      x: partial.x !== undefined ? (partial.x === null ? null : Math.round(partial.x)) : prev.x,
      enabled: partial.enabled !== undefined ? partial.enabled : prev.enabled
    }
    const file = getBoundsPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(next), 'utf-8')
  } catch {
    // Ignore persistence errors
  }
}

export function isWidgetEnabled(): boolean {
  if (widgetEnabled === null) {
    widgetEnabled = readSavedConfig().enabled
  }
  return widgetEnabled
}

function getDockedY(displayBounds: Rectangle, winHeight = WIDGET_HEIGHT): number {
  return Math.round(displayBounds.y + displayBounds.height - winHeight)
}

function computeTaskbarDockedY(state: TaskbarState): number {
  const heightDip = state.height_dip > 0 ? state.height_dip : 48
  const pillTopTarget = state.top_dip + Math.max(0, Math.round((heightDip - 40) / 2))
  return Math.round(pillTopTarget - (WIDGET_HEIGHT - 44))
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
  const saved = readSavedConfig()
  const base = clampPositionToTaskbar(saved.x, allBounds, primary)
  if (lastTaskbarState?.found && lastTaskbarState.visible) {
    return { x: base.x, y: computeTaskbarDockedY(lastTaskbarState) }
  }
  return base
}

function canWidgetBeShown(): boolean {
  return isWidgetEnabled() && !hiddenForScreensaver && !hiddenByTaskbar
}

function assertWidgetOnTop(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed() || !win.isVisible() || !canWidgetBeShown()) return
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
  const targetY =
    lastTaskbarState?.found && lastTaskbarState.visible
      ? computeTaskbarDockedY(lastTaskbarState)
      : pos.y
  win.setPosition(pos.x, targetY)
  assertWidgetOnTop(win)
}

export function applyTaskbarState(state: TaskbarState): void {
  lastTaskbarState = state
  const win = getWidgetWindow()
  if (!win) return

  if (!isWidgetEnabled() || hiddenForScreensaver) {
    if (win.isVisible()) win.hide()
    return
  }

  if (!state.found) {
    if (hiddenByTaskbar) {
      hiddenByTaskbar = false
      win.showInactive()
      assertWidgetOnTop(win)
    }
    return
  }

  if (!state.visible) {
    if (isWidgetExpanded && win.isFocused()) {
      return
    }
    hiddenByTaskbar = true
    isWidgetExpanded = false
    if (!win.isDestroyed()) {
      win.webContents.send('widget:collapse')
    }
    if (win.isVisible()) {
      win.hide()
    }
    return
  }

  // Taskbar is visible: align Y directly inside the taskbar band
  const [currentX] = win.getPosition()
  const targetY = computeTaskbarDockedY(state)
  win.setPosition(currentX, targetY)

  if (hiddenByTaskbar || !win.isVisible()) {
    hiddenByTaskbar = false
    win.showInactive()
    assertWidgetOnTop(win)
  } else {
    assertWidgetOnTop(win)
  }
}

function stopTaskbarStream(): void {
  sseStopped = true
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer)
    sseReconnectTimer = null
  }
  if (sseReq) {
    try {
      sseReq.destroy()
    } catch {
      // Ignore abort errors
    }
    sseReq = null
  }
}

function startTaskbarStream(): void {
  if (process.platform !== 'win32') return
  stopTaskbarStream()
  sseStopped = false

  const connect = (): void => {
    if (sseStopped || !isWidgetEnabled() || !getWidgetWindow()) return

    let streamUrl: URL
    try {
      streamUrl = new URL(`${getBackendUrl()}/api/system/taskbar/stream`)
      streamUrl.searchParams.set('exclude_pid', String(process.pid))
    } catch {
      return
    }

    const req = http.get(
      {
        hostname: streamUrl.hostname,
        port: streamUrl.port,
        path: `${streamUrl.pathname}${streamUrl.search}`,
        headers: { Accept: 'text/event-stream' }
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          scheduleReconnect()
          return
        }

        let buffer = ''
        res.setEncoding('utf-8')
        res.on('data', (chunk: string) => {
          buffer += chunk
          let sepIdx = buffer.indexOf('\n\n')
          while (sepIdx !== -1) {
            const rawEvent = buffer.slice(0, sepIdx)
            buffer = buffer.slice(sepIdx + 2)
            for (const line of rawEvent.split(/\r?\n/)) {
              if (line.startsWith('data:')) {
                const payload = line.slice(5).trim()
                if (!payload) continue
                try {
                  const parsed = JSON.parse(payload) as TaskbarState
                  applyTaskbarState(parsed)
                } catch {
                  // Ignore malformed frame
                }
              }
            }
            sepIdx = buffer.indexOf('\n\n')
          }
        })

        res.on('end', () => {
          sseReq = null
          scheduleReconnect()
        })

        res.on('error', () => {
          sseReq = null
          scheduleReconnect()
        })
      }
    )

    req.on('error', () => {
      sseReq = null
      scheduleReconnect()
    })

    sseReq = req
  }

  const scheduleReconnect = (): void => {
    if (sseStopped || !isWidgetEnabled() || !getWidgetWindow()) return
    if (sseReconnectTimer) return
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null
      connect()
    }, SSE_RECONNECT_MS)
  }

  connect()
}

function clearGuards(): void {
  stopTaskbarStream()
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

  widgetEnabled = isWidgetEnabled()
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
    if (!win.isDestroyed() && canWidgetBeShown()) {
      win.showInactive()
      assertWidgetOnTop(win)
    }
  })

  win.on('show', () => assertWidgetOnTop(win))
  win.on('blur', () => {
    isWidgetExpanded = false
    if (lastTaskbarState?.found && !lastTaskbarState.visible) {
      hiddenByTaskbar = true
      if (!win.isDestroyed()) {
        win.webContents.send('widget:collapse')
        if (win.isVisible()) win.hide()
      }
      return
    }
    assertWidgetOnTop(win)
  })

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
    isWidgetExpanded = false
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
  startTaskbarStream()
  return win
}

export function getWidgetWindow(): BrowserWindow | null {
  return widgetWindow && !widgetWindow.isDestroyed() ? widgetWindow : null
}

export function setWidgetExpanded(expanded: boolean): void {
  isWidgetExpanded = Boolean(expanded)
}

export function setWidgetHiddenForScreensaver(hidden: boolean): void {
  hiddenForScreensaver = hidden
  const win = getWidgetWindow()
  if (!win) return

  if (hidden) {
    isWidgetExpanded = false
    win.webContents.send('widget:collapse')
    if (win.isVisible()) win.hide()
  } else if (canWidgetBeShown()) {
    redockWidgetToTaskbar(win)
    win.showInactive()
    assertWidgetOnTop(win)
  }
}

export function setWidgetEnabled(
  enabled: boolean,
  notifyWindow?: BrowserWindow | null
): boolean {
  const next = Boolean(enabled)
  widgetEnabled = next
  saveConfig({ enabled: next })

  const win = getWidgetWindow()
  if (!next) {
    isWidgetExpanded = false
    stopTaskbarStream()
    if (win) {
      win.webContents.send('widget:collapse')
      if (win.isVisible()) win.hide()
    }
  } else {
    hiddenByTaskbar = false
    if (!win) {
      createWidgetWindow()
    } else {
      startTaskbarStream()
      if (!hiddenForScreensaver) {
        redockWidgetToTaskbar(win)
        win.showInactive()
        assertWidgetOnTop(win)
      }
    }
  }

  if (notifyWindow && !notifyWindow.isDestroyed()) {
    notifyWindow.webContents.send('widget:enabled-changed', next)
  }
  return next
}

export function toggleWidgetVisibility(notifyWindow?: BrowserWindow | null): boolean {
  return setWidgetEnabled(!isWidgetEnabled(), notifyWindow)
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
  const targetY =
    lastTaskbarState?.found && lastTaskbarState.visible
      ? computeTaskbarDockedY(lastTaskbarState)
      : pos.y
  win.setPosition(pos.x, targetY)
}

export function endWidgetDrag(): void {
  const win = getWidgetWindow()
  if (win && dragState) {
    const [x] = win.getPosition()
    saveConfig({ x })
  }
  dragState = null
  assertWidgetOnTop(win)
}

export function destroyWidgetWindow(): void {
  clearGuards()
  const win = getWidgetWindow()
  if (win) {
    const [x] = win.getPosition()
    saveConfig({ x })
    win.destroy()
  }
  widgetWindow = null
  dragState = null
  isWidgetExpanded = false
}
