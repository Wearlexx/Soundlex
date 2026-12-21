import { app, BrowserWindow, screen, type Rectangle } from 'electron'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { getBackendUrl } from './backend'
import { getLatestPlayerState } from './ipc'

export const WIDGET_WIDTH = 360
export const WIDGET_HEIGHT = 412
export const PILL_WIDTH = 248
const START_BUTTON_GAP = 8
const BOUNDS_VERSION = 2
const DEFAULT_TRAY_OFFSET = 180
const SSE_RECONNECT_MS = 2000
const HIDE_ANIM_MS = 180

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
  mon_bottom_dip: number
  height_dip: number
  visible_height_dip: number
  start_left_dip: number | null
  scale: number
}

let widgetWindow: BrowserWindow | null = null
let dragState: DragState | null = null
let displayMetricsListener: (() => void) | null = null
let pendingHideTimer: ReturnType<typeof setTimeout> | null = null

let widgetEnabled: boolean | null = null
let hiddenForScreensaver = false
let hiddenByTaskbar = false
let isWidgetExpanded = false
let lastTaskbarState: TaskbarState | null = null
let userManualDragOffset: number | null = null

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

function computeRestingDockedY(state: TaskbarState): number {
  const heightDip = state.height_dip > 0 ? state.height_dip : 48
  const monBottom =
    state.mon_bottom_dip > 0
      ? state.mon_bottom_dip
      : screen.getPrimaryDisplay().bounds.y + screen.getPrimaryDisplay().bounds.height
  const restingTop = monBottom - heightDip
  const pillTopTarget = restingTop + Math.max(0, Math.round((heightDip - 40) / 2))
  return Math.round(pillTopTarget - (WIDGET_HEIGHT - 44))
}

function computeAnchoredX(state: TaskbarState, fallbackX: number): number {
  const primary = screen.getPrimaryDisplay().bounds
  if (
    state.start_left_dip !== null &&
    Number.isFinite(state.start_left_dip) &&
    state.start_left_dip >= PILL_WIDTH + 16
  ) {
    const anchored = Math.round(
      state.start_left_dip - START_BUTTON_GAP - (WIDGET_WIDTH + PILL_WIDTH) / 2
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

function getInitialPosition(): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  const saved = readSavedConfig()
  const base = clampPositionToTaskbar(saved.x, allBounds, primary)
  if (lastTaskbarState?.found) {
    return {
      x: computeAnchoredX(lastTaskbarState, base.x),
      y: computeRestingDockedY(lastTaskbarState)
    }
  }
  return base
}

function canWidgetBeShown(): boolean {
  return isWidgetEnabled() && !hiddenForScreensaver && !hiddenByTaskbar
}

function cancelPendingHide(): void {
  if (pendingHideTimer) {
    clearTimeout(pendingHideTimer)
    pendingHideTimer = null
  }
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
  const [currentX] = win.getPosition()
  const primary = screen.getPrimaryDisplay().bounds
  const allBounds = screen.getAllDisplays().map((d) => d.bounds)
  const base = clampPositionToTaskbar(userManualDragOffset ?? currentX, allBounds, primary)
  const targetX =
    lastTaskbarState?.found && lastTaskbarState.start_left_dip !== null
      ? computeAnchoredX(lastTaskbarState, base.x)
      : base.x
  const targetY = lastTaskbarState?.found ? computeRestingDockedY(lastTaskbarState) : base.y
  moveIfChanged(win, targetX, targetY)
  if (canWidgetBeShown() && win.isVisible() && !isWidgetExpanded) {
    syncWidgetZOrder(false)
  }
}

export function applyTaskbarState(state: TaskbarState): void {
  lastTaskbarState = state
  const win = getWidgetWindow()
  if (!win) return

  if (!isWidgetEnabled() || hiddenForScreensaver) {
    cancelPendingHide()
    if (win.isVisible()) win.hide()
    return
  }

  if (!state.found) {
    cancelPendingHide()
    if (hiddenByTaskbar) {
      hiddenByTaskbar = false
      win.showInactive()
      sendTaskbarVisibility(win, true)
    }
    return
  }

  // Always compute resting Y (never chase mid-animation top_dip) and Start-anchored X
  const [curX] = win.getPosition()
  const targetX = computeAnchoredX(state, curX)
  const targetY = computeRestingDockedY(state)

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
    }
    syncWidgetZOrder(false)
    if (!pendingHideTimer && win.isVisible()) {
      pendingHideTimer = setTimeout(() => {
        pendingHideTimer = null
        const active = getWidgetWindow()
        if (active && hiddenByTaskbar && active.isVisible()) {
          active.hide()
        }
      }, HIDE_ANIM_MS)
    }
    return
  }

  // Taskbar is visible: cancel any pending fade-hide, place at exact resting coordinates, and show smoothly
  cancelPendingHide()
  if (!dragState) {
    moveIfChanged(win, targetX, targetY)
  }

  const wasHidden = hiddenByTaskbar || !win.isVisible()
  hiddenByTaskbar = false
  if (wasHidden) {
    win.showInactive()
  }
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
  cancelPendingHide()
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
      sendTaskbarVisibility(win, !hiddenByTaskbar)
    }
  })

  win.once('ready-to-show', () => {
    if (!win.isDestroyed() && canWidgetBeShown()) {
      win.showInactive()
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
        cancelPendingHide()
        pendingHideTimer = setTimeout(() => {
          pendingHideTimer = null
          const active = getWidgetWindow()
          if (active && hiddenByTaskbar && active.isVisible()) {
            active.hide()
          }
        }, HIDE_ANIM_MS)
      }
      syncWidgetZOrder(false)
      return
    }
    syncWidgetZOrder(false)
  })

  clearGuards()
  displayMetricsListener = () => redockWidgetToTaskbar(win)
  screen.on('display-metrics-changed', displayMetricsListener)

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
  const next = Boolean(expanded)
  isWidgetExpanded = next
  const win = getWidgetWindow()
  if (!win) return
  if (next) {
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
    cancelPendingHide()
    isWidgetExpanded = false
    win.webContents.send('widget:collapse')
    if (win.isVisible()) win.hide()
    syncWidgetZOrder(false)
  } else if (canWidgetBeShown()) {
    redockWidgetToTaskbar(win)
    win.showInactive()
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
    cancelPendingHide()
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
        sendTaskbarVisibility(win, true)
        syncWidgetZOrder(false)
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
  const targetY = lastTaskbarState?.found ? computeRestingDockedY(lastTaskbarState) : pos.y
  userManualDragOffset = pos.x
  win.setPosition(pos.x, targetY)
}

export function endWidgetDrag(): void {
  const win = getWidgetWindow()
  if (win && dragState) {
    const [x] = win.getPosition()
    saveConfig({ x })
  }
  dragState = null
  if (!isWidgetExpanded) {
    syncWidgetZOrder(false)
  }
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
