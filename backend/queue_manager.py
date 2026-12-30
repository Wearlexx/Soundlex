from __future__ import annotations

import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from config import COVERS_DIR, load_settings
from database import bind_track_to_playlist, create_playlist, find_existing_track, upsert_track
from models import ImportResponse, PlatformType, QueueItemModel
from services.apple_music_service import download_apple_music_track, inspect_apple_music
from services.image_utils import download_and_process_cover
from services.loudness_service import measure_integrated_lufs
from services.soundcloud_service import download_soundcloud_track, inspect_soundcloud
from services.spotify_service import download_spotify_track, inspect_spotify
from services.telegram_service import download_telegram_track, inspect_telegram
from services.text_utils import format_user_error
from services.url_router import detect_url
from services.vk_service import download_vk_track, inspect_vk
from services.waveform_service import extract_waveform_json
from services.yandex_music_service import download_yandex_music_track, inspect_yandex_music
from services.youtube_service import download_youtube_track, inspect_youtube
from ws_manager import broadcaster


class DownloadQueueManager:
    def __init__(self, max_workers: int = 8) -> None:
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="sw-dl")
        self._items: dict[str, QueueItemModel] = {}
        self._playlist_progress: dict[int, dict[str, Any]] = {}
        self._lock = threading.Lock()

    def _emit_playlist_progress(self, playlist_id: int | None, platform: PlatformType) -> None:
        if playlist_id is None:
            return
        with self._lock:
            meta = self._playlist_progress.get(playlist_id)
            if not meta:
                return
            total = int(meta["total"])
            name = str(meta["name"])
            items = [i for i in self._items.values() if i.playlist_id == playlist_id]
            completed = sum(1 for i in items if i.status in ("done", "skipped", "error"))
        label = (
            f'Скачивание канала "{name}": {completed} / {total} треков'
            if platform == "telegram"
            else f'Плейлист "{name}": {completed} / {total} треков'
        )
        broadcaster.broadcast_threadsafe(
            {
                "type": "channel_progress",
                "playlist_id": playlist_id,
                "playlist_name": name,
                "platform": platform,
                "completed": completed,
                "total": total,
                "message": label,
            }
        )

    def get_items(self) -> list[QueueItemModel]:
        with self._lock:
            return [item.model_copy() for item in self._items.values()]

    def clear_completed(self) -> int:
        with self._lock:
            to_remove = [
                k for k, v in self._items.items() if v.status in ("done", "skipped", "error")
            ]
            for k in to_remove:
                del self._items[k]
        broadcaster.broadcast_threadsafe({"type": "queue_snapshot", "items": [i.model_dump() for i in self.get_items()]})
        return len(to_remove)

    def _update_item(self, item_id: str, **changes: Any) -> QueueItemModel | None:
        with self._lock:
            item = self._items.get(item_id)
            if not item:
                return None
            updated = item.model_copy(update=changes)
            self._items[item_id] = updated
        broadcaster.broadcast_threadsafe({"type": "item_update", "item": updated.model_dump()})
        return updated

    def _add_item(self, item: QueueItemModel) -> None:
        with self._lock:
            self._items[item.id] = item
        broadcaster.broadcast_threadsafe({"type": "item_update", "item": item.model_dump()})

    def inspect_url(
        self,
        platform: PlatformType,
        url: str,
        proxy: str,
        vk_token: str,
        limit: int | None = None,
        yandex_token: str = "",
    ) -> dict[str, Any]:
        if platform in ("youtube", "youtube_music"):
            return inspect_youtube(url, proxy=proxy)
        if platform == "soundcloud":
            return inspect_soundcloud(url, proxy=proxy)
        if platform == "spotify":
            return inspect_spotify(url, proxy=proxy)
        if platform == "apple_music":
            return inspect_apple_music(url, proxy=proxy)
        if platform == "vk":
            return inspect_vk(url, vk_token=vk_token, proxy=proxy)
        if platform == "yandex_music":
            return inspect_yandex_music(url, proxy=proxy, yandex_token=yandex_token)
        if platform == "telegram":
            return inspect_telegram(url, proxy=proxy, limit=limit)
        raise ValueError(f"Неподдерживаемая платформа: {platform}")

    def _inspect_url(
        self,
        platform: PlatformType,
        url: str,
        proxy: str,
        vk_token: str,
        limit: int | None = None,
        yandex_token: str = "",
    ) -> dict[str, Any]:
        return self.inspect_url(
            platform,
            url,
            proxy=proxy,
            vk_token=vk_token,
            limit=limit,
            yandex_token=yandex_token,
        )

    def download_track_sync(
        self,
        platform: PlatformType,
        track_meta: dict[str, Any],
        *,
        music_dir: str | None = None,
        proxy: str | None = None,
        covers_dir: str | None = None,
        progress_cb: Callable[[str, float], None] | None = None,
        db_path: Path | None = None,
        fast_bulk: bool = False,
    ) -> dict[str, Any]:
        settings = load_settings()
        target_music_dir = music_dir if music_dir is not None else settings["music_dir"]
        target_proxy = proxy if proxy is not None else settings["proxy"]
        target_covers_dir = covers_dir if covers_dir is not None else str(COVERS_DIR)
        cb = progress_cb if progress_cb is not None else (lambda _s, _p: None)
        url = track_meta.get("url") or ""

        if platform in ("youtube", "youtube_music"):
            result = download_youtube_track(
                url=url,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
                override_title=track_meta.get("title"),
                override_artist=track_meta.get("artist"),
                override_album=track_meta.get("album"),
                override_cover_url=track_meta.get("thumbnail"),
                crop_cover_square=True,
                expected_duration=float(track_meta.get("duration") or 0.0),
            )
        elif platform == "soundcloud":
            result = download_soundcloud_track(
                url=url,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
                override_title=track_meta.get("title"),
                override_artist=track_meta.get("artist"),
                override_album=track_meta.get("album"),
                override_cover_url=track_meta.get("thumbnail"),
            )
        elif platform == "spotify":
            result = download_spotify_track(
                url=url,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
                override_title=track_meta.get("title"),
                override_artist=track_meta.get("artist"),
                override_album=track_meta.get("album"),
                override_cover_url=track_meta.get("thumbnail"),
            )
        elif platform == "apple_music":
            result = download_apple_music_track(
                track_meta=track_meta,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
            )
        elif platform == "vk":
            result = download_vk_track(
                track_meta=track_meta,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
            )
        elif platform == "yandex_music":
            result = download_yandex_music_track(
                track_meta=track_meta,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                yandex_token=settings.get("yandex_token", ""),
                progress_cb=cb,
            )
        elif platform == "telegram":
            result = download_telegram_track(
                track_meta=track_meta,
                music_dir=target_music_dir,
                covers_dir=target_covers_dir,
                proxy=target_proxy,
                progress_cb=cb,
            )
        else:
            raise ValueError(f"Неподдерживаемая платформа: {platform}")

        measured_lufs = None if fast_bulk else measure_integrated_lufs(result["file_path"])
        waveform_json = None if fast_bulk else extract_waveform_json(result["file_path"])
        return upsert_track(
            title=result["title"],
            artist=result["artist"],
            album=result["album"],
            duration=result["duration"],
            file_path=result["file_path"],
            cover_path=result["cover_path"],
            public_cover_url=result.get("public_cover_url"),
            source_url=result["source_url"],
            lufs=measured_lufs,
            waveform_json=waveform_json,
            db_path=db_path,
        )

    def _run_download(
        self,
        item_id: str,
        platform: PlatformType,
        track_meta: dict[str, Any],
        playlist_id: int | None,
        position: int | None,
        fast_bulk: bool = False,
    ) -> None:
        settings = load_settings()
        music_dir = settings["music_dir"]
        proxy = settings["proxy"]
        covers_dir = str(COVERS_DIR)

        last_stage = ""
        last_pct = -100.0
        last_ts = 0.0

        def progress_cb(stage: str, pct: float) -> None:
            nonlocal last_stage, last_pct, last_ts
            now = time.monotonic()
            if stage == last_stage and abs(pct - last_pct) < 15.0 and (now - last_ts) < 0.5:
                return
            last_stage = stage
            last_pct = pct
            last_ts = now
            status = "converting" if "конверт" in stage.lower() or "облож" in stage.lower() else "downloading"
            self._update_item(item_id, status=status, stage=stage, progress=round(pct, 1))

        try:
            self._update_item(item_id, status="downloading", stage="Извлечение аудио...", progress=5.0)
            saved = self.download_track_sync(
                platform,
                track_meta,
                music_dir=music_dir,
                proxy=proxy,
                covers_dir=covers_dir,
                progress_cb=progress_cb,
                fast_bulk=fast_bulk,
            )
            track_id = int(saved["id"])

            if playlist_id is not None and position is not None:
                bind_track_to_playlist(playlist_id, track_id, position)

            self._update_item(
                item_id,
                title=saved["title"],
                artist=saved["artist"],
                status="done",
                stage="Готово",
                progress=100.0,
                track_id=track_id,
            )
            self._emit_playlist_progress(playlist_id, platform)
            broadcaster.broadcast_threadsafe(
                {"type": "track_imported", "track_id": track_id, "playlist_id": playlist_id}
            )
        except Exception as exc:
            clean_err = format_user_error(exc)
            updated = self._update_item(
                item_id,
                status="error",
                stage="Ошибка загрузки",
                error=clean_err,
            )
            self._emit_playlist_progress(playlist_id, platform)
            broadcaster.broadcast_threadsafe(
                {
                    "type": "item_error",
                    "item_id": item_id,
                    "title": updated.title if updated else track_meta.get("title") or "Трек",
                    "message": clean_err,
                    "playlist_id": playlist_id,
                }
            )

    def submit_import(self, raw_url: str, limit: int | None = None) -> ImportResponse:
        detected = detect_url(raw_url)
        settings = load_settings()
        proxy = settings["proxy"]
        vk_token = settings["vk_token"]
        yandex_token = settings.get("yandex_token", "")

        try:
            meta = self._inspect_url(
                detected.platform,
                detected.normalized_url,
                proxy=proxy,
                vk_token=vk_token,
                limit=limit,
                yandex_token=yandex_token,
            )
        except ValueError:
            raise
        except Exception as exc:
            raise RuntimeError(format_user_error(exc)) from exc

        if meta.get("kind") == "playlist":
            playlist_name = (meta.get("title") or "Новый плейлист").strip()
            playlist_cover = meta.get("local_cover_path") or download_and_process_cover(
                meta.get("thumbnail"),
                cache_key=f"playlist:{detected.normalized_url}",
                covers_dir=str(COVERS_DIR),
                crop_square=detected.platform in ("youtube", "youtube_music"),
                proxy=proxy,
            )
            playlist = create_playlist(
                playlist_name,
                cover_path=playlist_cover,
                source_url=detected.normalized_url,
                last_synced_at=datetime.now(timezone.utc).isoformat(),
            )
            playlist_id = int(playlist["id"])
            broadcaster.broadcast_threadsafe(
                {"type": "playlist_created", "playlist_id": playlist_id, "name": playlist_name}
            )

            tracks = meta.get("tracks") or []
            with self._lock:
                self._playlist_progress[playlist_id] = {
                    "name": playlist_name,
                    "total": len(tracks),
                }
            self._emit_playlist_progress(playlist_id, detected.platform)
            queued_items: list[QueueItemModel] = []
            skipped = 0

            for position, track_meta in enumerate(tracks):
                item_id = uuid.uuid4().hex[:12]
                try:
                    t_url = track_meta.get("url") or detected.normalized_url
                    t_title = track_meta.get("title") or "Untitled"
                    t_artist = track_meta.get("artist") or "Unknown Artist"

                    existing = find_existing_track(
                        source_url=t_url,
                        title=t_title,
                        artist=t_artist,
                    )
                    if existing:
                        bind_track_to_playlist(playlist_id, int(existing["id"]), position)
                        item = QueueItemModel(
                            id=item_id,
                            url=t_url,
                            platform=detected.platform,
                            title=existing["title"],
                            artist=existing["artist"],
                            playlist_id=playlist_id,
                            playlist_name=playlist_name,
                            position=position,
                            status="skipped",
                            stage="Уже в медиатеке (привязан)",
                            progress=100.0,
                            track_id=int(existing["id"]),
                        )
                        skipped += 1
                        self._add_item(item)
                        queued_items.append(item)
                        continue

                    item = QueueItemModel(
                        id=item_id,
                        url=t_url,
                        platform=detected.platform,
                        title=t_title,
                        artist=t_artist,
                        playlist_id=playlist_id,
                        playlist_name=playlist_name,
                        position=position,
                        status="queued",
                        stage="В очереди...",
                        progress=0.0,
                    )
                    self._add_item(item)
                    queued_items.append(item)
                    self._executor.submit(
                        self._run_download,
                        item_id,
                        detected.platform,
                        track_meta,
                        playlist_id,
                        position,
                        len(tracks) > 10,
                    )
                except Exception as exc:
                    clean_err = format_user_error(exc)
                    err_item = QueueItemModel(
                        id=item_id,
                        url=detected.normalized_url,
                        platform=detected.platform,
                        title=str((track_meta or {}).get("title") or "Трек"),
                        artist=str((track_meta or {}).get("artist") or ""),
                        playlist_id=playlist_id,
                        playlist_name=playlist_name,
                        position=position,
                        status="error",
                        stage="Ошибка загрузки",
                        error=clean_err,
                    )
                    self._add_item(err_item)
                    queued_items.append(err_item)
                    broadcaster.broadcast_threadsafe(
                        {
                            "type": "item_error",
                            "item_id": item_id,
                            "title": err_item.title,
                            "message": clean_err,
                            "playlist_id": playlist_id,
                        }
                    )

            self._emit_playlist_progress(playlist_id, detected.platform)
            return ImportResponse(
                kind="playlist",
                platform=detected.platform,
                playlist_id=playlist_id,
                playlist_name=playlist_name,
                total_tracks=len(tracks),
                skipped_tracks=skipped,
                queued_items=queued_items,
            )

        # Single track
        item_id = uuid.uuid4().hex[:12]
        t_url = meta.get("url") or detected.normalized_url
        t_title = meta.get("title") or "Untitled"
        t_artist = meta.get("artist") or "Unknown Artist"

        existing = find_existing_track(source_url=t_url, title=t_title, artist=t_artist)
        if existing:
            item = QueueItemModel(
                id=item_id,
                url=t_url,
                platform=detected.platform,
                title=existing["title"],
                artist=existing["artist"],
                status="skipped",
                stage="Уже в медиатеке",
                progress=100.0,
                track_id=int(existing["id"]),
            )
            self._add_item(item)
            return ImportResponse(
                kind="track",
                platform=detected.platform,
                total_tracks=1,
                skipped_tracks=1,
                queued_items=[item],
            )

        item = QueueItemModel(
            id=item_id,
            url=t_url,
            platform=detected.platform,
            title=t_title,
            artist=t_artist,
            status="queued",
            stage="В очереди...",
            progress=0.0,
        )
        self._add_item(item)
        self._executor.submit(
            self._run_download,
            item_id,
            detected.platform,
            meta,
            None,
            None,
        )
        return ImportResponse(
            kind="track",
            platform=detected.platform,
            total_tracks=1,
            skipped_tracks=0,
            queued_items=[item],
        )

    def submit_discover_playlist(
        self,
        name: str,
        tracks: list[dict[str, Any]],
        cover_url: str | None = None,
        source_url: str | None = None,
    ) -> dict[str, Any]:
        clean_name = (name or "Плейлист из обзора").strip() or "Плейлист из обзора"
        limited = [t for t in (tracks or []) if isinstance(t, dict)][:50]
        if not limited:
            raise ValueError("В плейлисте нет треков для сохранения")

        settings = load_settings()
        proxy = settings["proxy"]
        playlist_cover = None
        if cover_url and isinstance(cover_url, str) and cover_url.startswith("http"):
            playlist_cover = download_and_process_cover(
                cover_url,
                cache_key=f"discover_pl:{clean_name}:{cover_url}",
                covers_dir=str(COVERS_DIR),
                crop_square=False,
                proxy=proxy,
            )

        playlist = create_playlist(
            clean_name,
            cover_path=playlist_cover,
            source_url=source_url,
            last_synced_at=datetime.now(timezone.utc).isoformat() if source_url else None,
        )
        playlist_id = int(playlist["id"])
        broadcaster.broadcast_threadsafe(
            {"type": "playlist_created", "playlist_id": playlist_id, "name": clean_name}
        )

        with self._lock:
            self._playlist_progress[playlist_id] = {
                "name": clean_name,
                "total": len(limited),
            }

        queued_count = 0
        existing_count = 0

        for position, tr in enumerate(limited):
            item_id = uuid.uuid4().hex[:12]
            t_title = str(tr.get("title") or "Untitled").strip() or "Untitled"
            t_artist = str(tr.get("artist") or "Unknown Artist").strip() or "Unknown Artist"
            t_album = str(tr.get("album") or clean_name).strip()
            t_url = str(tr.get("download_url") or "").strip()
            ym_id = str(tr.get("ym_id") or "").strip()
            t_cover = tr.get("cover_url")
            t_dur = float(tr.get("duration") or 0.0)

            existing = find_existing_track(
                source_url=t_url or None,
                title=t_title,
                artist=t_artist,
            )
            if existing:
                bind_track_to_playlist(playlist_id, int(existing["id"]), position)
                item = QueueItemModel(
                    id=item_id,
                    url=t_url or clean_name,
                    platform="yandex_music" if ym_id else "youtube",
                    title=existing["title"],
                    artist=existing["artist"],
                    playlist_id=playlist_id,
                    playlist_name=clean_name,
                    position=position,
                    status="skipped",
                    stage="Уже в медиатеке (привязан)",
                    progress=100.0,
                    track_id=int(existing["id"]),
                )
                existing_count += 1
                self._add_item(item)
                continue

            if ym_id or ("music.yandex." in t_url.lower() and "/search" not in t_url.lower()):
                platform: PlatformType = "yandex_music"
                track_meta: dict[str, Any] = {
                    "track_id": ym_id,
                    "url": t_url or (f"https://music.yandex.ru/track/{ym_id}" if ym_id else ""),
                    "title": t_title,
                    "artist": t_artist,
                    "album": t_album,
                    "duration": t_dur,
                    "thumbnail": t_cover,
                }
            else:
                detected_platform: PlatformType = "youtube"
                dl_target = t_url
                if t_url and t_url.startswith("http") and "/search" not in t_url.lower():
                    try:
                        det = detect_url(t_url)
                        detected_platform = det.platform
                        dl_target = det.normalized_url
                    except Exception:
                        detected_platform = "youtube"
                        dl_target = f"ytsearch1:{t_artist} - {t_title} audio"
                else:
                    dl_target = f"ytsearch1:{t_artist} - {t_title} audio"
                platform = detected_platform
                track_meta = {
                    "url": dl_target,
                    "title": t_title,
                    "artist": t_artist,
                    "album": t_album,
                    "duration": t_dur,
                    "thumbnail": t_cover,
                }

            item = QueueItemModel(
                id=item_id,
                url=track_meta.get("url") or t_title,
                platform=platform,
                title=t_title,
                artist=t_artist,
                playlist_id=playlist_id,
                playlist_name=clean_name,
                position=position,
                status="queued",
                stage="В очереди...",
                progress=0.0,
            )
            queued_count += 1
            self._add_item(item)
            self._executor.submit(
                self._run_download,
                item_id,
                platform,
                track_meta,
                playlist_id,
                position,
                len(limited) > 10,
            )

        self._emit_playlist_progress(playlist_id, "yandex_music")
        return {
            "playlist_id": playlist_id,
            "playlist_name": clean_name,
            "queued_count": queued_count,
            "existing_count": existing_count,
            "total": len(limited),
        }

    def submit_discover_track(self, tr: dict[str, Any]) -> dict[str, Any]:
        t_title = str(tr.get("title") or "Untitled").strip() or "Untitled"
        t_artist = str(tr.get("artist") or "Unknown Artist").strip() or "Unknown Artist"
        t_album = str(tr.get("album") or "Single").strip() or "Single"
        t_url = str(tr.get("download_url") or "").strip()
        ym_id = str(tr.get("ym_id") or "").strip()
        t_cover = tr.get("cover_url")
        t_dur = float(tr.get("duration") or 0.0)

        existing = find_existing_track(
            source_url=t_url or None,
            title=t_title,
            artist=t_artist,
        )
        if existing:
            return {
                "status": "exists",
                "track_id": int(existing["id"]),
                "title": existing["title"],
            }

        if ym_id or ("music.yandex." in t_url.lower() and "/search" not in t_url.lower()):
            platform: PlatformType = "yandex_music"
            track_meta: dict[str, Any] = {
                "track_id": ym_id,
                "url": t_url or (f"https://music.yandex.ru/track/{ym_id}" if ym_id else ""),
                "title": t_title,
                "artist": t_artist,
                "album": t_album,
                "duration": t_dur,
                "thumbnail": t_cover,
            }
        else:
            detected_platform: PlatformType = "youtube"
            dl_target = t_url
            if t_url and t_url.startswith("http") and "/search" not in t_url.lower():
                try:
                    det = detect_url(t_url)
                    detected_platform = det.platform
                    dl_target = det.normalized_url
                except Exception:
                    detected_platform = "youtube"
                    dl_target = f"ytsearch1:{t_artist} - {t_title} audio"
            else:
                dl_target = f"ytsearch1:{t_artist} - {t_title} audio"
            platform = detected_platform
            track_meta = {
                "url": dl_target,
                "title": t_title,
                "artist": t_artist,
                "album": t_album,
                "duration": t_dur,
                "thumbnail": t_cover,
            }

        item_id = uuid.uuid4().hex[:12]
        item = QueueItemModel(
            id=item_id,
            url=track_meta.get("url") or t_title,
            platform=platform,
            title=t_title,
            artist=t_artist,
            playlist_id=None,
            playlist_name=None,
            position=None,
            status="queued",
            stage="В очереди...",
            progress=0.0,
        )
        self._add_item(item)
        self._executor.submit(
            self._run_download,
            item_id,
            platform,
            track_meta,
            None,
            None,
        )
        return {"status": "queued", "item_id": item_id}

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)


queue_manager = DownloadQueueManager(max_workers=3)
