import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import http from 'http'
import path from 'path'
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  deleteTrack,
  getAllPlaylists,
  getAllTracks,
  getDbPath,
  getPlaylistTracks,
  getSmartPlaylistTracks,
  getWrappedAnalytics,
  recordPlayHistory,
  removeTrackFromPlaylist,
  reorderPlaylistTracks,
  searchTracks,
  setPlaylistAutoSync,
  toggleTrackFavorite,
  updatePlayHistory,
  updateTrackMetadata,
  upsertTrack
} from './db'
import { getSystemSettings, updateSystemSettings } from './systemSettings'
import {
  clearWallpaper,
  getThemeConfig,
  resetThemeConfig,
  selectWallpaperFile,
  updateThemeConfig
} from './theme'
import { collectAudioFiles, extractTrackMetadata } from './metadata'
import { ensurePythonBackend, getBackendUrl } from './backend'
import { cancelOAuthLoopback, OAUTH_REDIRECT_URL, startOAuthLoopback } from './oauth'
import {
  checkForAppUpdates,
  downloadAppUpdate,
  getUpdateStatus,
  installAppUpdate
} from './updater'
import {
  getDiscordConfig,
  getDiscordStatus,
  reconnectDiscordRpc,
  setDiscordConfig,
  updateDiscordPresence
} from './discord'
import { updateWindowTaskbarState } from './taskbar'
import { updateTrayState } from './tray'
import {
  closeScreensaverWindow,
  getScreensaverWindow,
  isScreensaverOpen,
  minimizeScreensaverWindow,
  openScreensaverWindow,
  toggleScreensaverWindow
} from './screensaver'
import {
  endWidgetDrag,
  getWidgetWindow,
  isWidgetEnabled,
  moveWidgetDrag,
  setWidgetEnabled,
  setWidgetExpanded,
  setWidgetIgnoreMouseEvents,
  startWidgetDrag
} from './widget'
import type {
  AddUrlTrackInput,
  AnalyticsEffectMode,
  AnalyticsPeriod,
  AppInfo,
  DiscordConfig,
  DiscordStatus,
  ImportResult,
  PlayerCommand,
  PlayerSyncState,
  Playlist,
  RecordPlayInput,
  SmartPlaylistKind,
  SystemSettings,
  ThemeConfig,
  Track,
  TrackMetaUpdate,
  WrappedStats
} from '@shared/types'

let latestPlayerState: PlayerSyncState = {
  track: null,
  queue: [],
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.75,
  isMuted: false,
  shuffle: false,
  repeat: 'off',
  ambientColor: { r: 29, g: 185, b: 84 },
  sourceLabel: 'Soundlex',
  audioEffect: { preset: 'normal', speed: 1.0, reverb: 0 }
}

let lastOverlayPushAt = 0
let lastOverlayKey = ''

function pushStateToOverlay(state: PlayerSyncState): void {
  const now = Date.now()
  const key = `${state.track?.id ?? 'none'}|${state.isPlaying ? 1 : 0}|${state.audioEffect?.preset ?? 'normal'}|${state.track?.title ?? ''}|${state.track?.artist ?? ''}|${state.track?.cover_path ?? ''}`
  if (key === lastOverlayKey && now - lastOverlayPushAt < 500) {
    return
  }
  lastOverlayKey = key
  lastOverlayPushAt = now

  try {
    const base = getBackendUrl()
    const parsed = new URL('/api/overlay/state', base)
    const body = JSON.stringify({
      track_id: state.track?.id ?? null,
      title: state.track?.title ?? '',
      artist: state.track?.artist ?? '',
      album: state.track?.album ?? '',
      cover_path: state.track?.cover_path ?? null,
      public_cover_url: state.track?.public_cover_url ?? null,
      is_playing: Boolean(state.isPlaying),
      current_time: Number.isFinite(state.currentTime) ? state.currentTime : 0,
      duration: Number.isFinite(state.duration) ? state.duration : 0,
      speed: Number.isFinite(state.audioEffect?.speed) ? state.audioEffect.speed : 1,
      effect_preset: state.audioEffect?.preset ?? 'normal',
      accent_rgb: state.ambientColor ?? { r: 29, g: 185, b: 84 },
      updated_at: now
    })
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: 800
      },
      (res) => {
        res.resume()
      }
    )
    req.on('error', () => {
      // Non-blocking overlay update
    })
    req.on('timeout', () => {
      req.destroy()
    })
    req.write(body)
    req.end()
  } catch {
    // Ignore overlay push errors
  }
}

