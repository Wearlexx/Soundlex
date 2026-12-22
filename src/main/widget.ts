import { app, BrowserWindow, screen, type Rectangle } from 'electron'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { getBackendUrl } from './backend'
import { getLatestPlayerState } from './ipc'

export const WIDGET_WIDTH = 360
export const WIDGET_HEIGHT = 496
export const PILL_WIDTH = 248
export const PILL_HEIGHT = 40
const PILL_BOTTOM_PAD = 4
const START_BUTTON_GAP = 10
const BOUNDS_VERSION = 3
const DEFAULT_TRAY_OFFSET = 180
const SSE_FAST_RECONNECT_MS = 250
const SSE_FAST_RETRIES = 12
const SSE_RECONNECT_MS = 2000
const INITIAL_STATE_FALLBACK_MS = 3000

interface SavedConfig {
  version: number
  enabled: boolean
}

export interface TaskbarState {
  supported: boolean
  found: boolean
  visible: boolean
  auto_hide: boolean
  fullscreen: boolean
  top_dip: number
  bottom_dip: number
  mon_bottom_dip: number
  height_dip: number
  visible_height_dip: number
  start_left_dip: number | null
  tray_notify_left_dip?: number | null
  taskbar_style?: 'win10' | 'win11'
  pill_height_dip?: number
  scale: number
}

let widgetWindow: BrowserWindow | null = null
let displayMetricsListener: (() => void) | null = null
let initialStateFallbackTimer: ReturnType<typeof setTimeout> | null = null

let widgetEnabled: boolean | null = null
let hiddenForScreensaver = false
let hiddenByTaskbar = process.platform === 'win32'
let receivedInitialTaskbarState = process.platform !== 'win32'
let isWidgetExpanded = false
let lastTaskbarState: TaskbarState | null = null

let sseReq: http.ClientRequest | null = null
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null
let sseReconnectAttempts = 0
let sseStopped = false

function getBoundsPath(): string {
  return path.join(app.getPath('userData'), 'widget-bounds.json')
}

