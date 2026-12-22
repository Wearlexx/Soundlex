from __future__ import annotations

import re
import shutil
import tempfile
from pathlib import Path
from typing import Any, Callable

import httpx

from services.ffmpeg_utils import convert_to_mp3_320, embed_id3_tags, get_audio_duration
from services.image_utils import download_and_process_cover
from services.text_utils import sanitize_filename

ProgressCb = Callable[[str, float], None]

_PLAYLIST_RE = re.compile(r"(?:playlist|album)/(-?\d+)_(\d+)(?:_([a-zA-Z0-9]+))?")
_AUDIO_RE = re.compile(r"audio(-?\d+)_(\d+)")


def _make_vk_service(vk_token: str) -> Any:
    if not vk_token or not vk_token.strip():
        raise ValueError("Не указан VK Токен. Добавьте его во вкладке «Настройки».")
    try:
        from vkpymusic import Service
    except ImportError as exc:
        raise RuntimeError("Пакет vkpymusic не установлен") from exc
    return Service(user_agent="VKAndroidApp/5.52-4543 (Android 5.1.1; SDK 22; x86_64; unknown Android SDK built for x86_64; en; 320x240)", token=vk_token.strip())


def _song_to_meta(song: Any, album_name: str = "VK Музыка") -> dict[str, Any]:
    title = getattr(song, "title", None) or "Untitled"
    artist = getattr(song, "artist", None) or "Unknown Artist"
    duration = float(getattr(song, "duration", 0) or 0)
    owner_id = getattr(song, "owner_id", None)
    track_id = getattr(song, "track_id", None) or getattr(song, "id", None)
    audio_url = getattr(song, "url", None) or ""
    cover_url = None
    album = getattr(song, "album", None)
    if album and isinstance(album, dict):
        thumb = album.get("thumb") or {}
        if isinstance(thumb, dict):
            cover_url = thumb.get("photo_600") or thumb.get("photo_300") or thumb.get("photo_270")
    source_url = f"https://vk.com/audio{owner_id}_{track_id}" if owner_id is not None and track_id is not None else audio_url
    return {
        "title": str(title).strip(),
        "artist": str(artist).strip(),
        "album": album_name,
        "duration": duration,
        "audio_url": str(audio_url),
        "thumbnail": cover_url,
        "url": source_url,
    }


def inspect_vk(url: str, vk_token: str, proxy: str | None = None) -> dict[str, Any]:
    service = _make_vk_service(vk_token)

    # User's "Моя музыка"
    if url.lower() == "vk://my-music" or "/audios" in url.lower():
        user_id_match = re.search(r"/audios(-?\d+)", url)
        if user_id_match:
            owner_id = int(user_id_match.group(1))
        else:
            owner_id = int(service.get_user_info().userid)
        songs = service.get_songs_by_userid(owner_id, count=100) or []
        tracks = [_song_to_meta(s, album_name="VK Моя музыка") for s in songs if getattr(s, "url", None)]
        return {
            "kind": "playlist",
            "title": "VK — Моя музыка",
            "thumbnail": tracks[0]["thumbnail"] if tracks else None,
            "tracks": tracks,
        }

    # Playlist / Album
    pl_match = _PLAYLIST_RE.search(url)
    if pl_match:
        owner_id = int(pl_match.group(1))
        playlist_id = int(pl_match.group(2))
        access_key = pl_match.group(3) or ""
        songs = service.get_songs_by_playlist_id(owner_id, playlist_id, access_key=access_key) or []
        tracks = [_song_to_meta(s, album_name="VK Плейлист") for s in songs if getattr(s, "url", None)]
        return {
            "kind": "playlist",
            "title": f"VK Плейлист {playlist_id}",
            "thumbnail": tracks[0]["thumbnail"] if tracks else None,
            "tracks": tracks,
        }

    # Single audio
    audio_match = _AUDIO_RE.search(url)
    if audio_match:
        owner_id = int(audio_match.group(1))
        track_id = int(audio_match.group(2))
        songs = service.get_songs_by_id([f"{owner_id}_{track_id}"]) or []
        if not songs:
            user_songs = service.get_songs_by_userid(owner_id, count=100) or []
            target = next((s for s in user_songs if str(getattr(s, "track_id", "")) == str(track_id)), None)
        else:
            target = songs[0]
        if not target:
            raise RuntimeError("Не удалось найти указанный аудиофайл VK (проверьте приватность и токен)")
        return {"kind": "track", **_song_to_meta(target)}

    raise ValueError("Не удалось распознать ссылку VK Музыки")


def download_vk_track(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
) -> dict[str, Any]:
    audio_url = (track_meta.get("audio_url") or "").strip()
    if not audio_url:
        raise RuntimeError("VK не вернул ссылку на аудиопоток (проверьте VK Токен)")

    title = (track_meta.get("title") or "Untitled").strip()
    artist = (track_meta.get("artist") or "Unknown Artist").strip()
    album = (track_meta.get("album") or "VK Музыка").strip()
    source_url = track_meta.get("url") or audio_url
    cover_url = track_meta.get("thumbnail")

    out_dir = Path(music_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="sw-vk-"))
    final_mp3 = out_dir / f"{sanitize_filename(f'{artist} - {title}')}.mp3"

    try:
        if progress_cb:
            progress_cb("Извлечение аудио...", 20.0)

        if ".m3u8" in audio_url.lower():
            if progress_cb:
                progress_cb("Конвертация в MP3...", 55.0)
            convert_to_mp3_320(audio_url, str(final_mp3))
        else:
            raw_path = tmp_dir / "source.mp3"
            client_kwargs: dict[str, Any] = {"timeout": 60.0, "follow_redirects": True}
            if proxy and proxy.strip():
                client_kwargs["proxy"] = proxy.strip()

            with httpx.Client(**client_kwargs) as client:
                with client.stream("GET", audio_url) as resp:
                    resp.raise_for_status()
                    total = int(resp.headers.get("content-length") or 0)
                    received = 0
                    with open(raw_path, "wb") as f:
                        for chunk in resp.iter_bytes(chunk_size=65536):
                            f.write(chunk)
                            received += len(chunk)
                            if progress_cb and total > 0:
                                progress_cb("Извлечение аудио...", 20.0 + (received / total) * 55.0)

            if progress_cb:
                progress_cb("Конвертация в MP3...", 82.0)
            convert_to_mp3_320(str(raw_path), str(final_mp3))

        cover_path = download_and_process_cover(
            cover_url,
            cache_key=source_url,
            covers_dir=covers_dir,
            crop_square=False,
            proxy=proxy,
        )

        embed_id3_tags(str(final_mp3), title=title, artist=artist, album=album, cover_path=cover_path)
        duration = get_audio_duration(str(final_mp3)) or float(track_meta.get("duration") or 0)

        if progress_cb:
            progress_cb("Готово", 100.0)

        return {
            "title": title,
            "artist": artist,
            "album": album,
            "duration": duration,
            "file_path": str(final_mp3),
            "cover_path": cover_path,
            "public_cover_url": cover_url if isinstance(cover_url, str) and cover_url.startswith(("http://", "https://")) else None,
            "source_url": source_url,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
