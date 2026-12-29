import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import type {
  AnalyticsEffectMode,
  AnalyticsPeriod,
  CreateTrackInput,
  Playlist,
  RecordPlayInput,
  SmartPlaylistKind,
  Track,
  TrackMetaUpdate,
  WrappedHourStat,
  WrappedOnRepeat,
  WrappedStats,
  WrappedTopArtist,
  WrappedTopTrack,
  WrappedVibeStat
} from '@shared/types'

let db: Database.Database | null = null
let dbPath = ''

function ensureDb(): Database.Database {
  if (!db) {
    throw new Error('Database has not been initialized. Call initDatabase() first.')
  }
  return db
}

export function getDbPath(): string {
  return dbPath
}

function copyDirMissingFiles(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return
  try {
    fs.mkdirSync(dstDir, { recursive: true })
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name)
      const dstPath = path.join(dstDir, entry.name)
      if (entry.isDirectory()) {
        copyDirMissingFiles(srcPath, dstPath)
      } else if (entry.isFile() && !fs.existsSync(dstPath)) {
        fs.copyFileSync(srcPath, dstPath)
      }
    }
  } catch {
    // Ignore copy errors during optional legacy migration
  }
}

function migrateLegacyUserData(userDataDir: string): void {
  const newDbPath = path.join(userDataDir, 'soundlex.db')
  const legacyDirs = [
    userDataDir,
    path.join(app.getPath('appData'), 'soundwave')
  ]

  // Copy SQLite database from legacy SoundWave if soundlex.db doesn't exist yet
  if (!fs.existsSync(newDbPath)) {
    for (const dir of legacyDirs) {
      const legacyDb = path.join(dir, 'soundwave.db')
      if (!fs.existsSync(legacyDb)) continue
      try {
        fs.copyFileSync(legacyDb, newDbPath)
        for (const suffix of ['-wal', '-shm']) {
          const srcExtra = `${legacyDb}${suffix}`
          const dstExtra = `${newDbPath}${suffix}`
          if (fs.existsSync(srcExtra) && !fs.existsSync(dstExtra)) {
            fs.copyFileSync(srcExtra, dstExtra)
          }
        }
        break
      } catch {
        // Ignore copy error and fall through to creating fresh DB
      }
    }
  }

  // Copy missing config files & covers directory from legacy %APPDATA%/soundwave
  const legacyAppDataDir = path.join(app.getPath('appData'), 'soundwave')
  if (
    path.resolve(legacyAppDataDir).toLowerCase() !== path.resolve(userDataDir).toLowerCase() &&
    fs.existsSync(legacyAppDataDir)
  ) {
    for (const fileName of ['settings.json', 'discord-config.json', 'widget-state.json']) {
      const srcFile = path.join(legacyAppDataDir, fileName)
      const dstFile = path.join(userDataDir, fileName)
      if (fs.existsSync(srcFile) && !fs.existsSync(dstFile)) {
        try {
          fs.copyFileSync(srcFile, dstFile)
        } catch {
          // Ignore individual file copy failure
        }
      }
    }
    copyDirMissingFiles(
      path.join(legacyAppDataDir, 'covers'),
      path.join(userDataDir, 'covers')
    )
  }
}

