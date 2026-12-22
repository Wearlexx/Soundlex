from __future__ import annotations

import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from config import COVERS_DIR, load_settings
from database import (
    bind_track_to_playlist,
    find_existing_track,
    get_auto_sync_playlists,
    get_next_playlist_position,
    get_playlist,
    get_playlist_tracks,
    update_playlist_sync_meta,
)
from queue_manager import queue_manager
from services.text_utils import format_user_error
from services.url_router import detect_url
from ws_manager import broadcaster

SYNC_INTERVAL_SECONDS = 24 * 60 * 60  # 24 hours
SCHEDULER_INITIAL_DELAY_SECONDS = 60.0
SCHEDULER_POLL_SECONDS = 30 * 60.0  # Check every 30 minutes


def _parse_iso_utc(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        normalized = text[:-1] + "+00:00" if text.endswith("Z") else text
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _norm_key(title: str | None, artist: str | None) -> tuple[str, str] | None:
    t = (title or "").strip().lower()
    a = (artist or "").strip().lower()
    if not t or not a or a == "unknown artist":
        return None
    return (t, a)


class PlaylistSyncManager:
    """
    Synchronizes playlists imported from external URLs and runs a lightweight
    background scheduler that checks auto_sync=1 playlists every 24 hours.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._syncing_ids: set[int] = set()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def sync_playlist(
        self,
        playlist_id: int,
        *,
        is_scheduled: bool = False,
        db_path: Path | None = None,
        inspector: Callable[[str, str, str, str], dict[str, Any]] | None = None,
        downloader: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        pid = int(playlist_id)
        playlist = get_playlist(pid, db_path=db_path)
        if not playlist:
            raise LookupError("Плейлист не найден")

        source_url = (playlist.get("source_url") or "").strip()
        if not source_url:
            raise ValueError("У этого плейлиста нет ссылки для синхронизации")

        playlist_name = (playlist.get("name") or "Плейлист").strip()

        with self._lock:
            if pid in self._syncing_ids:
                raise RuntimeError("Плейлист уже синхронизируется")
            self._syncing_ids.add(pid)

        broadcaster.broadcast_threadsafe(
            {
                "type": "playlist_sync_started",
                "playlist_id": pid,
                "playlist_name": playlist_name,
                "is_scheduled": is_scheduled,
            }
        )

        added_count = 0
        failed_count = 0
        total_remote = 0
        try:
            detected = detect_url(source_url)
            settings = load_settings()
            proxy = settings["proxy"]
            vk_token = settings["vk_token"]

            if inspector is not None:
                meta = inspector(detected.platform, detected.normalized_url, proxy, vk_token)
            else:
                meta = queue_manager.inspect_url(
                    detected.platform,
                    detected.normalized_url,
                    proxy=proxy,
                    vk_token=vk_token,
                    yandex_token=settings.get("yandex_token", ""),
                )

            remote_tracks: list[dict[str, Any]] = meta.get("tracks") or []
            if meta.get("kind") != "playlist" and not remote_tracks:
                if meta.get("url"):
                    remote_tracks = [meta]
            total_remote = len(remote_tracks)

            current_tracks = get_playlist_tracks(pid, db_path=db_path)
            existing_urls = {
                (t.get("source_url") or "").strip().lower()
                for t in current_tracks
                if (t.get("source_url") or "").strip()
            }
            existing_keys = {
                k
                for k in (_norm_key(t.get("title"), t.get("artist")) for t in current_tracks)
                if k is not None
            }
            existing_ids = {int(t["id"]) for t in current_tracks}

            next_pos = get_next_playlist_position(pid, db_path=db_path)

            for track_meta in remote_tracks:
                if not isinstance(track_meta, dict):
                    continue
                t_url = (track_meta.get("url") or "").strip()
                t_url_norm = t_url.lower()
                t_title = (track_meta.get("title") or "Untitled").strip()
                t_artist = (track_meta.get("artist") or "Unknown Artist").strip()
                t_key = _norm_key(t_title, t_artist)

                if (t_url_norm and t_url_norm in existing_urls) or (
                    t_key is not None and t_key in existing_keys
                ):
                    continue

                try:
                    existing_lib = find_existing_track(
                        source_url=t_url or None,
                        title=t_title,
                        artist=t_artist,
                        db_path=db_path,
                    )
                    if existing_lib:
                        tid = int(existing_lib["id"])
                        if tid in existing_ids:
                            continue
                        bind_track_to_playlist(pid, tid, next_pos, db_path=db_path)
                        existing_ids.add(tid)
                        if t_url_norm:
                            existing_urls.add(t_url_norm)
                        if t_key is not None:
                            existing_keys.add(t_key)
                        lib_key = _norm_key(existing_lib.get("title"), existing_lib.get("artist"))
                        if lib_key is not None:
                            existing_keys.add(lib_key)
                        next_pos += 1
                        added_count += 1
                        continue

                    if downloader is not None:
                        saved = downloader(detected.platform, track_meta)
                    else:
                        saved = queue_manager.download_track_sync(
                            detected.platform,
                            track_meta,
                            music_dir=settings["music_dir"],
                            proxy=proxy,
                            covers_dir=str(COVERS_DIR),
                            db_path=db_path,
                        )
                    tid = int(saved["id"])
                    if tid not in existing_ids:
                        bind_track_to_playlist(pid, tid, next_pos, db_path=db_path)
                        existing_ids.add(tid)
                        next_pos += 1
                        added_count += 1
                    if t_url_norm:
                        existing_urls.add(t_url_norm)
                    if t_key is not None:
                        existing_keys.add(t_key)
                except Exception:
                    failed_count += 1

            last_synced_at = datetime.now(timezone.utc).isoformat()
            update_playlist_sync_meta(pid, last_synced_at, db_path=db_path)

            summary = {
                "playlist_id": pid,
                "playlist_name": playlist_name,
                "added_count": added_count,
                "failed_count": failed_count,
                "total_remote": total_remote,
                "last_synced_at": last_synced_at,
            }

            if added_count > 0:
                broadcaster.broadcast_threadsafe(
                    {"type": "track_imported", "track_id": None, "playlist_id": pid}
                )

            broadcaster.broadcast_threadsafe(
                {
                    "type": "playlist_sync_completed",
                    **summary,
                    "is_scheduled": is_scheduled,
                }
            )
            return summary
        except Exception as exc:
            broadcaster.broadcast_threadsafe(
                {
                    "type": "playlist_sync_error",
                    "playlist_id": pid,
                    "playlist_name": playlist_name,
                    "message": format_user_error(exc),
                    "is_scheduled": is_scheduled,
                }
            )
            raise
        finally:
            with self._lock:
                self._syncing_ids.discard(pid)

    def _run_scheduled_pass(self) -> None:
        now = datetime.now(timezone.utc)
        try:
            playlists = get_auto_sync_playlists()
        except Exception:
            return

        for pl in playlists:
            if self._stop_event.is_set():
                return
            last_dt = _parse_iso_utc(pl.get("last_synced_at"))
            if last_dt is not None and (now - last_dt).total_seconds() < SYNC_INTERVAL_SECONDS:
                continue
            try:
                self.sync_playlist(int(pl["id"]), is_scheduled=True)
            except Exception:
                # Errors are already broadcast; keep processing other playlists
                continue

    def _scheduler_loop(self) -> None:
        if self._stop_event.wait(SCHEDULER_INITIAL_DELAY_SECONDS):
            return
        while not self._stop_event.is_set():
            self._run_scheduled_pass()
            if self._stop_event.wait(SCHEDULER_POLL_SECONDS):
                return

    def start_scheduler(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = threading.Thread(
                target=self._scheduler_loop,
                name="sw-pl-sync",
                daemon=True,
            )
            self._thread.start()

    def stop_scheduler(self) -> None:
        self._stop_event.set()


playlist_sync_manager = PlaylistSyncManager()
