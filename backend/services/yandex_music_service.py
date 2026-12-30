from __future__ import annotations

import hashlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import httpx

from services.ffmpeg_utils import embed_id3_tags, get_audio_duration
from services.image_utils import download_and_process_cover
from services.text_utils import sanitize_filename
from services.youtube_service import download_youtube_track

ProgressCb = Callable[[str, float], None]

_API_BASE = "https://api.music.yandex.net"
_SIGN_SALT = "XGRlBW9FXlekgbPrRHuSiA"
_HEADERS = {
    "User-Agent": "Yandex-Music-API",
    "Accept-Language": "ru",
    "X-Yandex-Music-Client": "YandexMusicAndroid/24023621",
}

_PRIVATE_PLAYLIST_MSG = (
    "Плейлист закрытый или недоступен. Откройте к нему доступ в Яндекс Музыке или укажите Yandex Токен в Настройках"
)
_LIKES_NEED_TOKEN_MSG = (
    "Для загрузки «Мне нравится» (yandex://likes) укажите Yandex Токен в Настройках"
)


def normalize_yandex_token(raw: str | None) -> str:
    tok = (raw or "").strip().strip('"').strip("'")
    if not tok:
        return ""
    m = re.search(r"access_token=([^&#\s]+)", tok, re.IGNORECASE)
    if m:
        tok = m.group(1).strip()
    tok = re.sub(r"^(?:oauth|bearer)\s+", "", tok, flags=re.IGNORECASE).strip()
    tok = tok.strip('"').strip("'")
    return tok


def _make_client(
    proxy: str | None = None,
    yandex_token: str | None = None,
    timeout: float = 20.0,
) -> httpx.Client:
    headers = dict(_HEADERS)
    tok = normalize_yandex_token(yandex_token)
    if tok:
        headers["Authorization"] = f"OAuth {tok}"
    return httpx.Client(
        headers=headers,
        follow_redirects=True,
        timeout=httpx.Timeout(timeout, connect=10.0),
        proxy=(proxy or "").strip() or None,
    )


def _get_with_public_fallback(
    client: httpx.Client,
    url: str,
    *,
    proxy: str | None = None,
    has_token: bool = False,
    params: dict[str, Any] | None = None,
) -> httpx.Response:
    resp = client.get(url, params=params)
    if resp.status_code in (401, 403) and has_token:
        with _make_client(proxy=proxy, yandex_token=None) as anon:
            anon_resp = anon.get(url, params=params)
            if anon_resp.status_code == 200:
                return anon_resp
    return resp


def _format_cover_uri(raw: str | None, size: str = "1000x1000") -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    uri = raw.strip()
    if not uri:
        return None
    uri = uri.replace("%%", size)
    if uri.startswith("//"):
        return f"https:{uri}"
    if not uri.startswith(("http://", "https://")):
        return f"https://{uri.lstrip('/')}"
    if uri.startswith("http://"):
        return "https://" + uri[len("http://"):]
    return uri


def _extract_playlist_cover(pl: dict[str, Any]) -> str | None:
    og = pl.get("ogImage")
    if isinstance(og, str) and og.strip():
        return _format_cover_uri(og)
    cover = pl.get("cover")
    if isinstance(cover, dict):
        uri = cover.get("uri")
        if isinstance(uri, str) and uri.strip():
            return _format_cover_uri(uri)
        items_uri = cover.get("itemsUri")
        if isinstance(items_uri, list) and items_uri and isinstance(items_uri[0], str):
            return _format_cover_uri(items_uri[0])
    return None


