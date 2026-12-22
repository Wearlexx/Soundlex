export interface Track {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  file_path: string | null
  cover_path: string | null
  source_url: string | null
  lufs?: number | null
  waveform_json?: string | null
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
  lufs?: number | null
  waveform_json?: string | null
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

export type AudioEffectPreset = 'normal' | 'slowed' | 'nightcore' | 'custom'

export interface AudioEffectState {
  preset: AudioEffectPreset
  speed: number
  reverb: number
}

export interface PlayerSyncState {
  track: Track | null
  queue: Track[]
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  ambientColor: { r: number; g: number; b: number }
  sourceLabel: string
  audioEffect: AudioEffectState
}

export type PlayerCommand =
  | { type: 'togglePlay' }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'playTrackById'; trackId: number }
  | { type: 'toggleShuffle' }
  | { type: 'cycleRepeat' }
  | { type: 'setVolume'; volume: number }
  | { type: 'toggleMute' }
  | { type: 'seek'; time: number }
  | { type: 'setEffectPreset'; preset: 'normal' | 'slowed' | 'nightcore' }
  | { type: 'setEffectParams'; speed?: number; reverb?: number }
  | { type: 'resetEffect' }
  | { type: 'openScreensaver' }
  | { type: 'toggleScreensaver' }
  | { type: 'openMainWindow' }

export interface DiscordConfig {
  enabled: boolean
  clientId: string
}

export interface DiscordStatus {
  enabled: boolean
  connected: boolean
  clientId: string
  lastError: string | null
}

export interface ElectronAPI {
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<boolean>
    closeToTray: () => Promise<void>
    isMaximized: () => Promise<boolean>
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void
  }
  widget: {
    setIgnoreMouseEvents: (ignore: boolean) => void
    startDrag: (screenX: number, screenY: number) => void
    moveDrag: (screenX: number, screenY: number) => void
    endDrag: () => void
    getEnabled: () => Promise<boolean>
    setEnabled: (enabled: boolean) => Promise<boolean>
    onEnabledChange: (cb: (enabled: boolean) => void) => () => void
    setExpanded: (expanded: boolean) => void
    onCollapse: (cb: () => void) => () => void
    onTaskbarVisibilityChange: (cb: (visible: boolean) => void) => () => void
  }
  screensaver: {
    open: () => Promise<void>
    close: () => Promise<void>
    minimize: () => Promise<void>
    toggle: () => Promise<void>
    isOpen: () => Promise<boolean>
    onOpenStateChange: (cb: (open: boolean) => void) => () => void
    publishBassLevel: (level: number) => void
    onBassLevel: (cb: (level: number) => void) => () => void
  }
  discord: {
    getConfig: () => Promise<DiscordConfig>
    setConfig: (updates: Partial<DiscordConfig>) => Promise<DiscordStatus>
    getStatus: () => Promise<DiscordStatus>
    onStatusChange: (cb: (status: DiscordStatus) => void) => () => void
  }
  playerSync: {
    publishState: (state: PlayerSyncState) => void
    getState: () => Promise<PlayerSyncState>
    onStateUpdate: (cb: (state: PlayerSyncState) => void) => () => void
    sendCommand: (command: PlayerCommand) => void
    onCommand: (cb: (command: PlayerCommand) => void) => () => void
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
