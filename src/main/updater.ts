import { app, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '@shared/types'
import { stopPythonBackend } from './backend'
import { destroyScreensaverWindow } from './screensaver'
import { destroyWidgetWindow } from './widget'
import { getSystemSettings } from './systemSettings'

const STARTUP_CHECK_DELAY_MS = 6000
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours
const CLOUD_UPDATES_URL = 'https://2-26-80-220.sslip.io/api/updates/desktop'
const GITHUB_FEED_OPTIONS = {
  provider: 'github' as const,
  owner: 'Wearlexx',
  repo: 'Soundlex'
}

let mainWindowGetter: (() => BrowserWindow | null) | null = null
let prepareQuitCb: (() => void) | null = null
let listenersAttached = false
let startupTimer: ReturnType<typeof setTimeout> | null = null
let periodicTimer: ReturnType<typeof setInterval> | null = null
let silentCheckInProgress = false

let currentStatus: UpdateStatus = {
  state: 'idle',
  currentVersion: app.getVersion(),
  supported: app.isPackaged
}

function stripHtmlNotes(raw: unknown): string | undefined {
  if (!raw) return undefined
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => (typeof item === 'object' && item && 'note' in item ? String(item.note ?? '') : ''))
      .join('\n')
  }
  const cleaned = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return undefined
  return cleaned.length > 260 ? `${cleaned.slice(0, 257)}…` : cleaned
}

function formatUpdaterError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const lower = raw.toLowerCase()
  if (
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('net::') ||
    lower.includes('timeout') ||
    lower.includes('network')
  ) {
    return 'Нет соединения с GitHub для проверки обновлений'
  }
  if (lower.includes('404')) {
    return 'Релизы обновлений на GitHub пока не найдены'
  }
  const singleLine = raw.replace(/\s+/g, ' ').trim()
  return singleLine ? singleLine.slice(0, 180) : 'Не удалось проверить обновления'
}

function emitStatus(next: UpdateStatus): void {
  currentStatus = next
  const win = mainWindowGetter?.()
  if (win && !win.isDestroyed()) {
    win.webContents.send('updater:status-changed', next)
  }
}

export function setAutoDownloadEnabled(enabled: boolean): void {
  const flag = Boolean(enabled)
  autoUpdater.autoDownload = flag
  autoUpdater.autoInstallOnAppQuit = flag
}