def _normalize_track(
    track_obj: dict[str, Any],
    default_album: str = "Яндекс Музыка",
    default_cover: str | None = None,
) -> dict[str, Any] | None:
    if not isinstance(track_obj, dict):
        return None
    inner = track_obj.get("track") if isinstance(track_obj.get("track"), dict) else track_obj
    if not isinstance(inner, dict):
        return None

    raw_id = inner.get("id") or track_obj.get("id")
    track_id = str(raw_id).split(":", 1)[0].strip() if raw_id is not None else ""
    base_title = str(inner.get("title") or "").strip()
    if not base_title:
        return None
    version = str(inner.get("version") or "").strip()
    title = (
        f"{base_title} ({version})"
        if version and version.lower() not in base_title.lower()
        else base_title
    )

    artists_raw = inner.get("artists") or []
    artist_names = [
        str(a.get("name") or "").strip()
        for a in artists_raw
        if isinstance(a, dict) and str(a.get("name") or "").strip()
    ]
    artist = ", ".join(artist_names) if artist_names else "Unknown Artist"

    albums_raw = inner.get("albums") or []
    album_obj = albums_raw[0] if albums_raw and isinstance(albums_raw[0], dict) else {}
    album_id = album_obj.get("id")
    album_title = str(album_obj.get("title") or default_album or "Яндекс Музыка").strip()

    cover_uri = (
        inner.get("coverUri")
        or inner.get("ogImage")
        or album_obj.get("coverUri")
        or album_obj.get("ogImage")
    )
    thumbnail = _format_cover_uri(cover_uri) or default_cover

    dur_ms = inner.get("durationMs") or 0
    duration = float(dur_ms) / 1000.0 if dur_ms else 0.0

    if album_id and track_id:
        canonical_url = f"https://music.yandex.ru/album/{album_id}/track/{track_id}"
    elif track_id:
        canonical_url = f"https://music.yandex.ru/track/{track_id}"
    else:
        canonical_url = ""

    return {
        "track_id": track_id,
        "url": canonical_url,
        "title": title,
        "artist": artist,
        "album": album_title,
        "duration": duration,
        "thumbnail": thumbnail,
    }


def _hydrate_tracks_by_ids(
    client: httpx.Client,
    track_ids: list[str],
) -> dict[str, dict[str, Any]]:
    hydrated: dict[str, dict[str, Any]] = {}
    unique_ids = list(dict.fromkeys(tid for tid in track_ids if tid))
    for start in range(0, len(unique_ids), 100):
        batch = unique_ids[start : start + 100]
        resp = client.post(f"{_API_BASE}/tracks", data={"track-ids": ",".join(batch)})
        if resp.status_code != 200:
            continue
        items = resp.json().get("result") or []
        for item in items:
            if not isinstance(item, dict):
                continue
            tid = str(item.get("id") or "").split(":", 1)[0].strip()
            if tid:
                hydrated[tid] = item
    return hydrated


def _extract_playlist_tracks(
    client: httpx.Client,
    raw_items: list[Any],
    default_album: str,
    default_cover: str | None,
) -> list[dict[str, Any]]:
    missing_ids: list[str] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        inner = item.get("track") if isinstance(item.get("track"), dict) else item
        if not isinstance(inner, dict) or not inner.get("title"):
            tid = str(item.get("id") or "").split(":", 1)[0].strip()
            if tid:
                missing_ids.append(tid)

    hydrated = _hydrate_tracks_by_ids(client, missing_ids) if missing_ids else {}

    tracks: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        inner = item.get("track") if isinstance(item.get("track"), dict) else item
        if not isinstance(inner, dict) or not inner.get("title"):
            tid = str(item.get("id") or "").split(":", 1)[0].strip()
            if tid in hydrated:
                inner = hydrated[tid]
        norm = _normalize_track(inner, default_album=default_album, default_cover=default_cover)
        if norm:
            tracks.append(norm)
    return tracks


def _handle_api_status(resp: httpx.Response, context: str = "resource") -> None:
    if resp.status_code == 200:
        return
    if resp.status_code in (401, 403):
        if context == "playlist":
            raise ValueError(_PRIVATE_PLAYLIST_MSG)
        raise ValueError("Доступ к Яндекс Музыке ограничен. Проверьте Yandex Токен в Настройках")
    if resp.status_code == 404:
        if context == "playlist":
            raise ValueError(_PRIVATE_PLAYLIST_MSG)
        raise ValueError("Трек, альбом или исполнитель не найден в Яндекс Музыке")
    raise RuntimeError(f"Ошибка API Яндекс Музыки (HTTP {resp.status_code})")


