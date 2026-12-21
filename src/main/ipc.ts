import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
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
  removeTrackFromPlaylist,
  searchTracks,
  upsertTrack
} from './db'
import { collectAudioFiles, extractTrackMetadata } from './metadata'
import { getBackendUrl } from './backend'
import type { AddUrlTrackInput, AppInfo, ImportResult, Playlist, Track } from '@shared/types'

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

  // App info & backend
  ipcMain.handle('backend:get-url', (): string => {
    return getBackendUrl()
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

  ipcMain.handle('app:get-info', (): AppInfo => {
    return {
      version: app.getVersion(),
      platform: process.platform,
      dbPath: getDbPath()
    }
  })
}
