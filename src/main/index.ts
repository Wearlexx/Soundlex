import { app, BrowserWindow, globalShortcut, net, protocol, type Tray } from 'electron'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { closeDatabase, getDbPath, getTableNames, initDatabase } from './db'
import { startPythonBackend, stopPythonBackend } from './backend'
import { dispatchPlayerCommand, registerIpcHandlers } from './ipc'
import {
  destroyScreensaverWindow,
  openScreensaverWindow,
  setScreensaverQuitting,
  toggleScreensaverWindow
} from './screensaver'
import { createAppTray } from './tray'
import { createWidgetWindow, destroyWidgetWindow, toggleWidgetVisibility } from './widget'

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
let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false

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

function registerMediaProtocol(): void {
  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url)
      const encodedPath = url.searchParams.get('path')
      if (!encodedPath) {
        return new Response('Missing file path', { status: 400 })
      }
      const resolvedPath = path.normalize(encodedPath)
      if (!fs.existsSync(resolvedPath)) {
        return new Response('File not found', { status: 404 })
      }
      const upstream = await net.fetch(pathToFileURL(resolvedPath).toString())
      const headers = new Headers(upstream.headers)
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers
      })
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

function createMainWindow(): BrowserWindow {
  const iconPath = resolveWindowIcon()
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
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

  win.once('ready-to-show', () => {
    if (!isSmokeTest) {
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
          const requiredTables = ['playlist_tracks', 'playlists', 'tracks']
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
  if (!isSmokeTest) {
    createWidgetWindow()
    globalShortcut.register('Alt+S', () => {
      toggleScreensaverWindow()
    })
  }
  tray = createAppTray({
    getMainWindow: () => mainWindow,
    onTogglePlay: () => dispatchPlayerCommand(() => mainWindow, { type: 'togglePlay' }),
    onOpenScreensaver: () => openScreensaverWindow(),
    onToggleWidget: () => {
      toggleWidgetVisibility()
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
  destroyScreensaverWindow()
  destroyWidgetWindow()
  stopPythonBackend()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  destroyScreensaverWindow()
  destroyWidgetWindow()
  stopPythonBackend()
  closeDatabase()
  if (tray) {
    tray.destroy()
    tray = null
  }
})

app.on('window-all-closed', () => {
  // Keep app alive in tray on all desktop platforms unless explicitly quitting
  if (isQuitting) {
    app.quit()
  }
})