def inspect_yandex_music(
    url: str,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any]:
    raw_lower = (url or "").strip().lower()
    clean_token = normalize_yandex_token(yandex_token)
    has_token = bool(clean_token)

    with _make_client(proxy=proxy, yandex_token=clean_token) as client:
        # 1. User's "Мне нравится" collection: yandex://likes
        if raw_lower in ("yandex://likes", "ym://likes", "yandex://my-music", "yandex:likes"):
            if not has_token:
                raise ValueError(_LIKES_NEED_TOKEN_MSG)
            status_resp = client.get(f"{_API_BASE}/account/status")
            _handle_api_status(status_resp, "account")
            uid = ((status_resp.json().get("result") or {}).get("account") or {}).get("uid")
            if not uid:
                raise ValueError(_LIKES_NEED_TOKEN_MSG)
            likes_resp = client.get(f"{_API_BASE}/users/{uid}/likes/tracks")
            _handle_api_status(likes_resp, "playlist")
            lib_tracks = ((likes_resp.json().get("result") or {}).get("library") or {}).get("tracks") or []
            tracks = _extract_playlist_tracks(client, lib_tracks, "Мне нравится (Яндекс Музыка)", None)
            if not tracks:
                raise ValueError("В разделе «Мне нравится» Яндекс Музыки пока нет треков")
            return {
                "kind": "playlist",
                "title": "Мне нравится (Яндекс Музыка)",
                "thumbnail": tracks[0].get("thumbnail"),
                "tracks": tracks,
            }

        parsed = urlparse(url)
        parts = [p for p in parsed.path.strip("/").split("/") if p]
        if parts and parts[0].lower() == "iframe":
            parts = parts[1:]

        # 2. Single track: /album/{aid}/track/{tid} or /track/{tid}
        if len(parts) >= 4 and parts[0].lower() == "album" and parts[2].lower() == "track":
            track_id = parts[3]
            resp = _get_with_public_fallback(client, f"{_API_BASE}/tracks/{track_id}", proxy=proxy, has_token=has_token)
            _handle_api_status(resp, "track")
            items = resp.json().get("result") or []
            if not items:
                raise ValueError("Трек не найден в Яндекс Музыке")
            norm = _normalize_track(items[0])
            if not norm:
                raise ValueError("Не удалось прочитать данные трека Яндекс Музыки")
            return {"kind": "track", **norm}

        if len(parts) >= 2 and parts[0].lower() == "track":
            track_id = parts[1]
            resp = _get_with_public_fallback(client, f"{_API_BASE}/tracks/{track_id}", proxy=proxy, has_token=has_token)
            _handle_api_status(resp, "track")
            items = resp.json().get("result") or []
            if not items:
                raise ValueError("Трек не найден в Яндекс Музыке")
            norm = _normalize_track(items[0])
            if not norm:
                raise ValueError("Не удалось прочитать данные трека Яндекс Музыки")
            return {"kind": "track", **norm}

        # 3. Album: /album/{aid}
        if len(parts) >= 2 and parts[0].lower() == "album":
            album_id = parts[1]
            resp = _get_with_public_fallback(client, f"{_API_BASE}/albums/{album_id}/with-tracks", proxy=proxy, has_token=has_token)
            _handle_api_status(resp, "album")
            album_data = resp.json().get("result") or {}
            album_title = str(album_data.get("title") or "Яндекс Музыка").strip()
            album_cover = _format_cover_uri(album_data.get("coverUri") or album_data.get("ogImage"))
            volumes = album_data.get("volumes") or []
            tracks: list[dict[str, Any]] = []
            for vol in volumes:
                if not isinstance(vol, list):
                    continue
                for raw_t in vol:
                    norm = _normalize_track(raw_t, default_album=album_title, default_cover=album_cover)
                    if norm:
                        tracks.append(norm)
            if not tracks:
                raise ValueError(f"В альбоме «{album_title}» Яндекс Музыки не найдено треков")
            return {
                "kind": "playlist",
                "title": album_title,
                "thumbnail": album_cover,
                "tracks": tracks,
            }

        # 4. Modern UUID playlist: /playlists/{uuid} -> API uses singular /playlist/{uuid}!
        if len(parts) >= 2 and parts[0].lower() == "playlists":
            playlist_uuid = parts[1]
            resp = _get_with_public_fallback(client, f"{_API_BASE}/playlist/{playlist_uuid}", proxy=proxy, has_token=has_token)
            _handle_api_status(resp, "playlist")
            pl = resp.json().get("result") or {}
            pl_title = str(pl.get("title") or "Плейлист Яндекс Музыки").strip()
            pl_cover = _extract_playlist_cover(pl)
            tracks = _extract_playlist_tracks(client, pl.get("tracks") or [], pl_title, pl_cover)
            if not tracks:
                raise ValueError(f"В плейлисте «{pl_title}» Яндекс Музыки нет доступных треков")
            return {
                "kind": "playlist",
                "title": pl_title,
                "thumbnail": pl_cover or tracks[0].get("thumbnail"),
                "tracks": tracks,
            }

        # 5. Classic user playlist: /users/{owner}/playlists/{kind}
        if len(parts) >= 4 and parts[0].lower() == "users" and parts[2].lower() == "playlists":
            owner, kind = parts[1], parts[3]
            resp = _get_with_public_fallback(client, f"{_API_BASE}/users/{owner}/playlists/{kind}", proxy=proxy, has_token=has_token)
            _handle_api_status(resp, "playlist")
            pl = resp.json().get("result") or {}
            pl_title = str(pl.get("title") or "Плейлист Яндекс Музыки").strip()
            pl_cover = _extract_playlist_cover(pl)
            tracks = _extract_playlist_tracks(client, pl.get("tracks") or [], pl_title, pl_cover)
            if not tracks:
                raise ValueError(f"В плейлисте «{pl_title}» Яндекс Музыки нет доступных треков")
            return {
                "kind": "playlist",
                "title": pl_title,
                "thumbnail": pl_cover or tracks[0].get("thumbnail"),
                "tracks": tracks,
            }

        # 6. Artist top tracks: /artist/{artist_id}
        if len(parts) >= 2 and parts[0].lower() == "artist":
            artist_id = parts[1]
            info_resp = _get_with_public_fallback(client, f"{_API_BASE}/artists/{artist_id}/brief-info", proxy=proxy, has_token=has_token)
            _handle_api_status(info_resp, "artist")
            brief = info_resp.json().get("result") or {}
            artist_obj = brief.get("artist") or {}
            artist_name = str(artist_obj.get("name") or "Исполнитель").strip()
            artist_cover = _format_cover_uri(
                (artist_obj.get("cover") or {}).get("uri") or artist_obj.get("ogImage")
            )

            tracks_resp = _get_with_public_fallback(
                client,
                f"{_API_BASE}/artists/{artist_id}/tracks",
                proxy=proxy,
                has_token=has_token,
                params={"page": 0, "page-size": 50},
            )
            raw_tracks: list[Any] = []
            if tracks_resp.status_code == 200:
                raw_tracks = (tracks_resp.json().get("result") or {}).get("tracks") or []
            if not raw_tracks:
                raw_tracks = brief.get("popularTracks") or []
            tracks = _extract_playlist_tracks(client, raw_tracks, artist_name, artist_cover)
            if not tracks:
                raise ValueError(f"У исполнителя «{artist_name}» в Яндекс Музыке не найдено треков")
            return {
                "kind": "playlist",
                "title": artist_name,
                "thumbnail": artist_cover or tracks[0].get("thumbnail"),
                "tracks": tracks,
            }

    raise ValueError("Поддерживаются ссылки Яндекс Музыки на трек, альбом, плейлист или исполнителя")