export function initDatabase(): Database.Database {
  if (db) return db

  const userDataDir = app.getPath('userData')
  fs.mkdirSync(userDataDir, { recursive: true })
  migrateLegacyUserData(userDataDir)
  dbPath = path.join(userDataDir, 'soundlex.db')

  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS tracks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT 'Unknown Artist',
      album TEXT NOT NULL DEFAULT 'Unknown Album',
      duration REAL NOT NULL DEFAULT 0,
      file_path TEXT UNIQUE,
      cover_path TEXT,
      public_cover_url TEXT,
      source_url TEXT,
      lufs REAL,
      waveform_json TEXT,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      music_video_id TEXT,
      music_video_title TEXT,
      lyrics_lrc TEXT,
      lyrics_plain TEXT,
      lyrics_source TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cover_path TEXT,
      source_url TEXT,
      auto_sync INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id INTEGER NOT NULL,
      track_id INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (playlist_id, track_id),
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
      FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS play_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_id INTEGER NOT NULL,
      played_at TEXT NOT NULL DEFAULT (datetime('now')),
      seconds_listened REAL NOT NULL DEFAULT 0,
      effect_mode TEXT NOT NULL DEFAULT 'Normal',
      was_repeated INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist_position
      ON playlist_tracks (playlist_id, position);

    CREATE INDEX IF NOT EXISTS idx_play_history_played_at
      ON play_history (played_at);

    CREATE INDEX IF NOT EXISTS idx_play_history_track_id
      ON play_history (track_id);
  `)

  // Safe idempotent migration for existing databases without lufs / waveform_json columns
  const columns = db.prepare(`PRAGMA table_info(tracks)`).all() as Array<{ name: string }>
  if (!columns.some((c) => c.name === 'lufs')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lufs REAL`)
  }
  if (!columns.some((c) => c.name === 'waveform_json')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN waveform_json TEXT`)
  }
  if (!columns.some((c) => c.name === 'public_cover_url')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN public_cover_url TEXT`)
  }
  if (!columns.some((c) => c.name === 'is_favorite')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0`)
  }
  if (!columns.some((c) => c.name === 'music_video_id')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN music_video_id TEXT`)
  }
  if (!columns.some((c) => c.name === 'music_video_title')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN music_video_title TEXT`)
  }
  if (!columns.some((c) => c.name === 'lyrics_lrc')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lyrics_lrc TEXT`)
  }
  if (!columns.some((c) => c.name === 'lyrics_plain')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lyrics_plain TEXT`)
  }
  if (!columns.some((c) => c.name === 'lyrics_source')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lyrics_source TEXT`)
  }

  // Safe idempotent migration for existing databases without playlist sync columns
  const plColumns = db.prepare(`PRAGMA table_info(playlists)`).all() as Array<{ name: string }>
  if (!plColumns.some((c) => c.name === 'source_url')) {
    db.exec(`ALTER TABLE playlists ADD COLUMN source_url TEXT`)
  }
  if (!plColumns.some((c) => c.name === 'auto_sync')) {
    db.exec(`ALTER TABLE playlists ADD COLUMN auto_sync INTEGER NOT NULL DEFAULT 0`)
  }
  if (!plColumns.some((c) => c.name === 'last_synced_at')) {
    db.exec(`ALTER TABLE playlists ADD COLUMN last_synced_at TEXT`)
  }

  return db
}

export function closeDatabase(): void {
  if (db) {
    db.close()
    db = null
  }
}

export function getTableNames(): string[] {
  const rows = ensureDb()
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all() as { name: string }[]
  return rows.map((r) => r.name)
}