export function getLatestPlayerState(): PlayerSyncState {
  return latestPlayerState
}

export function dispatchPlayerCommand(
  getWindow: () => BrowserWindow | null,
  command: PlayerCommand
): void {
  if (command.type === 'openScreensaver') {
    openScreensaverWindow()
    return
  }

  if (command.type === 'openScreensaverWithVideo') {
    openScreensaverWindow({ autoVideo: true })
    return
  }

  if (command.type === 'openScreensaverWithKaraoke') {
    openScreensaverWindow({ autoKaraoke: true })
    return
  }

  if (command.type === 'toggleScreensaver') {
    toggleScreensaverWindow()
    return
  }

  const mainWin = getWindow()
  if (!mainWin || mainWin.isDestroyed()) return

  if (command.type === 'openMainWindow') {
    closeScreensaverWindow()
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
    return
  }

  mainWin.webContents.send('player:command', command)
}

async function importAudioPaths(inputPaths: string[]): Promise<ImportResult> {
  const audioFiles = collectAudioFiles(inputPaths)
  if (audioFiles.length === 0) {
    return { importedCount: 0, tracks: getAllTracks() }
  }

  let importedCount = 0
  for (const filePath of audioFiles) {
    const metadata = await extractTrackMetadata(filePath)
    upsertTrack(metadata)
    importedCount += 1
  }

  return { importedCount, tracks: getAllTracks() }
}

function deriveTitleFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const base = path.basename(decodeURIComponent(parsed.pathname))
    const withoutExt = base ? base.replace(/\.[^.]+$/, '') : ''
    return withoutExt.trim() || parsed.hostname || 'Сетевой трек'
  } catch {
    return 'Сетевой трек'
  }
}