def _try_direct_download(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None,
    yandex_token: str,
    cb: ProgressCb,
) -> dict[str, Any] | None:
    track_id = str(track_meta.get("track_id") or "").strip()
    if not track_id:
        raw_url = str(track_meta.get("url") or "")
        m = re.search(r"/track/(\d+)", raw_url)
        if m:
            track_id = m.group(1)
    if not track_id:
        return None

    title = str(track_meta.get("title") or "Untitled").strip()
    artist = str(track_meta.get("artist") or "Unknown Artist").strip()
    album = str(track_meta.get("album") or "Яндекс Музыка").strip()
    cover_url = track_meta.get("thumbnail")
    source_url = str(track_meta.get("url") or f"https://music.yandex.ru/track/{track_id}")

    try:
        clean_token = normalize_yandex_token(yandex_token)
        with _make_client(proxy=proxy, yandex_token=clean_token, timeout=60.0) as client:
            info_resp = client.get(f"{_API_BASE}/tracks/{track_id}/download-info")
            if info_resp.status_code != 200:
                return None
            candidates = info_resp.json().get("result") or []
            mp3_infos = [
                c
                for c in candidates
                if isinstance(c, dict)
                and str(c.get("codec") or "").lower() == "mp3"
                and c.get("downloadInfoUrl")
            ]
            if not mp3_infos:
                return None
            best = max(mp3_infos, key=lambda c: int(c.get("bitrateInKbps") or 0))
            if int(best.get("bitrateInKbps") or 0) <= 0:
                return None

            xml_resp = client.get(str(best["downloadInfoUrl"]))
            if xml_resp.status_code != 200:
                return None
            root = ET.fromstring(xml_resp.text)
            host = (root.findtext("host") or "").strip()
            path_val = (root.findtext("path") or "").strip()
            ts = (root.findtext("ts") or "").strip()
            s_val = (root.findtext("s") or "").strip()
            if not (host and path_val and ts and s_val):
                return None

            sign = hashlib.md5(f"{_SIGN_SALT}{path_val[1:]}{s_val}".encode("utf-8")).hexdigest()
            direct_url = f"https://{host}/get-mp3/{sign}/{ts}{path_val}"

            out_dir = Path(music_dir)
            out_dir.mkdir(parents=True, exist_ok=True)
            safe_base = sanitize_filename(
                f"{artist} - {title}" if artist.lower() != "unknown artist" else title
            )
            dst_path = out_dir / f"{safe_base}.mp3"

            cb("Скачивание из Яндекс Музыки...", 10.0)
            last_pct = 10.0
            with client.stream("GET", direct_url) as stream_resp:
                stream_resp.raise_for_status()
                total = int(stream_resp.headers.get("content-length") or 0)
                downloaded = 0
                with dst_path.open("wb") as fh:
                    for chunk in stream_resp.iter_bytes(chunk_size=256 * 1024):
                        fh.write(chunk)
                        downloaded += len(chunk)
                        if total > 0:
                            pct = max(10.0, min(86.0, (downloaded / total) * 86.0))
                            if pct - last_pct >= 15.0 or downloaded >= total:
                                last_pct = pct
                                cb("Скачивание из Яндекс Музыки...", pct)

        cb("Сохранение обложки и ID3-тегов...", 92.0)
        cover_path = download_and_process_cover(
            cover_url,
            cache_key=source_url,
            covers_dir=covers_dir,
            crop_square=False,
            proxy=proxy,
        )
        embed_id3_tags(str(dst_path), title=title, artist=artist, album=album, cover_path=cover_path)
        duration = float(track_meta.get("duration") or 0.0) or float(get_audio_duration(str(dst_path)) or 0.0)

        cb("Готово", 100.0)
        return {
            "title": title,
            "artist": artist,
            "album": album,
            "duration": duration,
            "file_path": str(dst_path.resolve()),
            "cover_path": cover_path,
            "public_cover_url": cover_url if isinstance(cover_url, str) and cover_url.startswith("https://") else None,
            "source_url": source_url,
        }
    except Exception:
        return None