export function getAllTracks(): Track[] {
  return ensureDb()
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
       FROM tracks
       ORDER BY created_at DESC, id DESC`
    )
    .all() as Track[]
}

export function searchTracks(query: string): Track[] {
  const norm = (s: string): string => s.toLocaleLowerCase('ru').replace(/ё/g, 'е')
  const trimmed = norm(query.trim())
  if (!trimmed) return getAllTracks()

  const tokens = trimmed.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return getAllTracks()

  return getAllTracks().filter((t) => {
    const haystack = `${norm(t.title ?? '')} ${norm(t.artist ?? '')} ${norm(t.album ?? '')}`
    return tokens.every((tok) => haystack.includes(tok))
  })
}

export function upsertTrack(input: CreateTrackInput): Track {
  const database = ensureDb()
  const title = input.title.trim() || 'Untitled'
  const artist = input.artist?.trim() || 'Unknown Artist'
  const album = input.album?.trim() || 'Unknown Album'
  const duration = Number.isFinite(input.duration) ? Math.max(0, input.duration ?? 0) : 0
  const filePath = input.file_path ?? null
  const coverPath = input.cover_path ?? null
  const publicCoverUrl =
    typeof input.public_cover_url === 'string' && input.public_cover_url.trim().length > 0
      ? input.public_cover_url.trim()
      : null
  const sourceUrl = input.source_url ?? null
  const lufs =
    typeof input.lufs === 'number' && Number.isFinite(input.lufs) ? input.lufs : null
  const waveformJson =
    typeof input.waveform_json === 'string' && input.waveform_json.trim().length > 0
      ? input.waveform_json
      : null

  if (filePath) {
    database
      .prepare(
        `INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           title = excluded.title,
           artist = excluded.artist,
           album = excluded.album,
           duration = excluded.duration,
           cover_path = COALESCE(excluded.cover_path, tracks.cover_path),
           public_cover_url = COALESCE(excluded.public_cover_url, tracks.public_cover_url),
           source_url = COALESCE(excluded.source_url, tracks.source_url),
           lufs = COALESCE(excluded.lufs, tracks.lufs),
           waveform_json = COALESCE(excluded.waveform_json, tracks.waveform_json)`
      )
      .run(
        title,
        artist,
        album,
        duration,
        filePath,
        coverPath,
        publicCoverUrl,
        sourceUrl,
        lufs,
        waveformJson
      )

    return database
      .prepare(
        `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
         FROM tracks WHERE file_path = ?`
      )
      .get(filePath) as Track
  }

  const info = database
    .prepare(
      `INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      title,
      artist,
      album,
      duration,
      filePath,
      coverPath,
      publicCoverUrl,
      sourceUrl,
      lufs,
      waveformJson
    )

  return database
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
       FROM tracks WHERE id = ?`
    )
    .get(info.lastInsertRowid) as Track
}

export function updateTrackMetadata(trackId: number, updates: TrackMetaUpdate): Track | null {
  const database = ensureDb()
  const existing = database
    .prepare(
      `SELECT id, title, artist, album, cover_path, public_cover_url FROM tracks WHERE id = ?`
    )
    .get(Number(trackId)) as
    | {
        id: number
        title: string
        artist: string
        album: string
        cover_path: string | null
        public_cover_url: string | null
      }
    | undefined
  if (!existing) return null

  const nextTitle = updates.title?.trim() || existing.title
  const nextArtist = updates.artist?.trim() || 'Unknown Artist'
  const nextAlbum = updates.album?.trim() || 'Unknown Album'
  const nextCoverPath =
    updates.coverPath !== undefined ? updates.coverPath : existing.cover_path
  const nextPublicCover =
    updates.publicCoverUrl !== undefined
      ? updates.publicCoverUrl
      : existing.public_cover_url

  database
    .prepare(
      `UPDATE tracks
       SET title = ?, artist = ?, album = ?, cover_path = ?, public_cover_url = ?
       WHERE id = ?`
    )
    .run(nextTitle, nextArtist, nextAlbum, nextCoverPath, nextPublicCover, Number(trackId))

  return database
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
       FROM tracks WHERE id = ?`
    )
    .get(Number(trackId)) as Track
}

export function getSmartPlaylistTracks(kind: SmartPlaylistKind): Track[] {
  const database = ensureDb()
  if (kind === 'recent') {
    return database
      .prepare(
        `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
         FROM tracks
         ORDER BY created_at DESC, id DESC
         LIMIT 50`
      )
      .all() as Track[]
  }

  if (kind === 'most-played') {
    return database
      .prepare(
        `SELECT t.id, t.title, t.artist, t.album, t.duration, t.file_path, t.cover_path, t.public_cover_url, t.source_url, t.lufs, t.waveform_json, t.is_favorite, t.music_video_id, t.music_video_title, t.created_at
         FROM tracks t
         INNER JOIN (
           SELECT track_id, COUNT(*) AS plays, SUM(seconds_listened) AS total_sec
           FROM play_history
           GROUP BY track_id
         ) ph ON ph.track_id = t.id
         ORDER BY ph.plays DESC, ph.total_sec DESC, t.id DESC
         LIMIT 50`
      )
      .all() as Track[]
  }

  // 'forgotten': never played OR last played more than 14 days ago
  return database
    .prepare(
      `SELECT t.id, t.title, t.artist, t.album, t.duration, t.file_path, t.cover_path, t.public_cover_url, t.source_url, t.lufs, t.waveform_json, t.is_favorite, t.music_video_id, t.music_video_title, t.created_at
       FROM tracks t
       LEFT JOIN (
         SELECT track_id, MAX(played_at) AS last_played
         FROM play_history
         GROUP BY track_id
       ) ph ON ph.track_id = t.id
       WHERE ph.last_played IS NULL OR datetime(ph.last_played) < datetime('now', '-14 days')
       ORDER BY COALESCE(ph.last_played, '1970-01-01') ASC, t.created_at ASC
       LIMIT 50`
    )
    .all() as Track[]
}

