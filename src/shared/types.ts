export interface Track {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  file_path: string | null
  cover_path: string | null
  public_cover_url?: string | null
  source_url: string | null
  lufs?: number | null
  waveform_json?: string | null
  is_favorite?: number
  music_video_id?: string | null
  music_video_title?: string | null
  created_at: string
}

export interface TrackMetaUpdate {
  title: string
  artist: string
  album: string
  coverPath?: string | null
  coverUrl?: string | null
  publicCoverUrl?: string | null
}

export interface CoverSearchCandidate {
  title: string
  artist: string
  album: string
  artworkUrl: string
  previewUrl: string
}

export type SmartPlaylistKind = 'recent' | 'most-played' | 'forgotten'

export interface SystemSettings {
  autostartEnabled: boolean
  autostartHidden: boolean
  gameHotkeysEnabled: boolean
}

export interface CreateTrackInput {
  title: string
  artist?: string
  album?: string
  duration?: number
  file_path?: string | null
  cover_path?: string | null
  public_cover_url?: string | null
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
  source_url?: string | null
  auto_sync?: number
  last_synced_at?: string | null
  created_at: string
  track_count?: number
}

export type AnalyticsPeriod = 'today' | 'week' | 'month' | 'year' | 'all'

export type AnalyticsEffectMode = 'Normal' | 'Slowed + Reverb' | 'Nightcore'

export interface RecordPlayInput {
  trackId: number
  playedAt?: string
  secondsListened: number
  effectMode: AnalyticsEffectMode
  wasRepeated: boolean
}

export interface WrappedTopTrack {
  track: Track
  playCount: number
  totalSeconds: number
}

export interface WrappedTopArtist {
  artist: string
  coverPath: string | null
  playCount: number
  totalSeconds: number
  trackIds: number[]
}

export interface WrappedVibeStat {
  mode: AnalyticsEffectMode
  seconds: number
  percent: number
}

export interface WrappedHourStat {
  hour: number
  seconds: number
  plays: number
}

export interface WrappedOnRepeat {
  track: Track
  repeatCount: number
  playCount: number
  totalSeconds: number
}