def download_yandex_music_track(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    yandex_token: str | None = None,
    progress_cb: ProgressCb | None = None,
) -> dict[str, Any]:
    cb = progress_cb if progress_cb else (lambda _s, _p: None)
    token = normalize_yandex_token(yandex_token)

    if token:
        direct_result = _try_direct_download(
            track_meta=track_meta,
            music_dir=music_dir,
            covers_dir=covers_dir,
            proxy=proxy,
            yandex_token=token,
            cb=cb,
        )
        if direct_result is not None:
            return direct_result

    title = str(track_meta.get("title") or "Untitled").strip()
    artist = str(track_meta.get("artist") or "Unknown Artist").strip()
    album = str(track_meta.get("album") or "Яндекс Музыка").strip()
    cover_url = track_meta.get("thumbnail")
    source_url = str(track_meta.get("url") or f"yandex://{artist}/{title}")

    has_artist = bool(artist and artist.lower() != "unknown artist")
    raw_candidates: list[str] = []
    if has_artist:
        raw_candidates.append(f"ytsearch1:{artist} - {title}")
        raw_candidates.append(f"scsearch1:{artist} {title}")
        raw_candidates.append(f"ytsearch1:{artist} {title} audio")
    raw_candidates.append(f"ytsearch1:{title}")
    raw_candidates.append(f"scsearch1:{title}")

    search_targets: list[str] = []
    seen: set[str] = set()
    for target in raw_candidates:
        norm = target.lower().strip()
        if norm and norm not in seen:
            seen.add(norm)
            search_targets.append(target)

    last_exc: Exception | None = None
    for idx, search_url in enumerate(search_targets):
        stage_label = (
            "Поиск аудиопотока..."
            if idx == 0
            else "Поиск на SoundCloud..."
            if search_url.startswith("scsearch")
            else "Повторный поиск аудио..."
        )
        cb(stage_label, min(20.0, 8.0 + idx * 3.0))
        try:
            result = download_youtube_track(
                url=search_url,
                music_dir=music_dir,
                covers_dir=covers_dir,
                proxy=proxy,
                progress_cb=cb,
                override_title=title,
                override_artist=artist,
                override_album=album,
                override_cover_url=cover_url,
                crop_cover_square=False,
            )
            result["source_url"] = source_url
            if isinstance(cover_url, str) and cover_url.startswith("https://"):
                result["public_cover_url"] = cover_url
            return result
        except Exception as exc:
            last_exc = exc
            continue

    raise RuntimeError(f"Не удалось найти трек «{title}» на YouTube и SoundCloud") from last_exc
