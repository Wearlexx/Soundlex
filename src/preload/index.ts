import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  DiscordStatus,
  ElectronAPI,
  PlayerCommand,
  PlayerSyncState,
  ThemeConfig,
  UpdateStatus,
  WidgetTaskbarLayout
} from '@shared/types'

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
  widget: {
    setIgnoreMouseEvents: (ignore) => {
      ipcRenderer.send('widget:set-ignore-mouse-events', ignore)
    },
    startDrag: (screenX, screenY) => {
      ipcRenderer.send('widget:drag-start', screenX, screenY)
    },
    moveDrag: (screenX, screenY) => {
      ipcRenderer.send('widget:drag-move', screenX, screenY)
    },
    endDrag: () => {
      ipcRenderer.send('widget:drag-end')
    },
    getEnabled: () => ipcRenderer.invoke('widget:get-enabled'),
    setEnabled: (enabled) => ipcRenderer.invoke('widget:set-enabled', enabled),
    onEnabledChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, enabled: boolean) => {
        cb(enabled)
      }
      ipcRenderer.on('widget:enabled-changed', listener)
      return () => {
        ipcRenderer.removeListener('widget:enabled-changed', listener)
      }
    },
    setExpanded: (expanded) => {
      ipcRenderer.send('widget:set-expanded', expanded)
    },
    onCollapse: (cb) => {
      const listener = () => {
        cb()
      }
      ipcRenderer.on('widget:collapse', listener)
      return () => {
        ipcRenderer.removeListener('widget:collapse', listener)
      }
    },
    onTaskbarVisibilityChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, visible: boolean) => {
        cb(visible)
      }
      ipcRenderer.on('widget:taskbar-visibility', listener)
      return () => {
        ipcRenderer.removeListener('widget:taskbar-visibility', listener)
      }
    },
    onTaskbarLayoutChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, layout: WidgetTaskbarLayout) => {
        cb(layout)
      }
      ipcRenderer.on('widget:taskbar-layout', listener)
      return () => {
        ipcRenderer.removeListener('widget:taskbar-layout', listener)
      }
    }
  },
  screensaver: {
    open: () => ipcRenderer.invoke('screensaver:open'),
    openWithVideo: () => ipcRenderer.invoke('screensaver:open-with-video'),
    openWithKaraoke: () => ipcRenderer.invoke('screensaver:open-with-karaoke'),
    close: () => ipcRenderer.invoke('screensaver:close'),
    minimize: () => ipcRenderer.invoke('screensaver:minimize'),
    toggle: () => ipcRenderer.invoke('screensaver:toggle'),
    isOpen: () => ipcRenderer.invoke('screensaver:is-open'),
    onOpenStateChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, open: boolean) => {
        cb(open)
      }
      ipcRenderer.on('screensaver:open-state', listener)
      return () => {
        ipcRenderer.removeListener('screensaver:open-state', listener)
      }
    },
    onAutoVideo: (cb) => {
      const listener = () => {
        cb()
      }
      ipcRenderer.on('screensaver:auto-video', listener)
      return () => {
        ipcRenderer.removeListener('screensaver:auto-video', listener)
      }
    },
    onAutoKaraoke: (cb) => {
      const listener = () => {
        cb()
      }
      ipcRenderer.on('screensaver:auto-karaoke', listener)
      return () => {
        ipcRenderer.removeListener('screensaver:auto-karaoke', listener)
      }
    },
    publishBassLevel: (level) => {
      ipcRenderer.send('screensaver:bass-level', level)
    },
    onBassLevel: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, level: number) => {
        cb(level)
      }
      ipcRenderer.on('screensaver:bass-level', listener)
      return () => {
        ipcRenderer.removeListener('screensaver:bass-level', listener)
      }
    }
  },
  theme: {
    get: () => ipcRenderer.invoke('theme:get'),
    update: (patch) => ipcRenderer.invoke('theme:update', patch),
    selectWallpaper: () => ipcRenderer.invoke('theme:select-wallpaper'),
    clearWallpaper: () => ipcRenderer.invoke('theme:clear-wallpaper'),
    reset: () => ipcRenderer.invoke('theme:reset'),
    onUpdate: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, config: ThemeConfig) => {
        cb(config)
      }
      ipcRenderer.on('theme:updated', listener)
      return () => {
        ipcRenderer.removeListener('theme:updated', listener)
      }
    }
  },
  discord: {
    getConfig: () => ipcRenderer.invoke('discord:get-config'),
    setConfig: (updates) => ipcRenderer.invoke('discord:set-config', updates),
    getStatus: () => ipcRenderer.invoke('discord:get-status'),
    reconnect: () => ipcRenderer.invoke('discord:reconnect'),
    onStatusChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, status: DiscordStatus) => {
        cb(status)
      }
      ipcRenderer.on('discord:status-changed', listener)
      return () => {
        ipcRenderer.removeListener('discord:status-changed', listener)
      }
    }
  },
  playerSync: {
    publishState: (state) => {
      ipcRenderer.send('player:publish-state', state)
    },
    getState: () => ipcRenderer.invoke('player:get-state'),
    onStateUpdate: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, state: PlayerSyncState) => {
        cb(state)
      }
      ipcRenderer.on('player:state-updated', listener)
      return () => {
        ipcRenderer.removeListener('player:state-updated', listener)
      }
    },
    sendCommand: (command) => {
      ipcRenderer.send('player:command', command)
    },
    onCommand: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, command: PlayerCommand) => {
        cb(command)
      }
      ipcRenderer.on('player:command', listener)
      return () => {
        ipcRenderer.removeListener('player:command', listener)
      }
    }
  },
  files: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file)
  },
  dialog: {
    selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
    selectImage: () => ipcRenderer.invoke('dialog:select-image')
  },
  system: {
    getSettings: () => ipcRenderer.invoke('system:get-settings'),
    updateSettings: (patch) => ipcRenderer.invoke('system:update-settings', patch),
    openExternal: (url) => ipcRenderer.invoke('system:open-external', url)
  },
  auth: {
    getOAuthRedirectUrl: () => ipcRenderer.invoke('auth:get-oauth-redirect-url'),
    startOAuthLoopback: (authUrl) => ipcRenderer.invoke('auth:start-oauth-loopback', authUrl),
    cancelOAuthLoopback: () => ipcRenderer.invoke('auth:cancel-oauth-loopback')
  },
  backend: {
    getUrl: () => ipcRenderer.invoke('backend:get-url'),
    ensure: () => ipcRenderer.invoke('backend:ensure')
  },
  tracks: {
    getAll: () => ipcRenderer.invoke('tracks:get-all'),
    search: (query) => ipcRenderer.invoke('tracks:search', query),
    importFiles: () => ipcRenderer.invoke('tracks:import-files'),
    importFolder: () => ipcRenderer.invoke('tracks:import-folder'),
    importPaths: (paths) => ipcRenderer.invoke('tracks:import-paths', paths),
    addFromUrl: (input) => ipcRenderer.invoke('tracks:add-url', input),
    delete: (id) => ipcRenderer.invoke('tracks:delete', id),
    toggleFavorite: (id) => ipcRenderer.invoke('tracks:toggle-favorite', id),
    updateMeta: (id, updates) => ipcRenderer.invoke('tracks:update-meta', id, updates),
    getSmartPlaylist: (kind) => ipcRenderer.invoke('tracks:get-smart-playlist', kind)
  },
  playlists: {
    getAll: () => ipcRenderer.invoke('playlists:get-all'),
    create: (name) => ipcRenderer.invoke('playlists:create', name),
    delete: (id) => ipcRenderer.invoke('playlists:delete', id),
    getTracks: (playlistId) => ipcRenderer.invoke('playlists:get-tracks', playlistId),
    addTrack: (playlistId, trackId) =>
      ipcRenderer.invoke('playlists:add-track', playlistId, trackId),
    removeTrack: (playlistId, trackId) =>
      ipcRenderer.invoke('playlists:remove-track', playlistId, trackId),
    reorderTracks: (playlistId, orderedTrackIds) =>
      ipcRenderer.invoke('playlists:reorder-tracks', playlistId, orderedTrackIds),
    setAutoSync: (playlistId, autoSync) =>
      ipcRenderer.invoke('playlists:set-auto-sync', playlistId, autoSync)
  },
  analytics: {
    recordPlay: (input) => ipcRenderer.invoke('analytics:record-play', input),
    updatePlay: (id, secondsListened, effectMode, wasRepeated) =>
      ipcRenderer.invoke('analytics:update-play', id, secondsListened, effectMode, wasRepeated),
    flushPlay: (payload) => ipcRenderer.send('analytics:flush-play', payload),
    getWrapped: (period) => ipcRenderer.invoke('analytics:get-wrapped', period)
  },
  app: {
    getInfo: () => ipcRenderer.invoke('app:get-info')
  },
  updater: {
    getStatus: () => ipcRenderer.invoke('updater:get-status'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onStatusChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, status: UpdateStatus) => {
        cb(status)
      }
      ipcRenderer.on('updater:status-changed', listener)
      return () => {
        ipcRenderer.removeListener('updater:status-changed', listener)
      }
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