export function toggleTrackFavorite(trackId: number): Track | null {
  const database = ensureDb()
  const row = database
    .prepare(`SELECT is_favorite FROM tracks WHERE id = ?`)
    .get(Number(trackId)) as { is_favorite: number } | undefined
  if (!row) return null
  const next = row.is_favorite ? 0 : 1
  database
    .prepare(`UPDATE tracks SET is_favorite = ? WHERE id = ?`)
    .run(next, Number(trackId))
  return database
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, created_at
       FROM tracks WHERE id = ?`
    )
    .get(Number(trackId)) as Track
}

export function deleteTrack(id: number): void {
  ensureDb().prepare(`DELETE FROM tracks WHERE id = ?`).run(id)
}

export function getTrackPublicCoverUrl(trackId: number): string | null {
  const row = ensureDb()
    .prepare(`SELECT public_cover_url FROM tracks WHERE id = ?`)
    .get(Number(trackId)) as { public_cover_url: string | null } | undefined
  const url = row?.public_cover_url?.trim()
  if (url && url.startsWith('https://')) {
    return url
  }
  return null
}

export function updateTrackPublicCoverUrl(trackId: number, publicCoverUrl: string): void {
  const clean = publicCoverUrl.trim()
  if (!clean.startsWith('https://')) return
  ensureDb()
    .prepare(`UPDATE tracks SET public_cover_url = ? WHERE id = ?`)
    .run(clean, Number(trackId))
}

export function clearItunesPublicCoverCache(): number {
  const result = ensureDb()
    .prepare(`UPDATE tracks SET public_cover_url = NULL WHERE public_cover_url LIKE '%mzstatic.com%'`)
    .run()
  return result.changes
}

export function getAllPlaylists(): Playlist[] {
  return ensureDb()
    .prepare(
      `SELECT p.id, p.name, p.cover_path, p.source_url, p.auto_sync, p.last_synced_at, p.created_at,
              COUNT(pt.track_id) AS track_count
       FROM playlists p
       LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
       GROUP BY p.id
       ORDER BY p.created_at DESC, p.id DESC`
    )
    .all() as Playlist[]
}

export function createPlaylist(
  name: string,
  coverPath?: string | null,
  sourceUrl?: string | null
): Playlist {
  const database = ensureDb()
  const cleanName = name.trim() || 'Новый плейлист'
  const info = database
    .prepare(`INSERT INTO playlists (name, cover_path, source_url) VALUES (?, ?, ?)`)
    .run(cleanName, coverPath ?? null, sourceUrl ?? null)

  return database
    .prepare(
      `SELECT id, name, cover_path, source_url, auto_sync, last_synced_at, created_at, 0 AS track_count
       FROM playlists WHERE id = ?`
    )
    .get(info.lastInsertRowid) as Playlist
}

export function setPlaylistAutoSync(playlistId: number, autoSync: boolean): Playlist {
  const database = ensureDb()
  database
    .prepare(`UPDATE playlists SET auto_sync = ? WHERE id = ?`)
    .run(autoSync ? 1 : 0, playlistId)

  const row = database
    .prepare(
      `SELECT p.id, p.name, p.cover_path, p.source_url, p.auto_sync, p.last_synced_at, p.created_at,
              COUNT(pt.track_id) AS track_count
       FROM playlists p
       LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
       WHERE p.id = ?
       GROUP BY p.id`
    )
    .get(playlistId) as Playlist | undefined

  if (!row) {
    throw new Error('Плейлист не найден')
  }
  return row
}

export function deletePlaylist(id: number): void {
  ensureDb().prepare(`DELETE FROM playlists WHERE id = ?`).run(id)
}

export function getPlaylistTracks(playlistId: number): Track[] {
  return ensureDb()
    .prepare(
      `SELECT t.id, t.title, t.artist, t.album, t.duration, t.file_path, t.cover_path, t.public_cover_url, t.source_url, t.lufs, t.waveform_json, t.is_favorite, t.music_video_id, t.music_video_title, t.created_at
       FROM playlist_tracks pt
       INNER JOIN tracks t ON t.id = pt.track_id
       WHERE pt.playlist_id = ?
       ORDER BY pt.position ASC, t.id ASC`
    )
    .all(playlistId) as Track[]
}

export function addTrackToPlaylist(playlistId: number, trackId: number): void {
  const database = ensureDb()
  const row = database
    .prepare(
      `SELECT COALESCE(MAX(position), -1) + 1 AS nextPos
       FROM playlist_tracks
       WHERE playlist_id = ?`
    )
    .get(playlistId) as { nextPos: number }

  database
    .prepare(
      `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position)
       VALUES (?, ?, ?)`
    )
    .run(playlistId, trackId, row.nextPos)
}

export function removeTrackFromPlaylist(playlistId: number, trackId: number): void {
  ensureDb()
    .prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?`)
    .run(playlistId, trackId)
}

