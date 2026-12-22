from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

from config import DB_PATH


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 10000")
    return conn


def init_db(db_path: Path | None = None) -> None:
    with _connect(db_path) as conn:
        conn.executescript(
            """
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
            """
        )
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(tracks)").fetchall()}
        if "lufs" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN lufs REAL")
        if "waveform_json" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN waveform_json TEXT")
        if "public_cover_url" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN public_cover_url TEXT")
        if "is_favorite" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0")
        if "music_video_id" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN music_video_id TEXT")
        if "music_video_title" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN music_video_title TEXT")
        if "lyrics_lrc" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN lyrics_lrc TEXT")
        if "lyrics_plain" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN lyrics_plain TEXT")
        if "lyrics_source" not in cols:
            conn.execute("ALTER TABLE tracks ADD COLUMN lyrics_source TEXT")

        pl_cols = {row["name"] for row in conn.execute("PRAGMA table_info(playlists)").fetchall()}
        if "source_url" not in pl_cols:
            conn.execute("ALTER TABLE playlists ADD COLUMN source_url TEXT")
        if "auto_sync" not in pl_cols:
            conn.execute("ALTER TABLE playlists ADD COLUMN auto_sync INTEGER NOT NULL DEFAULT 0")
        if "last_synced_at" not in pl_cols:
            conn.execute("ALTER TABLE playlists ADD COLUMN last_synced_at TEXT")


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def get_track(track_id: int, db_path: Path | None = None) -> dict[str, Any] | None:
    with _connect(db_path) as conn:
        row = conn.execute(
            """
            SELECT id, title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json, is_favorite, music_video_id, music_video_title, lyrics_lrc, lyrics_plain, lyrics_source, created_at
            FROM tracks WHERE id = ?
            """,
            (track_id,),
        ).fetchone()
        return _row_to_dict(row)


def update_track_lyrics(
    track_id: int,
    lyrics_lrc: str | None,
    lyrics_plain: str | None,
    lyrics_source: str | None,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE tracks SET lyrics_lrc = ?, lyrics_plain = ?, lyrics_source = ? WHERE id = ?",
            (lyrics_lrc, lyrics_plain, lyrics_source, int(track_id)),
        )


def update_track_music_video(
    track_id: int,
    video_id: str | None,
    video_title: str | None,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE tracks SET music_video_id = ?, music_video_title = ? WHERE id = ?",
            (video_id, video_title, int(track_id)),
        )


def update_track_metadata(
    track_id: int,
    *,
    title: str | None = None,
    artist: str | None = None,
    album: str | None = None,
    cover_path: str | None = None,
    public_cover_url: str | None = None,
    update_cover_path: bool = False,
    update_public_cover_url: bool = False,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    with _connect(db_path) as conn:
        row = conn.execute("SELECT * FROM tracks WHERE id = ?", (int(track_id),)).fetchone()
        if row is None:
            return None
        current = dict(row)
        next_title = (title.strip() if isinstance(title, str) and title.strip() else current["title"])
        next_artist = (
            artist.strip() if isinstance(artist, str) and artist.strip() else "Unknown Artist"
        ) if artist is not None else current["artist"]
        next_album = (
            album.strip() if isinstance(album, str) and album.strip() else "Unknown Album"
        ) if album is not None else current["album"]
        next_cover_path = cover_path if update_cover_path else current.get("cover_path")
        next_public_cover = (
            public_cover_url if update_public_cover_url else current.get("public_cover_url")
        )
        conn.execute(
            """
            UPDATE tracks
            SET title = ?, artist = ?, album = ?, cover_path = ?, public_cover_url = ?
            WHERE id = ?
            """,
            (
                next_title,
                next_artist,
                next_album,
                next_cover_path,
                next_public_cover,
                int(track_id),
            ),
        )
        updated = conn.execute("SELECT * FROM tracks WHERE id = ?", (int(track_id),)).fetchone()
        return _row_to_dict(updated)


def update_track_lufs(track_id: int, lufs: float, db_path: Path | None = None) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE tracks SET lufs = ? WHERE id = ?",
            (float(lufs), int(track_id)),
        )


def get_tracks_missing_lufs(db_path: Path | None = None) -> list[dict[str, Any]]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, file_path
            FROM tracks
            WHERE lufs IS NULL AND file_path IS NOT NULL
            ORDER BY id ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def update_track_waveform(
    track_id: int,
    waveform_json: str,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE tracks SET waveform_json = ? WHERE id = ?",
            (str(waveform_json), int(track_id)),
        )


def get_tracks_missing_waveform(db_path: Path | None = None) -> list[dict[str, Any]]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, file_path
            FROM tracks
            WHERE (waveform_json IS NULL OR trim(waveform_json) = '')
              AND file_path IS NOT NULL
            ORDER BY id ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def find_existing_track(
    source_url: str | None = None,
    title: str | None = None,
    artist: str | None = None,
    file_path: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any] | None:
    with _connect(db_path) as conn:
        if file_path:
            row = conn.execute(
                "SELECT * FROM tracks WHERE file_path = ? LIMIT 1",
                (file_path,),
            ).fetchone()
            if row:
                return dict(row)

        if source_url and source_url.strip():
            row = conn.execute(
                "SELECT * FROM tracks WHERE source_url = ? LIMIT 1",
                (source_url.strip(),),
            ).fetchone()
            if row:
                return dict(row)

        if title and artist:
            t = title.strip()
            a = artist.strip()
            if t and a and a.lower() != "unknown artist":
                row = conn.execute(
                    """
                    SELECT * FROM tracks
                    WHERE lower(trim(title)) = lower(?) AND lower(trim(artist)) = lower(?)
                    LIMIT 1
                    """,
                    (t, a),
                ).fetchone()
                if row:
                    return dict(row)

    return None