function attachListeners(): void {
  if (listenersAttached) return
  listenersAttached = true

  const sys = getSystemSettings()
  autoUpdater.autoDownload = sys.autoUpdateEnabled
  autoUpdater.autoInstallOnAppQuit = sys.autoUpdateEnabled
  autoUpdater.allowPrerelease = false
  autoUpdater.setFeedURL({ provider: 'generic', url: CLOUD_UPDATES_URL })

  autoUpdater.on('checking-for-update', () => {
    if (silentCheckInProgress) return
    emitStatus({
      state: 'checking',
      currentVersion: app.getVersion(),
      supported: app.isPackaged
    })
  })

  autoUpdater.on('update-available', (info) => {
    silentCheckInProgress = false
    emitStatus({
      state: 'available',
      currentVersion: app.getVersion(),
      latestVersion: info.version,
      releaseNotes: stripHtmlNotes(info.releaseNotes),
      supported: app.isPackaged
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    const wasSilent = silentCheckInProgress
    silentCheckInProgress = false
    if (wasSilent) {
      currentStatus = {
        state: 'idle',
        currentVersion: app.getVersion(),
        latestVersion: info?.version,
        supported: app.isPackaged
      }
      return
    }
    emitStatus({
      state: 'not-available',
      currentVersion: app.getVersion(),
      latestVersion: info?.version,
      supported: app.isPackaged
    })
  })

  autoUpdater.on('download-progress', (p) => {
    silentCheckInProgress = false
    emitStatus({
      ...currentStatus,
      state: 'downloading',
      currentVersion: app.getVersion(),
      progress: Math.max(0, Math.min(100, Math.round(p.percent))),
      transferred: p.transferred,
      total: p.total,
      bytesPerSecond: p.bytesPerSecond,
      supported: app.isPackaged
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    silentCheckInProgress = false
    emitStatus({
      state: 'downloaded',
      currentVersion: app.getVersion(),
      latestVersion: info.version,
      releaseNotes: stripHtmlNotes(info.releaseNotes),
      progress: 100,
      supported: app.isPackaged
    })
  })

  autoUpdater.on('error', (err) => {
    const wasSilent = silentCheckInProgress
    silentCheckInProgress = false
    if (wasSilent) {
      currentStatus = {
        state: 'idle',
        currentVersion: app.getVersion(),
        supported: app.isPackaged
      }
      return
    }
    emitStatus({
      state: 'error',
      currentVersion: app.getVersion(),
      error: formatUpdaterError(err),
      supported: app.isPackaged
    })
  })
}

export function initAutoUpdater(
  getMainWindow: () => BrowserWindow | null,
  onPrepareQuit: () => void
): void {
  mainWindowGetter = getMainWindow
  prepareQuitCb = onPrepareQuit
  currentStatus = {
    state: 'idle',
    currentVersion: app.getVersion(),
    supported: app.isPackaged
  }

  attachListeners()
  destroyAutoUpdater()

  if (!app.isPackaged) {
    return
  }

  startupTimer = setTimeout(() => {
    startupTimer = null
    void checkForAppUpdates(true)
  }, STARTUP_CHECK_DELAY_MS)

  periodicTimer = setInterval(() => {
    void checkForAppUpdates(true)
  }, PERIODIC_CHECK_INTERVAL_MS)
}

export function destroyAutoUpdater(): void {
  if (startupTimer) {
    clearTimeout(startupTimer)
    startupTimer = null
  }
  if (periodicTimer) {
    clearInterval(periodicTimer)
    periodicTimer = null
  }
}

export function getUpdateStatus(): UpdateStatus {
  return currentStatus
}

export async function checkForAppUpdates(silent = false): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    const devStatus: UpdateStatus = {
      state: 'not-available',
      currentVersion: app.getVersion(),
      supported: false,
      error: 'Автообновление доступно только в установленной версии'
    }
    if (!silent) emitStatus(devStatus)
    else currentStatus = devStatus
    return devStatus
  }

  if (currentStatus.state === 'downloading' || currentStatus.state === 'downloaded') {
    return currentStatus
  }

  silentCheckInProgress = silent
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: CLOUD_UPDATES_URL })
    await autoUpdater.checkForUpdates()
  } catch {
    try {
      autoUpdater.setFeedURL(GITHUB_FEED_OPTIONS)
      await autoUpdater.checkForUpdates()
    } catch (err) {
      const wasSilent = silentCheckInProgress
      silentCheckInProgress = false
      if (!wasSilent) {
        emitStatus({
          state: 'error',
          currentVersion: app.getVersion(),
          error: formatUpdaterError(err),
          supported: true
        })
      } else {
        currentStatus = {
          state: 'idle',
          currentVersion: app.getVersion(),
          supported: true
        }
      }
    }
  }
  return currentStatus
}

export async function downloadAppUpdate(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    return getUpdateStatus()
  }
  if (currentStatus.state === 'downloading' || currentStatus.state === 'downloaded') {
    return currentStatus
  }

  emitStatus({
    ...currentStatus,
    state: 'downloading',
    currentVersion: app.getVersion(),
    progress: 0,
    error: undefined,
    supported: true
  })

  try {
    await autoUpdater.downloadUpdate()
  } catch (err) {
    emitStatus({
      state: 'error',
      currentVersion: app.getVersion(),
      error: formatUpdaterError(err),
      supported: true
    })
  }
  return currentStatus
}

export async function installAppUpdate(): Promise<void> {
  prepareQuitCb?.()
  destroyAutoUpdater()
  destroyScreensaverWindow()
  destroyWidgetWindow()
  stopPythonBackend()
  await new Promise((resolve) => setTimeout(resolve, 600))
  autoUpdater.quitAndInstall(false, true)
}