export function reorderPlaylistTracks(playlistId: number, orderedTrackIds: number[]): void {
  const database = ensureDb()
  const existing = database
    .prepare(
      `SELECT track_id FROM playlist_tracks
       WHERE playlist_id = ?
       ORDER BY position ASC, track_id ASC`
    )
    .all(playlistId) as Array<{ track_id: number }>
  const existingSet = new Set(existing.map((r) => r.track_id))
  const finalOrder: number[] = []
  const seen = new Set<number>()
  for (const id of orderedTrackIds) {
    const n = Number(id)
    if (existingSet.has(n) && !seen.has(n)) {
      seen.add(n)
      finalOrder.push(n)
    }
  }
  for (const row of existing) {
    if (!seen.has(row.track_id)) {
      finalOrder.push(row.track_id)
    }
  }
  const stmt = database.prepare(
    `UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?`
  )
  const tx = database.transaction((ids: number[]) => {
    ids.forEach((trackId, idx) => {
      stmt.run(idx, playlistId, trackId)
    })
  })
  tx(finalOrder)
}

function normalizeEffectMode(mode: string | undefined | null): AnalyticsEffectMode {
  if (mode === 'Slowed + Reverb') return 'Slowed + Reverb'
  if (mode === 'Nightcore') return 'Nightcore'
  return 'Normal'
}

