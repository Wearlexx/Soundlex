import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import type { CreateTrackInput, Playlist, Track } from '@shared/types'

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

export function initDatabase(): Database.Database {
  if (db) return db

  const userDataDir = app.getPath('userData')
  fs.mkdirSync(userDataDir, { recursive: true })
  dbPath = path.join(userDataDir, 'soundwave.db')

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
      source_url TEXT,
      lufs REAL,
      waveform_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cover_path TEXT,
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

    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist_position
      ON playlist_tracks (playlist_id, position);
  `)

  // Safe idempotent migration for existing databases without lufs / waveform_json columns
  const columns = db.prepare(`PRAGMA table_info(tracks)`).all() as Array<{ name: string }>
  if (!columns.some((c) => c.name === 'lufs')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN lufs REAL`)
  }
  if (!columns.some((c) => c.name === 'waveform_json')) {
    db.exec(`ALTER TABLE tracks ADD COLUMN waveform_json TEXT`)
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
      `SELECT id, title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json, created_at
       FROM tracks
       ORDER BY created_at DESC, id DESC`
    )
    .all() as Track[]
}

export function searchTracks(query: string): Track[] {
  const trimmed = query.trim()
  if (!trimmed) return getAllTracks()

  const pattern = `%${trimmed}%`
  return ensureDb()
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json, created_at
       FROM tracks
       WHERE title LIKE ? OR artist LIKE ? OR album LIKE ?
       ORDER BY created_at DESC, id DESC`
    )
    .all(pattern, pattern, pattern) as Track[]
}

export function upsertTrack(input: CreateTrackInput): Track {
  const database = ensureDb()
  const title = input.title.trim() || 'Untitled'
  const artist = input.artist?.trim() || 'Unknown Artist'
  const album = input.album?.trim() || 'Unknown Album'
  const duration = Number.isFinite(input.duration) ? Math.max(0, input.duration ?? 0) : 0
  const filePath = input.file_path ?? null
  const coverPath = input.cover_path ?? null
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
        `INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           title = excluded.title,
           artist = excluded.artist,
           album = excluded.album,
           duration = excluded.duration,
           cover_path = COALESCE(excluded.cover_path, tracks.cover_path),
           source_url = COALESCE(excluded.source_url, tracks.source_url),
           lufs = COALESCE(excluded.lufs, tracks.lufs),
           waveform_json = COALESCE(excluded.waveform_json, tracks.waveform_json)`
      )
      .run(title, artist, album, duration, filePath, coverPath, sourceUrl, lufs, waveformJson)

    return database
      .prepare(
        `SELECT id, title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json, created_at
         FROM tracks WHERE file_path = ?`
      )
      .get(filePath) as Track
  }

  const info = database
    .prepare(
      `INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(title, artist, album, duration, filePath, coverPath, sourceUrl, lufs, waveformJson)

  return database
    .prepare(
      `SELECT id, title, artist, album, duration, file_path, cover_path, source_url, lufs, waveform_json, created_at
       FROM tracks WHERE id = ?`
    )
    .get(info.lastInsertRowid) as Track
}

export function deleteTrack(id: number): void {
  ensureDb().prepare(`DELETE FROM tracks WHERE id = ?`).run(id)
}

export function getAllPlaylists(): Playlist[] {
  return ensureDb()
    .prepare(
      `SELECT p.id, p.name, p.cover_path, p.created_at,
              COUNT(pt.track_id) AS track_count
       FROM playlists p
       LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
       GROUP BY p.id
       ORDER BY p.created_at DESC, p.id DESC`
    )
    .all() as Playlist[]
}

export function createPlaylist(name: string, coverPath?: string | null): Playlist {
  const database = ensureDb()
  const cleanName = name.trim() || 'Новый плейлист'
  const info = database
    .prepare(`INSERT INTO playlists (name, cover_path) VALUES (?, ?)`)
    .run(cleanName, coverPath ?? null)

  return database
    .prepare(
      `SELECT id, name, cover_path, created_at, 0 AS track_count
       FROM playlists WHERE id = ?`
    )
    .get(info.lastInsertRowid) as Playlist
}

export function deletePlaylist(id: number): void {
  ensureDb().prepare(`DELETE FROM playlists WHERE id = ?`).run(id)
}

export function getPlaylistTracks(playlistId: number): Track[] {
  return ensureDb()
    .prepare(
      `SELECT t.id, t.title, t.artist, t.album, t.duration, t.file_path, t.cover_path, t.source_url, t.lufs, t.waveform_json, t.created_at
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
