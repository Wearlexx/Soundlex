from __future__ import annotations

import html
import json
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any, Callable

import httpx

from services.ffmpeg_utils import convert_to_mp3_320, embed_id3_tags, get_audio_duration
from services.image_utils import download_and_process_cover
from services.text_utils import sanitize_filename
from services.youtube_service import download_youtube_track

ProgressCb = Callable[[str, float], None]

_PLAYLIST_RE = re.compile(
    r"(?:(?:playlist|album)/|audio_playlist)(-?\d+)_(\d+)(?:(?:_|/|%2F)([a-zA-Z0-9]+))?",
    re.IGNORECASE,
)
_AUDIO_RE = re.compile(r"audio(-?\d+)_(\d+)")
_VK_PUBLIC_PRIVATE_MSG = (
    "Плейлист VK закрытый или недоступен. Откройте к нему доступ или укажите VK Токен в Настройках."
)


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


def _extract_public_stream(item: list[Any]) -> tuple[str, bool]:
    # item[12] is a JSON string with audio_streams in VK al_audio.php response
    if len(item) > 12 and isinstance(item[12], str) and item[12].strip().startswith("{"):
        try:
            payload = json.loads(item[12])
            streams = payload.get("audio_streams") or []
            for preferred in ("mp3", "aac", "hls_ts", "hls_range"):
                for s in streams:
                    if not isinstance(s, dict):
                        continue
                    if str(s.get("type") or "").lower() != preferred:
                        continue
                    u = str(s.get("url") or s.get("fallback_url") or "").strip()
                    if u.startswith(("http://", "https://")):
                        return u, (preferred == "mp3")
        except Exception:
            pass
    if len(item) > 2 and isinstance(item[2], str):
        raw = item[2].strip()
        if raw.startswith(("http://", "https://")):
            return raw, (".mp3" in raw.lower() and ".m3u8" not in raw.lower())
    return "", False


def _extract_public_cover(item: list[Any], fallback: str | None = None) -> str | None:
    if len(item) > 14 and isinstance(item[14], str) and item[14].strip():
        for part in item[14].split(","):
            u = part.strip()
            if u.startswith("https://"):
                return u
            if u.startswith("http://"):
                return "https://" + u[len("http://"):]
    return fallback


def _inspect_vk_public_playlist(
    owner_id: int,
    playlist_id: int,
    access_key: str = "",
    proxy: str | None = None,
) -> dict[str, Any]:
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "ru-RU,ru;q=0.9",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": f"https://vk.com/music/playlist/{owner_id}_{playlist_id}",
    }
    client_kwargs: dict[str, Any] = {
        "headers": headers,
        "follow_redirects": True,
        "timeout": httpx.Timeout(20.0, connect=10.0),
    }
    if proxy and proxy.strip():
        client_kwargs["proxy"] = proxy.strip()

    tracks: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    pl_title = f"VK Плейлист {playlist_id}"
    pl_cover: str | None = None
    offset = 0

    with httpx.Client(**client_kwargs) as client:
        for _ in range(20):
            resp = client.post(
                "https://vk.com/al_audio.php?act=load_section",
                data={
                    "access_hash": access_key or "",
                    "al": "1",
                    "claim": "0",
                    "is_loading_all": "1",
                    "offset": str(offset),
                    "owner_id": str(owner_id),
                    "playlist_id": str(playlist_id),
                    "type": "playlist",
                },
            )
            if resp.status_code != 200:
                if not tracks:
                    raise ValueError(_VK_PUBLIC_PRIVATE_MSG)
                break
            try:
                text = resp.content.decode("utf-8")
            except UnicodeDecodeError:
                text = resp.content.decode("cp1251", errors="replace")
            try:
                data = json.loads(text)
            except Exception:
                if not tracks:
                    raise ValueError(_VK_PUBLIC_PRIVATE_MSG)
                break

            payload = data.get("payload")
            if (
                not isinstance(payload, list)
                or len(payload) < 2
                or not isinstance(payload[1], list)
                or not payload[1]
                or not isinstance(payload[1][0], dict)
            ):
                if not tracks:
                    raise ValueError(_VK_PUBLIC_PRIVATE_MSG)
                break

            pl = payload[1][0]
            if offset == 0:
                raw_title = str(pl.get("title") or "").strip()
                if raw_title:
                    pl_title = html.unescape(raw_title)
                raw_cover = pl.get("coverUrl")
                if isinstance(raw_cover, str) and raw_cover.strip():
                    pl_cover = raw_cover.strip()

            raw_list = pl.get("list") or []
            if not raw_list:
                break

            for item in raw_list:
                if not isinstance(item, list) or len(item) < 6:
                    continue
                t_id = item[0]
                t_owner_id = item[1]
                key = f"{t_owner_id}_{t_id}"
                if key in seen_ids:
                    continue
                seen_ids.add(key)

                title = html.unescape(str(item[3] or "Untitled")).strip()
                artist = html.unescape(str(item[4] or "Unknown Artist")).strip()
                duration = float(item[5] or 0)
                audio_url, is_direct_mp3 = _extract_public_stream(item)
                cover_url = _extract_public_cover(item, fallback=pl_cover)
                tracks.append(
                    {
                        "title": title,
                        "artist": artist,
                        "album": pl_title,
                        "duration": duration,
                        "audio_url": audio_url,
                        "is_direct_mp3": is_direct_mp3,
                        "thumbnail": cover_url,
                        "url": f"https://vk.com/audio{t_owner_id}_{t_id}",
                    }
                )

            has_more = bool(pl.get("hasMore"))
            next_offset = int(pl.get("nextOffset") or 0)
            if not has_more or next_offset <= offset:
                break
            offset = next_offset

    if not tracks:
        raise ValueError("Плейлист VK пуст или закрыт. Проверьте доступ или укажите VK Токен в Настройках.")

    return {
        "kind": "playlist",
        "title": pl_title,
        "thumbnail": pl_cover or tracks[0].get("thumbnail"),
        "tracks": tracks,
    }