def upsert_track(
    *,
    title: str,
    artist: str = "Unknown Artist",
    album: str = "Unknown Album",
    duration: float = 0.0,
    file_path: str | None = None,
    cover_path: str | None = None,
    public_cover_url: str | None = None,
    source_url: str | None = None,
    lufs: float | None = None,
    waveform_json: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    clean_title = (title or "Untitled").strip() or "Untitled"
    clean_artist = (artist or "Unknown Artist").strip() or "Unknown Artist"
    clean_album = (album or "Unknown Album").strip() or "Unknown Album"
    clean_duration = max(0.0, float(duration or 0.0))
    clean_public_cover: str | None = None
    if isinstance(public_cover_url, str):
        raw_cover = public_cover_url.strip()
        if raw_cover.startswith("https://"):
            clean_public_cover = raw_cover
        elif raw_cover.startswith("http://"):
            clean_public_cover = "https://" + raw_cover[len("http://"):]
    clean_lufs = float(lufs) if lufs is not None else None
    clean_waveform = (
        waveform_json.strip() if isinstance(waveform_json, str) and waveform_json.strip() else None
    )

    with _connect(db_path) as conn:
        if file_path:
            conn.execute(
                """
                INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json)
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
                  waveform_json = COALESCE(excluded.waveform_json, tracks.waveform_json)
                """,
                (
                    clean_title,
                    clean_artist,
                    clean_album,
                    clean_duration,
                    file_path,
                    cover_path,
                    clean_public_cover,
                    source_url,
                    clean_lufs,
                    clean_waveform,
                ),
            )
            row = conn.execute(
                "SELECT * FROM tracks WHERE file_path = ?",
                (file_path,),
            ).fetchone()
            return dict(row)

        cur = conn.execute(
            """
            INSERT INTO tracks (title, artist, album, duration, file_path, cover_path, public_cover_url, source_url, lufs, waveform_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                clean_title,
                clean_artist,
                clean_album,
                clean_duration,
                None,
                cover_path,
                clean_public_cover,
                source_url,
                clean_lufs,
                clean_waveform,
            ),
        )
        row = conn.execute(
            "SELECT * FROM tracks WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)


def create_playlist(
    name: str,
    cover_path: str | None = None,
    source_url: str | None = None,
    auto_sync: int = 0,
    last_synced_at: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    clean_name = (name or "Новый плейлист").strip() or "Новый плейлист"
    clean_source = source_url.strip() if isinstance(source_url, str) and source_url.strip() else None
    with _connect(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO playlists (name, cover_path, source_url, auto_sync, last_synced_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (clean_name, cover_path, clean_source, 1 if auto_sync else 0, last_synced_at),
        )
        row = conn.execute(
            """
            SELECT id, name, cover_path, source_url, auto_sync, last_synced_at, created_at
            FROM playlists WHERE id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)


def get_playlist(playlist_id: int, db_path: Path | None = None) -> dict[str, Any] | None:
    with _connect(db_path) as conn:
        row = conn.execute(
            """
            SELECT id, name, cover_path, source_url, auto_sync, last_synced_at, created_at
            FROM playlists WHERE id = ?
            """,
            (int(playlist_id),),
        ).fetchone()
        return _row_to_dict(row)


def get_auto_sync_playlists(db_path: Path | None = None) -> list[dict[str, Any]]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, name, cover_path, source_url, auto_sync, last_synced_at, created_at
            FROM playlists
            WHERE auto_sync = 1 AND source_url IS NOT NULL AND trim(source_url) != ''
            ORDER BY id ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


def update_playlist_sync_meta(
    playlist_id: int,
    last_synced_at: str,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE playlists SET last_synced_at = ? WHERE id = ?",
            (str(last_synced_at), int(playlist_id)),
        )


def set_playlist_auto_sync(
    playlist_id: int,
    auto_sync: bool,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            "UPDATE playlists SET auto_sync = ? WHERE id = ?",
            (1 if auto_sync else 0, int(playlist_id)),
        )


def get_next_playlist_position(playlist_id: int, db_path: Path | None = None) -> int:
    with _connect(db_path) as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM playlist_tracks WHERE playlist_id = ?",
            (int(playlist_id),),
        ).fetchone()
        return int(row["next_pos"]) if row is not None else 0


def bind_track_to_playlist(
    playlist_id: int,
    track_id: int,
    position: int,
    db_path: Path | None = None,
) -> None:
    with _connect(db_path) as conn:
        conn.execute(
            """
            INSERT INTO playlist_tracks (playlist_id, track_id, position)
            VALUES (?, ?, ?)
            ON CONFLICT(playlist_id, track_id) DO UPDATE SET position = excluded.position
            """,
            (playlist_id, track_id, int(position)),
        )


def get_playlist_tracks(playlist_id: int, db_path: Path | None = None) -> list[dict[str, Any]]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT t.*, pt.position
            FROM playlist_tracks pt
            INNER JOIN tracks t ON t.id = pt.track_id
            WHERE pt.playlist_id = ?
            ORDER BY pt.position ASC, t.id ASC
            """,
            (playlist_id,),
        ).fetchall()
        return [dict(r) for r in rows]