export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  // Window controls
  ipcMain.handle('window:minimize', () => {
    getWindow()?.minimize()
  })

  ipcMain.handle('window:toggle-maximize', (): boolean => {
    const win = getWindow()
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })

  ipcMain.handle('window:close-to-tray', () => {
    getWindow()?.hide()
  })

  ipcMain.handle('window:is-maximized', (): boolean => {
    return getWindow()?.isMaximized() ?? false
  })

  // Floating widget controls
  ipcMain.on('widget:set-ignore-mouse-events', (_event, ignore: unknown) => {
    setWidgetIgnoreMouseEvents(Boolean(ignore))
  })

  ipcMain.on('widget:drag-start', (_event, screenX: unknown, screenY: unknown) => {
    if (typeof screenX === 'number' && typeof screenY === 'number') {
      startWidgetDrag(screenX, screenY)
    }
  })

  ipcMain.on('widget:drag-move', (_event, screenX: unknown, screenY: unknown) => {
    if (typeof screenX === 'number' && typeof screenY === 'number') {
      moveWidgetDrag(screenX, screenY)
    }
  })

  ipcMain.on('widget:drag-end', () => {
    endWidgetDrag()
  })

  ipcMain.handle('widget:get-enabled', (): boolean => {
    return isWidgetEnabled()
  })

  ipcMain.handle('widget:set-enabled', (_event, enabled: unknown): boolean => {
    return setWidgetEnabled(Boolean(enabled), getWindow())
  })

  ipcMain.on('widget:set-expanded', (_event, expanded: unknown) => {
    setWidgetExpanded(Boolean(expanded))
  })

  // Screensaver window controls
  ipcMain.handle('screensaver:open', () => {
    openScreensaverWindow()
  })

  ipcMain.handle('screensaver:open-with-video', () => {
    openScreensaverWindow({ autoVideo: true })
  })

  ipcMain.handle('screensaver:open-with-karaoke', () => {
    openScreensaverWindow({ autoKaraoke: true })
  })

  ipcMain.handle('screensaver:close', () => {
    closeScreensaverWindow()
  })

  ipcMain.handle('screensaver:minimize', () => {
    minimizeScreensaverWindow()
  })

  ipcMain.handle('screensaver:toggle', () => {
    toggleScreensaverWindow()
  })

  ipcMain.handle('screensaver:is-open', (): boolean => {
    return isScreensaverOpen()
  })

  // Theme Studio & custom wallpapers
  ipcMain.handle('theme:get', (): ThemeConfig => {
    return getThemeConfig()
  })

  ipcMain.handle('theme:update', (_event, patch: Partial<ThemeConfig>): ThemeConfig => {
    return updateThemeConfig(patch && typeof patch === 'object' ? patch : {})
  })

  ipcMain.handle('theme:select-wallpaper', async (): Promise<ThemeConfig | null> => {
    return selectWallpaperFile(getWindow())
  })

  ipcMain.handle('theme:clear-wallpaper', (): ThemeConfig => {
    return clearWallpaper()
  })

  ipcMain.handle('theme:reset', (): ThemeConfig => {
    return resetThemeConfig()
  })

  ipcMain.on('screensaver:bass-level', (_event, level: unknown) => {
    const screensaver = getScreensaverWindow()
    if (!screensaver || screensaver.isDestroyed() || !isScreensaverOpen()) return
    const clamped =
      typeof level === 'number' && Number.isFinite(level)
        ? Math.max(0, Math.min(1, level))
        : 0
    screensaver.webContents.send('screensaver:bass-level', clamped)
  })

  // Discord Rich Presence
  ipcMain.handle('discord:get-config', (): DiscordConfig => {
    return getDiscordConfig()
  })

  ipcMain.handle(
    'discord:set-config',
    async (_event, updates: Partial<DiscordConfig>): Promise<DiscordStatus> => {
      return setDiscordConfig({
        enabled: typeof updates?.enabled === 'boolean' ? updates.enabled : undefined
      })
    }
  )

  ipcMain.handle('discord:get-status', (): DiscordStatus => {
    return getDiscordStatus()
  })

  ipcMain.handle('discord:reconnect', async (): Promise<DiscordStatus> => {
    return reconnectDiscordRpc()
  })

  // Real-time player sync between main window, widget, screensaver, tray, and Discord RPC
  ipcMain.on('player:publish-state', (_event, nextState: PlayerSyncState) => {
    if (!nextState || typeof nextState !== 'object') return
    latestPlayerState = nextState

    const widget = getWidgetWindow()
    if (widget && !widget.isDestroyed()) {
      widget.webContents.send('player:state-updated', latestPlayerState)
    }

    const screensaver = getScreensaverWindow()
    if (screensaver && !screensaver.isDestroyed()) {
      screensaver.webContents.send('player:state-updated', latestPlayerState)
    }

    const trackLabel = latestPlayerState.track
      ? `${latestPlayerState.track.artist} — ${latestPlayerState.track.title}`
      : ''
    updateTrayState(
      latestPlayerState.isPlaying,
      trackLabel,
      latestPlayerState.audioEffect?.preset ?? 'normal',
      latestPlayerState.audioEffect?.speed ?? 1
    )
    updateWindowTaskbarState(getWindow(), latestPlayerState, {
      onPrev: () => dispatchPlayerCommand(getWindow, { type: 'prev' }),
      onTogglePlay: () => dispatchPlayerCommand(getWindow, { type: 'togglePlay' }),
      onNext: () => dispatchPlayerCommand(getWindow, { type: 'next' })
    })
    updateDiscordPresence(latestPlayerState)
    pushStateToOverlay(latestPlayerState)
  })

  ipcMain.handle('player:get-state', (): PlayerSyncState => {
    return latestPlayerState
  })

  ipcMain.on('player:command', (_event, command: PlayerCommand) => {
    if (!command || typeof command !== 'object' || typeof command.type !== 'string') return
    dispatchPlayerCommand(getWindow, command)
  })

  // Tracks
  ipcMain.handle('tracks:get-all', (): Track[] => {
    return getAllTracks()
  })

  ipcMain.handle('tracks:search', (_event, query: string): Track[] => {
    return searchTracks(typeof query === 'string' ? query : '')
  })

  ipcMain.handle('tracks:import-files', async (): Promise<ImportResult> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Импорт аудиофайлов',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Audio Files',
          extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac', 'opus']
        }
      ]
    }

    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)

    if (result.canceled || result.filePaths.length === 0) {
      return { importedCount: 0, tracks: getAllTracks() }
    }

    return importAudioPaths(result.filePaths)
  })

  ipcMain.handle('tracks:import-folder', async (): Promise<ImportResult> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Импорт папки с аудио',
      properties: ['openDirectory', 'multiSelections']
    }

    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)

    if (result.canceled || result.filePaths.length === 0) {
      return { importedCount: 0, tracks: getAllTracks() }
    }

    return importAudioPaths(result.filePaths)
  })

  ipcMain.handle('tracks:import-paths', async (_event, paths: unknown): Promise<ImportResult> => {
    if (!Array.isArray(paths)) {
      return { importedCount: 0, tracks: getAllTracks() }
    }
    const validPaths = paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    if (validPaths.length === 0) {
      return { importedCount: 0, tracks: getAllTracks() }
    }
    return importAudioPaths(validPaths)
  })

  ipcMain.handle('tracks:add-url', (_event, input: AddUrlTrackInput): Track => {
    const rawUrl = typeof input?.url === 'string' ? input.url.trim() : ''
    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawUrl)
    } catch {
      throw new Error('Некорректный URL аудиопотока')
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Поддерживаются только ссылки http:// и https://')
    }

    return upsertTrack({
      title: input.title?.trim() || deriveTitleFromUrl(rawUrl),
      artist: input.artist?.trim() || parsedUrl.hostname,
      album: input.album?.trim() || 'Онлайн-поток',
      duration: 0,
      file_path: null,
      cover_path: null,
      source_url: rawUrl
    })
  })

  ipcMain.handle('tracks:delete', (_event, id: number): void => {
    deleteTrack(Number(id))
  })

  ipcMain.handle('tracks:toggle-favorite', (_event, id: number): Track | null => {
    const updated = toggleTrackFavorite(Number(id))
    if (updated) {
      if (latestPlayerState.track && latestPlayerState.track.id === updated.id) {
        latestPlayerState = {
          ...latestPlayerState,
          track: updated
        }
      }
      if (latestPlayerState.queue.some((t) => t.id === updated.id)) {
        latestPlayerState = {
          ...latestPlayerState,
          queue: latestPlayerState.queue.map((t) => (t.id === updated.id ? updated : t))
        }
      }
      const widget = getWidgetWindow()
      if (widget && !widget.isDestroyed()) {
        widget.webContents.send('player:state-updated', latestPlayerState)
      }
      const screensaver = getScreensaverWindow()
      if (screensaver && !screensaver.isDestroyed()) {
        screensaver.webContents.send('player:state-updated', latestPlayerState)
      }
    }
    return updated
  })

  ipcMain.handle(
    'tracks:update-meta',
    (_event, id: number, updates: TrackMetaUpdate): Track | null => {
      const updated = updateTrackMetadata(Number(id), updates)
      if (updated) {
        if (latestPlayerState.track && latestPlayerState.track.id === updated.id) {
          latestPlayerState = {
            ...latestPlayerState,
            track: updated
          }
        }
        if (latestPlayerState.queue.some((t) => t.id === updated.id)) {
          latestPlayerState = {
            ...latestPlayerState,
            queue: latestPlayerState.queue.map((t) => (t.id === updated.id ? updated : t))
          }
        }
        const widget = getWidgetWindow()
        if (widget && !widget.isDestroyed()) {
          widget.webContents.send('player:state-updated', latestPlayerState)
        }
        const screensaver = getScreensaverWindow()
        if (screensaver && !screensaver.isDestroyed()) {
          screensaver.webContents.send('player:state-updated', latestPlayerState)
        }
        updateDiscordPresence(latestPlayerState)
        pushStateToOverlay(latestPlayerState)
      }
      return updated
    }
  )

  ipcMain.handle('tracks:get-smart-playlist', (_event, kind: SmartPlaylistKind): Track[] => {
    const valid: SmartPlaylistKind[] = ['recent', 'most-played', 'forgotten']
    const safeKind = valid.includes(kind) ? kind : 'recent'
    return getSmartPlaylistTracks(safeKind)
  })

  // Playlists
  ipcMain.handle('playlists:get-all', (): Playlist[] => {
    return getAllPlaylists()
  })

  ipcMain.handle('playlists:create', (_event, name: string): Playlist => {
    return createPlaylist(typeof name === 'string' ? name : 'Новый плейлист')
  })

  ipcMain.handle('playlists:delete', (_event, id: number): void => {
    deletePlaylist(Number(id))
  })

  ipcMain.handle('playlists:get-tracks', (_event, playlistId: number): Track[] => {
    return getPlaylistTracks(Number(playlistId))
  })

  ipcMain.handle(
    'playlists:add-track',
    (_event, playlistId: number, trackId: number): void => {
      addTrackToPlaylist(Number(playlistId), Number(trackId))
    }
  )

  ipcMain.handle(
    'playlists:remove-track',
    (_event, playlistId: number, trackId: number): void => {
      removeTrackFromPlaylist(Number(playlistId), Number(trackId))
    }
  )

  ipcMain.handle(
    'playlists:reorder-tracks',
    (_event, playlistId: number, orderedTrackIds: number[]): Track[] => {
      const safeIds = Array.isArray(orderedTrackIds) ? orderedTrackIds.map(Number) : []
      reorderPlaylistTracks(Number(playlistId), safeIds)
      return getPlaylistTracks(Number(playlistId))
    }
  )

  ipcMain.handle(
    'playlists:set-auto-sync',
    (_event, playlistId: number, autoSync: boolean): Playlist => {
      return setPlaylistAutoSync(Number(playlistId), Boolean(autoSync))
    }
  )

  // Listening Analytics (Wrapped)
  ipcMain.handle('analytics:record-play', (_event, input: RecordPlayInput): number => {
    return recordPlayHistory(input)
  })

  ipcMain.handle(
    'analytics:update-play',
    (
      _event,
      id: number,
      secondsListened: number,
      effectMode: AnalyticsEffectMode,
      wasRepeated: boolean
    ): void => {
      updatePlayHistory(Number(id), Number(secondsListened), effectMode, Boolean(wasRepeated))
    }
  )

  ipcMain.on(
    'analytics:flush-play',
    (_event, payload: { id: number | null; input: RecordPlayInput }) => {
      if (!payload || !payload.input) return
      const sec = Number(payload.input.secondsListened)
      if (!Number.isFinite(sec)) return
      try {
        if (typeof payload.id === 'number' && payload.id > 0) {
          updatePlayHistory(
            payload.id,
            sec,
            payload.input.effectMode,
            Boolean(payload.input.wasRepeated)
          )
        } else if (sec >= 20) {
          recordPlayHistory(payload.input)
        }
      } catch {
        // Ignore errors during window unload flush
      }
    }
  )

  ipcMain.handle('analytics:get-wrapped', (_event, period: AnalyticsPeriod): WrappedStats => {
    const valid: AnalyticsPeriod[] = ['today', 'week', 'month', 'year', 'all']
    const safePeriod = valid.includes(period) ? period : 'all'
    return getWrappedAnalytics(safePeriod)
  })

  // App info & backend
  ipcMain.handle('backend:get-url', (): string => {
    return getBackendUrl()
  })

  ipcMain.handle('backend:ensure', async (): Promise<{ url: string; online: boolean }> => {
    return ensurePythonBackend()
  })

  // Auto-updater
  ipcMain.handle('updater:get-status', () => {
    return getUpdateStatus()
  })

  ipcMain.handle('updater:check', async () => {
    return checkForAppUpdates(false)
  })

  ipcMain.handle('updater:download', async () => {
    return downloadAppUpdate()
  })

  ipcMain.handle('updater:install', async () => {
    await installAppUpdate()
  })

  ipcMain.handle('dialog:select-directory', async (): Promise<string | null> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Выберите папку сохранения музыки',
      properties: ['openDirectory', 'createDirectory']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('dialog:select-image', async (): Promise<string | null> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: 'Выберите обложку трека',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('system:get-settings', (): SystemSettings => {
    return getSystemSettings()
  })

  ipcMain.handle(
    'system:update-settings',
    (_event, patch: Partial<SystemSettings>): SystemSettings => {
      return updateSystemSettings(patch && typeof patch === 'object' ? patch : {})
    }
  )

  ipcMain.handle('system:open-external', async (_event, url: string): Promise<void> => {
    if (typeof url !== 'string') return
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(url)
      }
    } catch {
      // Ignore invalid URLs
    }
  })

  // OAuth loopback server (Google, Discord, Yandex ID, VK ID)
  ipcMain.handle('auth:get-oauth-redirect-url', (): string => {
    return OAUTH_REDIRECT_URL
  })

  ipcMain.handle('auth:start-oauth-loopback', async (_event, authUrl: unknown) => {
    if (typeof authUrl !== 'string' || !authUrl) {
      return { ok: false, error: 'Некорректная ссылка авторизации' }
    }
    return startOAuthLoopback(authUrl, getWindow)
  })

  ipcMain.handle('auth:cancel-oauth-loopback', () => {
    cancelOAuthLoopback()
  })

  ipcMain.handle('app:get-info', (): AppInfo => {
    return {
      version: app.getVersion(),
      platform: process.platform,
      dbPath: getDbPath()
    }
  })
}