def inspect_vk(url: str, vk_token: str, proxy: str | None = None) -> dict[str, Any]:
    # Playlist / Album: try token-free public endpoint when no token (or as fallback if token fails)
    pl_match = _PLAYLIST_RE.search(url)
    if pl_match:
        owner_id = int(pl_match.group(1))
        playlist_id = int(pl_match.group(2))
        access_key = pl_match.group(3) or ""
        if vk_token and vk_token.strip():
            try:
                service = _make_vk_service(vk_token)
                songs = service.get_songs_by_playlist_id(owner_id, playlist_id, access_key=access_key) or []
                tracks = [_song_to_meta(s, album_name="VK Плейлист") for s in songs if getattr(s, "url", None)]
                if tracks:
                    return {
                        "kind": "playlist",
                        "title": f"VK Плейлист {playlist_id}",
                        "thumbnail": tracks[0]["thumbnail"],
                        "tracks": tracks,
                    }
            except Exception:
                pass
        return _inspect_vk_public_playlist(owner_id, playlist_id, access_key=access_key, proxy=proxy)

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
    title = (track_meta.get("title") or "Untitled").strip()
    artist = (track_meta.get("artist") or "Unknown Artist").strip()
    album = (track_meta.get("album") or "VK Музыка").strip()
    audio_url = (track_meta.get("audio_url") or "").strip()
    source_url = track_meta.get("url") or audio_url
    cover_url = track_meta.get("thumbnail")

    if not audio_url:
        # Geo-restricted or streamless track inside a public VK playlist -> fallback to YouTube search
        query = f"{artist} - {title}".strip(" -") if artist.lower() != "unknown artist" else title
        return download_youtube_track(
            url=f"ytsearch1:{query}",
            music_dir=music_dir,
            covers_dir=covers_dir,
            proxy=proxy,
            progress_cb=progress_cb,
            override_title=title,
            override_artist=artist,
            override_album=album,
            override_cover_url=cover_url,
            source_url_override=source_url,
        )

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
            raw_path = tmp_dir / "source.bin"
            client_kwargs: dict[str, Any] = {"timeout": 60.0, "follow_redirects": True}
            if proxy and proxy.strip():
                client_kwargs["proxy"] = proxy.strip()

            with httpx.Client(**client_kwargs) as client:
                with client.stream("GET", audio_url) as resp:
                    resp.raise_for_status()
                    total = int(resp.headers.get("content-length") or 0)
                    received = 0
                    with open(raw_path, "wb") as f:
                        for chunk in resp.iter_bytes(chunk_size=256 * 1024):
                            f.write(chunk)
                            received += len(chunk)
                            if progress_cb and total > 0:
                                progress_cb("Извлечение аудио...", 20.0 + (received / total) * 55.0)

            with open(raw_path, "rb") as fh:
                magic = fh.read(3)
            looks_like_mp3 = bool(track_meta.get("is_direct_mp3")) or (
                magic == b"ID3" or (len(magic) >= 2 and magic[0] == 0xFF and (magic[1] & 0xE0) == 0xE0)
            )
            if looks_like_mp3:
                shutil.move(str(raw_path), str(final_mp3))
            else:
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
        duration = float(track_meta.get("duration") or 0.0) or float(get_audio_duration(str(final_mp3)) or 0.0)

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
