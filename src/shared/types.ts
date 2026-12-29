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
  autoUpdateEnabled: boolean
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
  streakDays: number
  bestStreakDays: number
  listenedToday: boolean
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
  eqBands?: number[]
  eqPreset?: string
  spatial8D?: boolean
  vocalRemoval?: number
  karaokeMode?: 'off' | 'loading' | 'instrumental' | 'dsp'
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
  | { type: 'setEqBand'; index: number; db: number }
  | { type: 'setEqPreset'; presetId: string }
  | { type: 'resetEq' }
  | { type: 'toggleSpatial8D' }
  | { type: 'setVocalRemoval'; amount: number }
  | { type: 'toggleKaraokeMinus' }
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
  candidates?: VideoCandidate[]
}

export interface VideoCandidate {
  video_id: string
  title: string
  channel?: string | null
  duration?: number
  thumbnail: string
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

export type TunnelStatusKind = 'idle' | 'downloading' | 'starting' | 'ready' | 'error'

export interface TunnelStatus {
  status: TunnelStatusKind
  download_progress: number
  public_url: string | null
  lan_url: string
  error: string | null
  binary_available: boolean
}

export interface RoomParticipant {
  id: string
  name: string
  role: 'host' | 'guest'
  joined_at: number
}

export interface RoomQueueItem {
  item_id: number
  track_id: number | null
  title: string
  artist: string
  album: string
  duration: number
  audio_url: string
  cover_url: string | null
  public_cover_url?: string | null
  source_url?: string | null
  added_by: string
  added_at: number
}

export interface RoomChatMessage {
  id: number
  sender: string
  text: string
  ts: number
  kind: 'chat' | 'system'
}

export interface RoomPlaybackState {
  current_item_id: number | null
  is_playing: boolean
  position: number
  updated_at_ms: number
  speed: number
  reverb: number
  preset: string
}

export interface RoomStateSnapshot {
  code: string
  name: string
  host_name: string
  created_at: number
  allow_guest_queue: boolean
  allow_guest_control: boolean
  queue: RoomQueueItem[]
  playback: RoomPlaybackState
  participants: RoomParticipant[]
  messages: RoomChatMessage[]
  server_ts: number
}

export interface ShareTrackInfo {
  token: string
  track_id: number
  title: string
  artist: string
  album: string
  duration: number
  audio_url: string
  cover_url: string | null
  source_url?: string | null
  created_at: number
  expires_at: number
  public_url?: string | null
  lan_url?: string | null
}

export interface UserProfile {
  id: string
  username: string
  display_name: string
  bio: string
  avatar_url: string | null
  accent_color: string
  status_text: string
  current_track_title: string | null
  current_track_artist: string | null
  current_track_cover: string | null
  current_effect: string | null
  is_playing: boolean
  active_room_url: string | null
  active_room_name: string | null
  last_seen_at: string
  created_at: string
}

export interface FriendshipRecord {
  id: string
  requester_id: string
  addressee_id: string
  status: 'pending' | 'accepted'
  created_at: string
  updated_at: string
}

export interface FriendEntry {
  friendship: FriendshipRecord
  profile: UserProfile
  direction: 'incoming' | 'outgoing' | 'friend'
}

export interface SharedInboxItem {
  id: string
  sender_id: string
  recipient_id: string
  track_title: string
  track_artist: string
  track_cover: string | null
  share_url: string
  note: string
  is_read: boolean
  created_at: string
  sender?: UserProfile | null
}

export type SocialAuthProvider = 'google' | 'discord' | 'telegram' | 'yandex' | 'vk'

export interface OAuthCallbackResult {
  ok: boolean
  cancelled?: boolean
  provider?: string
  mode?: 'login' | 'link'
  code?: string
  tokenHash?: string
  accessToken?: string
  refreshToken?: string
  linked?: boolean
  label?: string
  error?: string
}

export interface LinkedIdentity {
  provider: SocialAuthProvider
  linked: boolean
  username?: string | null
  displayName?: string | null
  identityId?: string | null
  native?: boolean
}

export type DiscoverSource = 'yandex' | 'deezer' | 'itunes' | 'soundcloud' | 'youtube'

export interface DiscoverTrack {
  key: string
  title: string
  artist: string
  album: string
  duration: number
  cover_url: string | null
  source: string
  ym_id?: string | null
  download_url: string
  stream_query: string
  in_library?: boolean
}

export interface DiscoverPlaylist {
  id: string
  title: string
  subtitle: string
  tag: string
  kind: 'mix' | 'mood' | 'chart' | 'yandex_playlist'
  covers: string[]
  track_count: number
  total_duration: number
  source_url?: string | null
  owner_uid?: string | null
  playlist_kind?: string | null
  tracks?: DiscoverTrack[]
}

export type DirectMessageKind = 'text' | 'track' | 'room_invite' | 'reaction'

export interface DirectMessage {
  id: string
  sender_id: string
  recipient_id: string
  kind: DirectMessageKind
  body: string
  metadata: Record<string, unknown>
  is_read: boolean
  created_at: string
}

export interface PendingRoomInvite {
  id: string
  sender: UserProfile | null
  roomCode: string
  roomName: string
  roomUrl: string
  trackTitle?: string | null
  trackArtist?: string | null
  createdAt: string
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
  auth: {
    getOAuthRedirectUrl: () => Promise<string>
    startOAuthLoopback: (authUrl: string) => Promise<OAuthCallbackResult>
    cancelOAuthLoopback: () => Promise<void>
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
    reorderTracks: (playlistId: number, orderedTrackIds: number[]) => Promise<Track[]>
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
