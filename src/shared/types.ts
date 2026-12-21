export interface Track {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  file_path: string | null
  cover_path: string | null
  source_url: string | null
  created_at: string
}

export interface CreateTrackInput {
  title: string
  artist?: string
  album?: string
  duration?: number
  file_path?: string | null
  cover_path?: string | null
  source_url?: string | null
}

export interface ImportResult {
  importedCount: number
  tracks: Track[]
}

export interface AddUrlTrackInput {
  url: string
  title?: string
  artist?: string
  album?: string
}

export interface Playlist {
  id: number
  name: string
  cover_path: string | null
  created_at: string
  track_count?: number
}

export interface PlaylistTrack {
  playlist_id: number
  track_id: number
  position: number
}

export interface AppInfo {
  version: string
  platform: string
  dbPath: string
}

export interface ElectronAPI {
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    closeToTray: () => Promise<void>
    isMaximized: () => Promise<boolean>
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void
  }
  files: {
    getPathForFile: (file: File) => string
  }
  dialog: {
    selectDirectory: () => Promise<string | null>
  }
  backend: {
    getUrl: () => Promise<string>
  }
  tracks: {
    getAll: () => Promise<Track[]>
    search: (query: string) => Promise<Track[]>
    importFiles: () => Promise<ImportResult>
    importFolder: () => Promise<ImportResult>
    importPaths: (paths: string[]) => Promise<ImportResult>
    addFromUrl: (input: AddUrlTrackInput) => Promise<Track>
    delete: (id: number) => Promise<void>
  }
  playlists: {
    getAll: () => Promise<Playlist[]>
    create: (name: string) => Promise<Playlist>
    delete: (id: number) => Promise<void>
    getTracks: (playlistId: number) => Promise<Track[]>
    addTrack: (playlistId: number, trackId: number) => Promise<void>
    removeTrack: (playlistId: number, trackId: number) => Promise<void>
  }
  app: {
    getInfo: () => Promise<AppInfo>
  }
}