function readSavedConfig(): SavedConfig {
  try {
    const file = getBoundsPath()
    if (!fs.existsSync(file)) {
      return { version: BOUNDS_VERSION, enabled: true }
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SavedConfig>
    const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true
    return { version: BOUNDS_VERSION, enabled }
  } catch {
    return { version: BOUNDS_VERSION, enabled: true }
  }
}

function saveConfig(partial: Partial<{ enabled: boolean }>): void {
  try {
    const prev = readSavedConfig()
    const next: SavedConfig = {
      version: BOUNDS_VERSION,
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

function getNativeHwndInt(win: BrowserWindow | null): number | null {
  if (!win || win.isDestroyed()) return null
  try {
    const buf = win.getNativeWindowHandle()
    if (buf.length >= 8) {
      return Number(buf.readBigUInt64LE(0))
    }
    if (buf.length >= 4) {
      return buf.readUInt32LE(0)
    }
  } catch {
    // Ignore handle errors
  }
  return null
}

function syncWidgetZOrder(expanded: boolean): void {
  if (process.platform !== 'win32') return
  const win = getWidgetWindow()
  const hwnd = getNativeHwndInt(win)
  if (!hwnd) return

  let url: URL
  try {
    url = new URL(`${getBackendUrl()}/api/system/taskbar/zorder`)
  } catch {
    return
  }

  const body = JSON.stringify({ widget_hwnd: hwnd, expanded })
  const req = http.request(
    {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    },
    (res) => {
      res.resume()
    }
  )
  req.on('error', () => {
    // Ignore transient backend errors
  })
  req.write(body)
  req.end()
}

function getDockedY(displayBounds: Rectangle, winHeight = WIDGET_HEIGHT): number {
  return Math.round(displayBounds.y + displayBounds.height - winHeight)
}

function getPillHeight(state?: TaskbarState | null): number {
  if (state?.pill_height_dip && state.pill_height_dip > 0) {
    return state.pill_height_dip
  }
  return state?.taskbar_style === 'win10' ? 32 : PILL_HEIGHT
}

function sendTaskbarLayout(win: BrowserWindow | null, state?: TaskbarState | null): void {
  if (!win || win.isDestroyed()) return
  const style: 'win10' | 'win11' = state?.taskbar_style === 'win10' ? 'win10' : 'win11'
  const pillHeight = getPillHeight(state)
  win.webContents.send('widget:taskbar-layout', { style, pillHeight })
}

function computeLiveDockedY(state: TaskbarState): number {
  const primary = screen.getPrimaryDisplay().bounds
  const heightDip = state.height_dip > 0 ? state.height_dip : state.taskbar_style === 'win10' ? 40 : 48
  const pillHeight = getPillHeight(state)
  const monBottom =
    state.mon_bottom_dip > 0 ? state.mon_bottom_dip : primary.y + primary.height
  const trayTop = state.top_dip > 0 ? state.top_dip : monBottom - heightDip
  const pillTopTarget = trayTop + Math.round((heightDip - pillHeight) / 2)
  return Math.round(pillTopTarget - (WIDGET_HEIGHT - PILL_BOTTOM_PAD - pillHeight))
}

function computeAnchoredX(state: TaskbarState, fallbackX: number): number {
  const primary = screen.getPrimaryDisplay().bounds
  const minAnchorX = primary.x + PILL_WIDTH + START_BUTTON_GAP + 8
  if (
    state.taskbar_style !== 'win10' &&
    state.start_left_dip !== null &&
    Number.isFinite(state.start_left_dip) &&
    state.start_left_dip >= minAnchorX
  ) {
    const anchored = Math.round(
      state.start_left_dip - START_BUTTON_GAP - (WIDGET_WIDTH + PILL_WIDTH) / 2
    )
    return Math.max(
      primary.x,
      Math.min(primary.x + primary.width - WIDGET_WIDTH, anchored)
    )
  }
  if (
    state.tray_notify_left_dip !== null &&
    state.tray_notify_left_dip !== undefined &&
    Number.isFinite(state.tray_notify_left_dip) &&
    state.tray_notify_left_dip >= minAnchorX
  ) {
    const anchored = Math.round(
      state.tray_notify_left_dip - START_BUTTON_GAP - (WIDGET_WIDTH + PILL_WIDTH) / 2
    )
    return Math.max(
      primary.x,
      Math.min(primary.x + primary.width - WIDGET_WIDTH, anchored)
    )
  }
  return fallbackX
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

function getFallbackPosition(): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  return clampPositionToTaskbar(null, allBounds, primary)
}

function getInitialPosition(): { x: number; y: number } {
  const base = getFallbackPosition()
  if (lastTaskbarState?.found) {
    return {
      x: computeAnchoredX(lastTaskbarState, base.x),
      y: computeLiveDockedY(lastTaskbarState)
    }
  }
  return base
}

function clearInitialStateFallbackTimer(): void {
  if (initialStateFallbackTimer) {
    clearTimeout(initialStateFallbackTimer)
    initialStateFallbackTimer = null
  }
}

function canWidgetBeShown(): boolean {
  return (
    isWidgetEnabled() &&
    !hiddenForScreensaver &&
    !hiddenByTaskbar &&
    receivedInitialTaskbarState
  )
}

function sendTaskbarVisibility(win: BrowserWindow | null, visible: boolean): void {
  if (!win || win.isDestroyed()) return
  win.webContents.send('widget:taskbar-visibility', visible)
}

function moveIfChanged(win: BrowserWindow, targetX: number, targetY: number): void {
  const [curX, curY] = win.getPosition()
  if (Math.abs(targetX - curX) >= 2 || Math.abs(targetY - curY) >= 2) {
    win.setPosition(targetX, targetY)
  }
}

function redockWidgetToTaskbar(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  const base = getFallbackPosition()
  const targetX = lastTaskbarState?.found
    ? computeAnchoredX(lastTaskbarState, base.x)
    : base.x
  const targetY = lastTaskbarState?.found ? computeLiveDockedY(lastTaskbarState) : base.y
  moveIfChanged(win, targetX, targetY)
  if (canWidgetBeShown() && win.isVisible() && !isWidgetExpanded) {
    syncWidgetZOrder(false)
  }
}

export function applyTaskbarState(state: TaskbarState): void {
  lastTaskbarState = state
  receivedInitialTaskbarState = true
  clearInitialStateFallbackTimer()

  const win = getWidgetWindow()
  if (!win) return

  if (!isWidgetEnabled() || hiddenForScreensaver) {
    if (win.isVisible()) win.hide()
    return
  }

  if (!state.found) {
    if (hiddenByTaskbar) {
      hiddenByTaskbar = false
      const base = getFallbackPosition()
      moveIfChanged(win, base.x, base.y)
      win.showInactive()
      sendTaskbarLayout(win, state)
  sendTaskbarVisibility(win, true)
    }
    return
  }

  const base = getFallbackPosition()
  const targetX = computeAnchoredX(state, base.x)
  const targetY = computeLiveDockedY(state)

  if (!state.visible) {
    if (isWidgetExpanded && win.isFocused()) {
      return
    }
    hiddenByTaskbar = true
    isWidgetExpanded = false
    if (!win.isDestroyed()) {
      win.webContents.send('widget:collapse')
      sendTaskbarVisibility(win, false)
      win.setIgnoreMouseEvents(true, { forward: true })
      if (win.isVisible()) {
        win.hide()
      }
    }
    syncWidgetZOrder(false)
    return
  }

  // Taskbar is visible: seat cleanly and show immediately (on win32, keep live slide Y untouched)
  const wasHidden = hiddenByTaskbar || !win.isVisible()
  hiddenByTaskbar = false
  if (wasHidden) {
    moveIfChanged(win, targetX, targetY)
    win.showInactive()
  } else if (!isWidgetExpanded) {
    if (process.platform === 'win32') {
      const [, curY] = win.getPosition()
      moveIfChanged(win, targetX, curY)
    } else {
      moveIfChanged(win, targetX, targetY)
    }
  }
  sendTaskbarLayout(win, state)
  sendTaskbarVisibility(win, true)
  if (!isWidgetExpanded) {
    syncWidgetZOrder(false)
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
  sseReconnectAttempts = 0

  const connect = (): void => {
    const win = getWidgetWindow()
    if (sseStopped || !isWidgetEnabled() || !win) return

    let streamUrl: URL
    try {
      streamUrl = new URL(`${getBackendUrl()}/api/system/taskbar/stream`)
      streamUrl.searchParams.set('exclude_pid', String(process.pid))
      const hwnd = getNativeHwndInt(win)
      if (hwnd) {
        streamUrl.searchParams.set('widget_hwnd', String(hwnd))
      }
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

        sseReconnectAttempts = 0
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
    const delay =
      sseReconnectAttempts < SSE_FAST_RETRIES ? SSE_FAST_RECONNECT_MS : SSE_RECONNECT_MS
    sseReconnectAttempts += 1
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null
      connect()
    }, delay)
  }

  connect()
}

function clearGuards(): void {
  stopTaskbarStream()
  clearInitialStateFallbackTimer()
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
  if (process.platform === 'win32') {
    receivedInitialTaskbarState = lastTaskbarState !== null
    hiddenByTaskbar = lastTaskbarState ? !lastTaskbarState.visible : true
  } else {
    receivedInitialTaskbarState = true
    hiddenByTaskbar = false
  }

  const pos = getInitialPosition()
  const win = new BrowserWindow({
    title: 'Soundlex',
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
    // Use normal topmost level so Start Menu, context menus, and tooltips stay above the widget
    win.setAlwaysOnTop(true, 'normal')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })
  } catch {
    // Ignore platform-specific flags
  }

  // Click-through everywhere outside interactive widget capsule/card
  win.setIgnoreMouseEvents(true, { forward: true })

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('player:state-updated', getLatestPlayerState())
      sendTaskbarLayout(win, lastTaskbarState)
      sendTaskbarVisibility(win, !hiddenByTaskbar)
    }
  })

  win.once('ready-to-show', () => {
    if (!win.isDestroyed() && canWidgetBeShown()) {
      redockWidgetToTaskbar(win)
      win.showInactive()
      sendTaskbarLayout(win, lastTaskbarState)
      sendTaskbarVisibility(win, true)
      syncWidgetZOrder(false)
    }
  })

  win.on('show', () => {
    if (!isWidgetExpanded) {
      syncWidgetZOrder(false)
    }
  })

  win.on('blur', () => {
    isWidgetExpanded = false
    if (lastTaskbarState?.found && !lastTaskbarState.visible) {
      hiddenByTaskbar = true
      if (!win.isDestroyed()) {
        win.webContents.send('widget:collapse')
        sendTaskbarVisibility(win, false)
        win.setIgnoreMouseEvents(true, { forward: true })
        if (win.isVisible()) {
          win.hide()
        }
      }
      syncWidgetZOrder(false)
      return
    }
    syncWidgetZOrder(false)
  })

  clearGuards()
  displayMetricsListener = () => redockWidgetToTaskbar(win)
  screen.on('display-metrics-changed', displayMetricsListener)

  if (process.platform === 'win32' && !receivedInitialTaskbarState) {
    initialStateFallbackTimer = setTimeout(() => {
      initialStateFallbackTimer = null
      if (!receivedInitialTaskbarState && isWidgetEnabled() && !hiddenForScreensaver) {
        const active = getWidgetWindow()
        if (active) {
          receivedInitialTaskbarState = true
          hiddenByTaskbar = false
          redockWidgetToTaskbar(active)
          active.showInactive()
          sendTaskbarVisibility(active, true)
        }
      }
    }, INITIAL_STATE_FALLBACK_MS)
  }

  win.on('closed', () => {
    clearGuards()
    widgetWindow = null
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
  const next = Boolean(expanded)
  isWidgetExpanded = next
  const win = getWidgetWindow()
  if (!win) return
  if (next) {
    if (lastTaskbarState?.found) {
      const base = getFallbackPosition()
      const restingState: TaskbarState = {
        ...lastTaskbarState,
        top_dip:
          lastTaskbarState.mon_bottom_dip > 0 && lastTaskbarState.height_dip > 0
            ? lastTaskbarState.mon_bottom_dip - lastTaskbarState.height_dip
            : lastTaskbarState.top_dip
      }
      moveIfChanged(win, computeAnchoredX(restingState, base.x), computeLiveDockedY(restingState))
    }
    syncWidgetZOrder(true)
    try {
      win.moveTop()
    } catch {
      // Ignore errors
    }
  } else {
    syncWidgetZOrder(false)
  }
}

export function setWidgetHiddenForScreensaver(hidden: boolean): void {
  hiddenForScreensaver = hidden
  const win = getWidgetWindow()
  if (!win) return

  if (hidden) {
    isWidgetExpanded = false
    win.webContents.send('widget:collapse')
    if (win.isVisible()) win.hide()
    syncWidgetZOrder(false)
  } else if (canWidgetBeShown()) {
    redockWidgetToTaskbar(win)
    win.showInactive()
    sendTaskbarLayout(win, lastTaskbarState)
    sendTaskbarVisibility(win, true)
    syncWidgetZOrder(false)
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
    clearInitialStateFallbackTimer()
    isWidgetExpanded = false
    stopTaskbarStream()
    if (win) {
      win.webContents.send('widget:collapse')
      if (win.isVisible()) win.hide()
    }
  } else {
    if (!win) {
      createWidgetWindow()
    } else {
      startTaskbarStream()
      if (!hiddenForScreensaver) {
        if (!lastTaskbarState || !lastTaskbarState.found || lastTaskbarState.visible) {
          hiddenByTaskbar = false
          receivedInitialTaskbarState = true
          redockWidgetToTaskbar(win)
          win.showInactive()
          sendTaskbarLayout(win, lastTaskbarState)
          sendTaskbarVisibility(win, true)
          syncWidgetZOrder(false)
        }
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
  win.setIgnoreMouseEvents(ignore, { forward: true })
}

// Dragging is intentionally disabled so the pill stays permanently locked left of the Start button.
export function startWidgetDrag(_screenX: number, _screenY: number): void {
  // No-op
}

export function moveWidgetDrag(_screenX: number, _screenY: number): void {
  // No-op
}

export function endWidgetDrag(): void {
  // No-op
}

export function destroyWidgetWindow(): void {
  clearGuards()
  const win = getWidgetWindow()
  if (win) {
    win.destroy()
  }
  widgetWindow = null
  isWidgetExpanded = false
}