function parseUtcTimestampMs(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC without 'Z'
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function getPeriodCutoffMs(period: AnalyticsPeriod, nowMs = Date.now()): number | null {
  if (period === 'all') return null
  const now = new Date(nowMs)
  if (period === 'today') {
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
    return startOfDay.getTime()
  }
  if (period === 'week') return nowMs - 7 * 24 * 60 * 60 * 1000
  if (period === 'month') return nowMs - 30 * 24 * 60 * 60 * 1000
  return nowMs - 365 * 24 * 60 * 60 * 1000
}

export function recordPlayHistory(input: RecordPlayInput): number {
  const database = ensureDb()
  const playedAt =
    typeof input.playedAt === 'string' && input.playedAt.trim().length > 0
      ? input.playedAt.trim()
      : new Date().toISOString()
  const seconds = Number.isFinite(input.secondsListened)
    ? Math.max(0, Math.round(input.secondsListened * 10) / 10)
    : 0
  const mode = normalizeEffectMode(input.effectMode)
  const repeated = input.wasRepeated ? 1 : 0

  const info = database
    .prepare(
      `INSERT INTO play_history (track_id, played_at, seconds_listened, effect_mode, was_repeated)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(Number(input.trackId), playedAt, seconds, mode, repeated)
  return Number(info.lastInsertRowid)
}

export function updatePlayHistory(
  id: number,
  secondsListened: number,
  effectMode: AnalyticsEffectMode,
  wasRepeated: boolean
): void {
  const seconds = Number.isFinite(secondsListened)
    ? Math.max(0, Math.round(secondsListened * 10) / 10)
    : 0
  const mode = normalizeEffectMode(effectMode)
  ensureDb()
    .prepare(
      `UPDATE play_history
       SET seconds_listened = ?, effect_mode = ?, was_repeated = ?
       WHERE id = ?`
    )
    .run(seconds, mode, wasRepeated ? 1 : 0, Number(id))
}

interface RawHistoryRow {
  history_id: number
  played_at: string
  seconds_listened: number
  effect_mode: string
  was_repeated: number
  id: number
  title: string
  artist: string
  album: string
  duration: number
  file_path: string | null
  cover_path: string | null
  public_cover_url: string | null
  source_url: string | null
  lufs: number | null
  waveform_json: string | null
  created_at: string
}

export function getWrappedAnalytics(
  period: AnalyticsPeriod,
  nowMs = Date.now()
): WrappedStats {
  const rows = ensureDb()
    .prepare(
      `SELECT ph.id AS history_id, ph.played_at, ph.seconds_listened, ph.effect_mode, ph.was_repeated,
              t.id, t.title, t.artist, t.album, t.duration, t.file_path, t.cover_path, t.public_cover_url, t.source_url,
              t.lufs, t.waveform_json, t.created_at
       FROM play_history ph
       INNER JOIN tracks t ON t.id = ph.track_id
       ORDER BY ph.played_at DESC, ph.id DESC`
    )
    .all() as RawHistoryRow[]

  const cutoffMs = getPeriodCutoffMs(period, nowMs)
  let totalSeconds = 0
  let totalPlays = 0

  const trackMap = new Map<
    number,
    { track: Track; playCount: number; repeatCount: number; totalSeconds: number }
  >()
  const artistMap = new Map<
    string,
    {
      artist: string
      coverPath: string | null
      topTrackSec: number
      playCount: number
      totalSeconds: number
      trackIds: Set<number>
    }
  >()
  const modeTotals: Record<AnalyticsEffectMode, number> = {
    Normal: 0,
    'Slowed + Reverb': 0,
    Nightcore: 0
  }
  const hourlyBuckets: WrappedHourStat[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    seconds: 0,
    plays: 0
  }))

  for (const row of rows) {
    const tsMs = parseUtcTimestampMs(row.played_at)
    if (tsMs === null) continue
    if (cutoffMs !== null && tsMs < cutoffMs) continue

    const sec = Number.isFinite(row.seconds_listened) ? Math.max(0, row.seconds_listened) : 0
    if (sec <= 0) continue

    totalSeconds += sec
    totalPlays += 1

    const track: Track = {
      id: row.id,
      title: row.title,
      artist: row.artist,
      album: row.album,
      duration: row.duration,
      file_path: row.file_path,
      cover_path: row.cover_path,
      public_cover_url: row.public_cover_url,
      source_url: row.source_url,
      lufs: row.lufs,
      waveform_json: row.waveform_json,
      created_at: row.created_at
    }

    const existingTrack = trackMap.get(track.id)
    if (existingTrack) {
      existingTrack.playCount += 1
      existingTrack.totalSeconds += sec
      if (row.was_repeated) existingTrack.repeatCount += 1
    } else {
      trackMap.set(track.id, {
        track,
        playCount: 1,
        repeatCount: row.was_repeated ? 1 : 0,
        totalSeconds: sec
      })
    }

    const artistKey = (row.artist || 'Unknown Artist').trim() || 'Unknown Artist'
    const existingArtist = artistMap.get(artistKey)
    if (existingArtist) {
      existingArtist.playCount += 1
      existingArtist.totalSeconds += sec
      existingArtist.trackIds.add(track.id)
      if (!existingArtist.coverPath && track.cover_path) {
        existingArtist.coverPath = track.cover_path
      } else if (track.cover_path && sec > existingArtist.topTrackSec) {
        existingArtist.coverPath = track.cover_path
        existingArtist.topTrackSec = sec
      }
    } else {
      artistMap.set(artistKey, {
        artist: artistKey,
        coverPath: track.cover_path,
        topTrackSec: track.cover_path ? sec : 0,
        playCount: 1,
        totalSeconds: sec,
        trackIds: new Set([track.id])
      })
    }

    const mode = normalizeEffectMode(row.effect_mode)
    modeTotals[mode] += sec

    const localHour = new Date(tsMs).getHours()
    if (localHour >= 0 && localHour < 24) {
      hourlyBuckets[localHour].seconds += sec
      hourlyBuckets[localHour].plays += 1
    }
  }

  const topTracks: WrappedTopTrack[] = Array.from(trackMap.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds || b.playCount - a.playCount)
    .slice(0, 5)
    .map(({ track, playCount, totalSeconds: s }) => ({
      track,
      playCount,
      totalSeconds: Math.round(s)
    }))

  const topArtists: WrappedTopArtist[] = Array.from(artistMap.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds || b.playCount - a.playCount)
    .slice(0, 5)
    .map(({ artist, coverPath, playCount, totalSeconds: s, trackIds }) => ({
      artist,
      coverPath,
      playCount,
      totalSeconds: Math.round(s),
      trackIds: Array.from(trackIds)
    }))

  const modeOrder: AnalyticsEffectMode[] = ['Normal', 'Slowed + Reverb', 'Nightcore']
  const vibeDistribution: WrappedVibeStat[] = modeOrder.map((mode) => {
    const seconds = Math.round(modeTotals[mode])
    const percent = totalSeconds > 0 ? Math.round((modeTotals[mode] / totalSeconds) * 100) : 0
    return { mode, seconds, percent }
  })
  // Ensure non-empty percentages sum to 100
  if (totalSeconds > 0) {
    const pctSum = vibeDistribution.reduce((acc, item) => acc + item.percent, 0)
    if (pctSum !== 100) {
      const largest = vibeDistribution.reduce((best, cur) =>
        cur.seconds > best.seconds ? cur : best
      )
      largest.percent = Math.max(0, largest.percent + (100 - pctSum))
    }
  }

  let peakHour: number | null = null
  let maxHourSec = 0
  const hourlyActivity = hourlyBuckets.map((bucket) => {
    const rounded = Math.round(bucket.seconds)
    if (rounded > maxHourSec) {
      maxHourSec = rounded
      peakHour = bucket.hour
    }
    return { hour: bucket.hour, seconds: rounded, plays: bucket.plays }
  })

  const repeatedCandidates = Array.from(trackMap.values()).filter((item) => item.repeatCount > 0)
  repeatedCandidates.sort(
    (a, b) =>
      b.repeatCount - a.repeatCount ||
      b.playCount - a.playCount ||
      b.totalSeconds - a.totalSeconds
  )
  const onRepeatTrack: WrappedOnRepeat | null =
    repeatedCandidates.length > 0
      ? {
          track: repeatedCandidates[0].track,
          repeatCount: repeatedCandidates[0].repeatCount,
          playCount: repeatedCandidates[0].playCount,
          totalSeconds: Math.round(repeatedCandidates[0].totalSeconds)
        }
      : null

  const toLocalDayKey = (ms: number): string => {
    const d = new Date(ms)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  const activeDayKeys = new Set<string>()
  for (const row of rows) {
    const tsMs = parseUtcTimestampMs(row.played_at)
    if (tsMs === null) continue
    const sec = Number.isFinite(row.seconds_listened) ? Math.max(0, row.seconds_listened) : 0
    if (sec >= 15) activeDayKeys.add(toLocalDayKey(tsMs))
  }

  const todayKey = toLocalDayKey(nowMs)
  const yesterdayKey = toLocalDayKey(nowMs - 86400000)
  const listenedToday = activeDayKeys.has(todayKey)

  let streakDays = 0
  if (activeDayKeys.has(todayKey) || activeDayKeys.has(yesterdayKey)) {
    let cursorMs = activeDayKeys.has(todayKey) ? nowMs : nowMs - 86400000
    while (activeDayKeys.has(toLocalDayKey(cursorMs))) {
      streakDays += 1
      cursorMs -= 86400000
    }
  }

  const sortedDayMs = Array.from(activeDayKeys)
    .map((k) => {
      const [y, m, d] = k.split('-').map(Number)
      return new Date(y, m - 1, d, 12, 0, 0).getTime()
    })
    .sort((a, b) => a - b)
  let bestStreakDays = 0
  let run = 0
  for (let i = 0; i < sortedDayMs.length; i++) {
    if (i > 0 && Math.round((sortedDayMs[i] - sortedDayMs[i - 1]) / 86400000) === 1) {
      run += 1
    } else {
      run = 1
    }
    if (run > bestStreakDays) bestStreakDays = run
  }

  return {
    period,
    totalSeconds: Math.round(totalSeconds),
    totalPlays,
    avgSessionSeconds: totalPlays > 0 ? Math.round(totalSeconds / totalPlays) : 0,
    topTracks,
    topArtists,
    vibeDistribution,
    hourlyActivity,
    onRepeatTrack,
    peakHour,
    streakDays,
    bestStreakDays,
    listenedToday
  }
}
