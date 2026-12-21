import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ElectronAPI } from '@shared/types'

const api: ElectronAPI = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    closeToTray: () => ipcRenderer.invoke('window:close-to-tray'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) => {
        cb(maximized)
      }
      ipcRenderer.on('window:maximized-changed', listener)
      return () => {
        ipcRenderer.removeListener('window:maximized-changed', listener)
      }
    }
  },
  files: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file)
  },
  dialog: {
    selectDirectory: () => ipcRenderer.invoke('dialog:select-directory')
  },
  backend: {
    getUrl: () => ipcRenderer.invoke('backend:get-url')
  },
  tracks: {
    getAll: () => ipcRenderer.invoke('tracks:get-all'),
    search: (query) => ipcRenderer.invoke('tracks:search', query),
    importFiles: () => ipcRenderer.invoke('tracks:import-files'),
    importFolder: () => ipcRenderer.invoke('tracks:import-folder'),
    importPaths: (paths) => ipcRenderer.invoke('tracks:import-paths', paths),
    addFromUrl: (input) => ipcRenderer.invoke('tracks:add-url', input),
    delete: (id) => ipcRenderer.invoke('tracks:delete', id)
  },
  playlists: {
    getAll: () => ipcRenderer.invoke('playlists:get-all'),
    create: (name) => ipcRenderer.invoke('playlists:create', name),
    delete: (id) => ipcRenderer.invoke('playlists:delete', id),
    getTracks: (playlistId) => ipcRenderer.invoke('playlists:get-tracks', playlistId),
    addTrack: (playlistId, trackId) =>
      ipcRenderer.invoke('playlists:add-track', playlistId, trackId),
    removeTrack: (playlistId, trackId) =>
      ipcRenderer.invoke('playlists:remove-track', playlistId, trackId)
  },
  app: {
    getInfo: () => ipcRenderer.invoke('app:get-info')
  }
}

contextBridge.exposeInMainWorld('api', api)