export interface WrappedStats {
  period: AnalyticsPeriod
  totalSeconds: number
  totalPlays: number
  avgSessionSeconds: number
  topTracks: WrappedTopTrack[]
  topArtists: WrappedTopArtist[]
  vibeDistribution: WrappedVibeStat[]
  hourlyActivity: WrappedHourStat[]
  onRepeatTrack: WrappedOnRepeat | null
  peakHour: number | null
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
  | { type: 'openScreensaverWithVideo' }
  | { type: 'openScreensaverWithKaraoke' }
  | { type: 'toggleScreensaver' }
  | { type: 'openMainWindow' }
  | { type: 'toggleFavorite'; trackId: number }
  | { type: 'toggleFavoriteCurrent' }
  | { type: 'toggleSlowed' }

export type ThemePresetId =
  | 'obsidian'
  | 'amoled'
  | 'midnight-gold'
  | 'crimson-noir'
  | 'emerald-forest'
  | 'velvet-plum'
  | 'monochrome'
  | 'cyber-neon'
  | 'sakura'
  | 'aurora'
  | 'sunset'
  | 'ocean'

export type ThemeSurfaceTint = 'dark' | 'neutral' | 'tinted'
export type ThemeBorderStyle = 'subtle' | 'glow' | 'none'
export type ThemeCornerStyle = 'sharp' | 'rounded' | 'soft'
export type ThemeBgPattern = 'none' | 'dots' | 'grid' | 'noise'
export type ThemeFontFamily = 'system' | 'rounded' | 'mono'

export interface ThemeConfig {
  presetId: ThemePresetId
  accentMode: 'dynamic' | 'custom'
  customAccent: { r: number; g: number; b: number }
  wallpaperPath: string | null
  wallpaperBlur: number
  wallpaperDim: number
  glassOpacity: number
  glassBlur: number
  glowIntensity: number
  surfaceTint: ThemeSurfaceTint
  borderStyle: ThemeBorderStyle
  cornerStyle: ThemeCornerStyle
  bgPattern: ThemeBgPattern
  fontFamily: ThemeFontFamily
  auroraMesh: boolean
  applyWallpaperToScreensaver: boolean
}

export interface MusicVideoResult {
  found: boolean
  video_id?: string | null
  title?: string | null
  channel?: string | null
  duration?: number
  webpage_url?: string | null
  stream_url?: string | null
  message?: string | null
}

export interface LyricLine {
  time: number
  text: string
}

export interface LyricsResult {
  found: boolean
  synced: boolean
  lines: LyricLine[]
  plain_lyrics?: string | null
  source?: string | null
  lrclib_id?: number | null
  matched_title?: string | null
  matched_artist?: string | null
  message?: string | null
}

export interface DiscordConfig {
  enabled: boolean
}

export interface DiscordStatus {
  enabled: boolean
  connected: boolean
  lastError: string | null
  appName?: string
}

export type UpdateStateKind =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateStatus {
  state: UpdateStateKind
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  progress?: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
  error?: string
  supported: boolean
}

export interface WidgetTaskbarLayout {
  style: 'win10' | 'win11'
  pillHeight: number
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
    onTaskbarLayoutChange: (cb: (layout: WidgetTaskbarLayout) => void) => () => void
  }
  screensaver: {
    open: () => Promise<void>
    openWithVideo: () => Promise<void>
    openWithKaraoke: () => Promise<void>
    close: () => Promise<void>
    minimize: () => Promise<void>
    toggle: () => Promise<void>
    isOpen: () => Promise<boolean>
    onOpenStateChange: (cb: (open: boolean) => void) => () => void
    onAutoVideo: (cb: () => void) => () => void
    onAutoKaraoke: (cb: () => void) => () => void
    publishBassLevel: (level: number) => void
    onBassLevel: (cb: (level: number) => void) => () => void
  }
  theme: {
    get: () => Promise<ThemeConfig>
    update: (patch: Partial<ThemeConfig>) => Promise<ThemeConfig>
    selectWallpaper: () => Promise<ThemeConfig | null>
    clearWallpaper: () => Promise<ThemeConfig>
    reset: () => Promise<ThemeConfig>
    onUpdate: (cb: (config: ThemeConfig) => void) => () => void
  }
  discord: {
    getConfig: () => Promise<DiscordConfig>
    setConfig: (updates: Partial<DiscordConfig>) => Promise<DiscordStatus>
    getStatus: () => Promise<DiscordStatus>
    reconnect: () => Promise<DiscordStatus>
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
    selectImage: () => Promise<string | null>
  }
  system: {
    getSettings: () => Promise<SystemSettings>
    updateSettings: (patch: Partial<SystemSettings>) => Promise<SystemSettings>
    openExternal: (url: string) => Promise<void>
  }
  backend: {
    getUrl: () => Promise<string>
    ensure: () => Promise<{ url: string; online: boolean }>
  }
  tracks: {
    getAll: () => Promise<Track[]>
    search: (query: string) => Promise<Track[]>
    importFiles: () => Promise<ImportResult>
    importFolder: () => Promise<ImportResult>
    importPaths: (paths: string[]) => Promise<ImportResult>
    addFromUrl: (input: AddUrlTrackInput) => Promise<Track>
    delete: (id: number) => Promise<void>
    toggleFavorite: (id: number) => Promise<Track | null>
    updateMeta: (id: number, updates: TrackMetaUpdate) => Promise<Track | null>
    getSmartPlaylist: (kind: SmartPlaylistKind) => Promise<Track[]>
  }
  playlists: {
    getAll: () => Promise<Playlist[]>
    create: (name: string) => Promise<Playlist>
    delete: (id: number) => Promise<void>
    getTracks: (playlistId: number) => Promise<Track[]>
    addTrack: (playlistId: number, trackId: number) => Promise<void>
    removeTrack: (playlistId: number, trackId: number) => Promise<void>
    setAutoSync: (playlistId: number, autoSync: boolean) => Promise<Playlist>
  }
  analytics: {
    recordPlay: (input: RecordPlayInput) => Promise<number>
    updatePlay: (
      id: number,
      secondsListened: number,
      effectMode: AnalyticsEffectMode,
      wasRepeated: boolean
    ) => Promise<void>
    flushPlay: (payload: { id: number | null; input: RecordPlayInput }) => void
    getWrapped: (period: AnalyticsPeriod) => Promise<WrappedStats>
  }
  app: {
    getInfo: () => Promise<AppInfo>
  }
  updater: {
    getStatus: () => Promise<UpdateStatus>
    check: () => Promise<UpdateStatus>
    download: () => Promise<UpdateStatus>
    install: () => Promise<void>
    onStatusChange: (cb: (status: UpdateStatus) => void) => () => void
  }
}
