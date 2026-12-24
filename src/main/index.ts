import { app, BrowserWindow, globalShortcut, protocol, screen, type Tray } from 'electron'
import fs from 'fs'
import path from 'path'
import { closeDatabase, getDbPath, getTableNames, initDatabase } from './db'
import { startPythonBackend, stopPythonBackend } from './backend'
import { destroyDiscordRpc, initDiscordRpc } from './discord'
import { dispatchPlayerCommand, registerIpcHandlers } from './ipc'
import { initSystemSettings } from './systemSettings'
import { destroyAutoUpdater, initAutoUpdater } from './updater'
import {
  destroyScreensaverWindow,
  openScreensaverWindow,
  setScreensaverMainWindowGetter,
  setScreensaverQuitting
} from './screensaver'
import { createAppTray, destroyAppTray } from './tray'
import {
  createWidgetWindow,
  destroyWidgetWindow,
  isWidgetEnabled,
  toggleWidgetVisibility
} from './widget'

// Register custom privileged protocol for safe local audio/cover playback under sandbox: true
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
])

const isSmokeTest = process.argv.includes('--smoke-test')
const startHidden = process.argv.includes('--hidden')
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false

app.setName('Soundlex')
if (process.platform === 'win32') {
  app.setAppUserModelId('com.soundlex.app')
}

const singleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock()

if (!singleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
}

function getMediaMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  switch (ext) {
    case '.mp3':
      return 'audio/mpeg'
    case '.flac':
      return 'audio/flac'
    case '.wav':
      return 'audio/wav'
    case '.m4a':
    case '.mp4':
      return 'audio/mp4'
    case '.ogg':
    case '.oga':
      return 'audio/ogg'
    case '.opus':
      return 'audio/opus'
    case '.aac':
      return 'audio/aac'
    case '.webm':
      return 'audio/webm'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.png':
      return 'image/png'
    case '.webp':
      return 'image/webp'
    case '.gif':
      return 'image/gif'
    case '.svg':
      return 'image/svg+xml'
    default:
      return 'application/octet-stream'
  }
}

function createFileWebStream(
  filePath: string,
  start?: number,
  end?: number
): ReadableStream<Uint8Array> {
  const options =
    start !== undefined && end !== undefined ? { start, end } : undefined
  const nodeStream = fs.createReadStream(filePath, options)
  let closed = false

  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk: string | Buffer) => {
        if (closed) return
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
        const view = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
        try {
          controller.enqueue(view)
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            nodeStream.pause()
          }
        } catch {
          closed = true
          nodeStream.destroy()
        }
      })

      nodeStream.on('end', () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // Stream already closed or cancelled
        }
      })

      nodeStream.on('error', (err) => {
        if (closed) return
        closed = true
        try {
          controller.error(err)
        } catch {
          // Stream already closed or cancelled
        }
      })
    },
    pull() {
      if (!closed) {
        nodeStream.resume()
      }
    },
    cancel() {
      closed = true
      nodeStream.destroy()
    }
  })
}

function registerMediaProtocol(): void {
  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url)
      const encodedPath = url.searchParams.get('path')
      if (!encodedPath) {
        return new Response('Missing file path', { status: 400 })
      }
      const resolvedPath = path.normalize(encodedPath)

      let stat: fs.Stats
      try {
        stat = await fs.promises.stat(resolvedPath)
      } catch {
        return new Response('File not found', { status: 404 })
      }
      if (!stat.isFile()) {
        return new Response('File not found', { status: 404 })
      }

      const fileSize = stat.size
      const headers = new Headers({
        'Accept-Ranges': 'bytes',
        'Content-Type': getMediaMimeType(resolvedPath),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges'
      })

      const isHead = request.method.toUpperCase() === 'HEAD'
      const rangeHeader = request.headers.get('range')

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
        if (!match || fileSize === 0) {
          headers.set('Content-Range', `bytes */${fileSize}`)
          return new Response(null, { status: 416, headers })
        }

        const startStr = match[1]
        const endStr = match[2]
        let start: number
        let end: number

        if (startStr === '' && endStr === '') {
          headers.set('Content-Range', `bytes */${fileSize}`)
          return new Response(null, { status: 416, headers })
        } else if (startStr === '') {
          const suffixLength = Number.parseInt(endStr, 10)
          if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
            headers.set('Content-Range', `bytes */${fileSize}`)
            return new Response(null, { status: 416, headers })
          }
          start = Math.max(0, fileSize - suffixLength)
          end = fileSize - 1
        } else {
          start = Number.parseInt(startStr, 10)
          end = endStr === '' ? fileSize - 1 : Number.parseInt(endStr, 10)
          if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            start < 0 ||
            start >= fileSize ||
            end < start
          ) {
            headers.set('Content-Range', `bytes */${fileSize}`)
            return new Response(null, { status: 416, headers })
          }
          end = Math.min(end, fileSize - 1)
        }

        const chunkSize = end - start + 1
        headers.set('Content-Range', `bytes ${start}-${end}/${fileSize}`)
        headers.set('Content-Length', String(chunkSize))

        return new Response(
          isHead ? null : createFileWebStream(resolvedPath, start, end),
          { status: 206, headers }
        )
      }

      headers.set('Content-Length', String(fileSize))
      if (isHead) {
        return new Response(null, { status: 200, headers })
      }
      if (fileSize === 0) {
        return new Response(new Uint8Array(0), { status: 200, headers })
      }
      return new Response(createFileWebStream(resolvedPath), { status: 200, headers })
    } catch {
      return new Response('Invalid media request', { status: 400 })
    }
  })
}

function resolveWindowIcon(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'icon.png')]
    : [path.resolve(app.getAppPath(), 'build', 'icon.png')]
  return candidates.find((p) => fs.existsSync(p))
}

function getUiZoomFile(): string {
  return path.join(app.getPath('userData'), 'ui-zoom.json')
}

function readUiZoomOverride(): number | null {
  try {
    const raw = fs.readFileSync(getUiZoomFile(), 'utf-8')
    const parsed = JSON.parse(raw) as { zoom?: unknown }
    if (typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)) {
      return Math.max(0.6, Math.min(1.4, Math.round(parsed.zoom * 100) / 100))
    }
  } catch {
    // No saved override
  }
  return null
}

function writeUiZoomOverride(zoom: number | null): void {
  try {
    fs.writeFileSync(getUiZoomFile(), JSON.stringify({ zoom }), 'utf-8')
  } catch {
    // Ignore write failures
  }
}

function computeAutoZoom(workArea: { width: number; height: number }): number {
  const ratio = Math.min(workArea.width / 1366, workArea.height / 760)
  return Math.max(0.8, Math.min(1, Math.round(ratio * 100) / 100))
}

function createMainWindow(): BrowserWindow {
  const iconPath = resolveWindowIcon()
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const wa = display.workAreaSize
  const width = Math.min(1280, Math.round(wa.width * 0.92))
  const height = Math.min(820, Math.round(wa.height * 0.92))
  const minWidth = Math.min(720, wa.width)
  const minHeight = Math.min(500, wa.height)

  const win = new BrowserWindow({
    title: 'Soundlex',
    width,
    height,
    minWidth,
    minHeight,
    center: true,
    frame: false,
    transparent: false,
    backgroundColor: '#07080d',
    roundedCorners: true,
    hasShadow: true,
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  const applyZoomForWindow = (): void => {
    if (win.isDestroyed()) return
    const override = readUiZoomOverride()
    const currentWa = screen.getDisplayMatching(win.getBounds()).workAreaSize
    win.webContents.setZoomFactor(override ?? computeAutoZoom(currentWa))
  }

  win.webContents.on('did-finish-load', () => {
    applyZoomForWindow()
  })

  if (!isSmokeTest) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
      const key = input.key
      if (key === '=' || key === '+' || key === 'Add') {
        const current = win.webContents.getZoomFactor()
        const next = Math.max(0.6, Math.min(1.4, Math.round((current + 0.1) * 100) / 100))
        win.webContents.setZoomFactor(next)
        writeUiZoomOverride(next)
        event.preventDefault()
      } else if (key === '-' || key === '_' || key === 'Subtract') {
        const current = win.webContents.getZoomFactor()
        const next = Math.max(0.6, Math.min(1.4, Math.round((current - 0.1) * 100) / 100))
        win.webContents.setZoomFactor(next)
        writeUiZoomOverride(next)
        event.preventDefault()
      } else if (key === '0') {
        writeUiZoomOverride(null)
        const currentWa = screen.getDisplayMatching(win.getBounds()).workAreaSize
        win.webContents.setZoomFactor(computeAutoZoom(currentWa))
        event.preventDefault()
      }
    })

    const onDisplayMetricsChanged = (): void => {
      if (win.isDestroyed()) return
      if (readUiZoomOverride() === null) {
        const currentWa = screen.getDisplayMatching(win.getBounds()).workAreaSize
        win.webContents.setZoomFactor(computeAutoZoom(currentWa))
      }
    }
    screen.on('display-metrics-changed', onDisplayMetricsChanged)
    win.once('closed', () => {
      screen.removeListener('display-metrics-changed', onDisplayMetricsChanged)
    })
  }

  win.once('ready-to-show', () => {
    if (!isSmokeTest && !startHidden) {
      win.show()
    }
  })

  win.on('maximize', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('window:maximized-changed', true)
    }
  })

  win.on('unmaximize', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('window:maximized-changed', false)
    }
  })

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })

  const consoleErrors: string[] = []
  if (isSmokeTest) {
    win.webContents.on('console-message', (_event, level, message) => {
      // level 3 = error
      if (level >= 3) {
        consoleErrors.push(message)
      }
    })
    win.webContents.on('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const tables = getTableNames()
          const requiredTables = ['play_history', 'playlist_tracks', 'playlists', 'tracks']
          const missingTables = requiredTables.filter((t) => !tables.includes(t))
          if (missingTables.length > 0) {
            throw new Error(`Missing SQLite tables: ${missingTables.join(', ')}`)
          }

          const mm = await import('music-metadata')
          if (typeof mm.parseFile !== 'function') {
            throw new Error('music-metadata parseFile export not found')
          }

          const rendererCheck = (await win.webContents.executeJavaScript(`
            (() => {
              const root = document.getElementById('root');
              return {
                hasApi: typeof window.api === 'object' && window.api !== null,
                hasWindowApi: typeof window.api?.window?.closeToTray === 'function',
                hasTracksApi: typeof window.api?.tracks?.importFiles === 'function',
                hasPlaylistsApi: typeof window.api?.playlists?.create === 'function',
                rootHtmlLength: root ? root.innerHTML.length : 0,
                title: document.title
              };
            })()
          `)) as {
            hasApi: boolean
            hasWindowApi: boolean
            hasTracksApi: boolean
            hasPlaylistsApi: boolean
            rootHtmlLength: number
            title: string
          }

          if (!rendererCheck.hasApi || !rendererCheck.hasWindowApi || !rendererCheck.hasTracksApi || !rendererCheck.hasPlaylistsApi) {
            throw new Error(`window.api bridge check failed: ${JSON.stringify(rendererCheck)}`)
          }
          if (rendererCheck.rootHtmlLength === 0) {
            throw new Error('Renderer #root is empty')
          }
          if (consoleErrors.length > 0) {
            throw new Error(`Renderer console errors: ${consoleErrors.join(' | ')}`)
          }

          const summary = {
            status: 'OK',
            dbPath: getDbPath(),
            tables,
            trayCreated: tray !== null,
            musicMetadataLoaded: true,
            renderer: rendererCheck
          }
          console.log(`SMOKE_TEST_PASS ${JSON.stringify(summary)}`)
          isQuitting = true
          closeDatabase()
          app.exit(0)
        } catch (err) {
          console.error('SMOKE_TEST_FAIL', err)
          isQuitting = true
          closeDatabase()
          app.exit(1)
        }
      }, 600)
    })
  }

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(async () => {
  initDatabase()
  registerMediaProtocol()
  if (!isSmokeTest) {
    await startPythonBackend()
  }
  registerIpcHandlers(() => mainWindow)

  mainWindow = createMainWindow()
  setScreensaverMainWindowGetter(() => mainWindow)
  if (!isSmokeTest) {
    initDiscordRpc(() => mainWindow)
    initAutoUpdater(
      () => mainWindow,
      () => {
        isQuitting = true
        setScreensaverQuitting(true)
      }
    )
    if (isWidgetEnabled()) {
      createWidgetWindow()
    }
    initSystemSettings(() => mainWindow)
  }
  tray = createAppTray({
    getMainWindow: () => mainWindow,
    onTogglePlay: () => dispatchPlayerCommand(() => mainWindow, { type: 'togglePlay' }),
    onPrev: () => dispatchPlayerCommand(() => mainWindow, { type: 'prev' }),
    onNext: () => dispatchPlayerCommand(() => mainWindow, { type: 'next' }),
    onSetEffectPreset: (preset) =>
      dispatchPlayerCommand(() => mainWindow, { type: 'setEffectPreset', preset }),
    onOpenScreensaver: () => openScreensaverWindow(),
    onToggleWidget: () => {
      toggleWidgetVisibility(mainWindow)
    },
    onQuit: () => {
      isQuitting = true
      setScreensaverQuitting(true)
      app.quit()
    }
  })

  app.on('activate', () => {
    if (!mainWindow) {
      mainWindow = createMainWindow()
    } else {
      mainWindow.show()
      mainWindow.focus()
    }
  })
})

app.on('before-quit', () => {
  isQuitting = true
  setScreensaverQuitting(true)
  globalShortcut.unregisterAll()
  destroyAutoUpdater()
  void destroyDiscordRpc()
  destroyScreensaverWindow()
  destroyWidgetWindow()
  stopPythonBackend()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  destroyAutoUpdater()
  void destroyDiscordRpc()
  destroyScreensaverWindow()
  destroyWidgetWindow()
  stopPythonBackend()
  closeDatabase()
  destroyAppTray()
  tray = null
})

app.on('window-all-closed', () => {
  // Keep app alive in tray on all desktop platforms unless explicitly quitting
  if (isQuitting) {
    app.quit()
  }
})
