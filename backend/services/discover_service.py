from __future__ import annotations

import hashlib
import random
import secrets
import shutil
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus

import httpx
import yt_dlp

from config import DB_PATH
from services.ffmpeg_utils import find_ffmpeg
from services.yandex_music_service import (
    _API_BASE as YM_API_BASE,
    _HEADERS as YM_HEADERS,
    _SIGN_SALT as YM_SIGN_SALT,
    _format_cover_uri as _ym_cover_uri,
)


def _ym_direct_url(client: httpx.Client, track_id: str) -> str | None:
    info_resp = client.get(f"{YM_API_BASE}/tracks/{track_id}/download-info")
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
    sign = hashlib.md5(f"{YM_SIGN_SALT}{path_val[1:]}{s_val}".encode("utf-8")).hexdigest()
    return f"https://{host}/get-mp3/{sign}/{ts}{path_val}"

MOOD_QUERIES: dict[str, tuple[str, str]] = {
    "phonk": ("Phonk", "phonk drift"),
    "slowed": ("Slowed + Reverb", "slowed reverb"),
    "lofi": ("Lo-Fi", "lofi chill beats"),
    "hiphop": ("Hip-Hop", "russian hip hop rap"),
    "nightcore": ("Nightcore", "nightcore remix"),
    "electronic": ("Electronic", "electronic house dance"),
    "rock": ("Rock", "rock alternative"),
    "chill": ("Chill", "chill ambient indie"),
}

_CACHE_LOCK = threading.Lock()
_CHART_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_STREAM_CACHE: dict[str, dict[str, Any]] = {}
_STREAM_BY_ID: dict[str, dict[str, Any]] = {}

_CHART_TTL_SEC = 600.0
_STREAM_TTL_SEC = 1200.0


def _norm_key(artist: str, title: str) -> str:
    a = " ".join((artist or "").lower().strip().split())
    t = " ".join((title or "").lower().strip().split())
    return f"{a}||{t}"


def _make_track_key(source: str, artist: str, title: str, raw_id: str | None = None) -> str:
    seed = f"{source}:{raw_id or _norm_key(artist, title)}"
    return hashlib.sha1(seed.encode("utf-8", "ignore")).hexdigest()[:16]


def _get_library_keys() -> set[str]:
    keys: set[str] = set()
    try:
        if not Path(DB_PATH).exists():
            return keys
        conn = sqlite3.connect(str(DB_PATH), timeout=2.0)
        try:
            cur = conn.execute("SELECT artist, title FROM tracks")
            for artist, title in cur.fetchall():
                keys.add(_norm_key(str(artist or ""), str(title or "")))
        finally:
            conn.close()
    except Exception:
        pass
    return keys


def _mark_in_library(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    lib = _get_library_keys()
    for it in items:
        it["in_library"] = _norm_key(it.get("artist", ""), it.get("title", "")) in lib
    return items


def _normalize_ym_track(obj: dict[str, Any], default_album: str = "Яндекс Музыка") -> dict[str, Any] | None:
    inner = obj.get("track") if isinstance(obj.get("track"), dict) else obj
    if not isinstance(inner, dict):
        return None
    raw_id = inner.get("id")
    ym_id = str(raw_id).split(":", 1)[0].strip() if raw_id is not None else ""
    title = str(inner.get("title") or "").strip()
    if not title or not ym_id:
        return None
    version = str(inner.get("version") or "").strip()
    if version and version.lower() not in title.lower():
        title = f"{title} ({version})"
    artists = [
        str(a.get("name") or "").strip()
        for a in (inner.get("artists") or [])
        if isinstance(a, dict) and str(a.get("name") or "").strip()
    ]
    artist = ", ".join(artists) if artists else "Unknown Artist"
    albums = inner.get("albums") or []
    album_obj = albums[0] if albums and isinstance(albums[0], dict) else {}
    album_id = album_obj.get("id")
    album_title = str(album_obj.get("title") or default_album).strip()
    cover_raw = inner.get("coverUri") or album_obj.get("coverUri") or inner.get("ogImage")
    cover_url = _ym_cover_uri(cover_raw, "1000x1000")
    duration_ms = inner.get("durationMs") or 0
    duration = float(duration_ms) / 1000.0 if duration_ms else 0.0
    if album_id:
        download_url = f"https://music.yandex.ru/album/{album_id}/track/{ym_id}"
    else:
        download_url = f"https://music.yandex.ru/track/{ym_id}"
    return {
        "key": _make_track_key("yandex", artist, title, ym_id),
        "title": title,
        "artist": artist,
        "album": album_title,
        "duration": round(duration, 1),
        "cover_url": cover_url,
        "source": "yandex",
        "ym_id": ym_id,
        "download_url": download_url,
        "stream_query": f"{artist} - {title}",
        "in_library": False,
    }


def _make_client(proxy: str | None = None, yandex_token: str | None = None, timeout: float = 10.0) -> httpx.Client:
    headers = dict(YM_HEADERS)
    if yandex_token and yandex_token.strip():
        headers["Authorization"] = f"OAuth {yandex_token.strip()}"
    return httpx.Client(
        headers=headers,
        follow_redirects=True,
        timeout=httpx.Timeout(timeout, connect=6.0),
        proxy=(proxy or "").strip() or None,
    )


def _search_yandex(query: str, limit: int = 20, proxy: str | None = None, yandex_token: str | None = None) -> list[dict[str, Any]]:
    with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=8.0) as client:
        r = client.get(f"{YM_API_BASE}/search", params={"type": "track", "text": query, "page": 0})
        r.raise_for_status()
        payload = r.json()
    results = payload.get("result", {}).get("tracks", {}).get("results") or []
    out: list[dict[str, Any]] = []
    for item in results:
        norm = _normalize_ym_track(item)
        if norm:
            out.append(norm)
        if len(out) >= limit:
            break
    return out


def _search_itunes(query: str, limit: int = 20, proxy: str | None = None) -> list[dict[str, Any]]:
    with httpx.Client(
        follow_redirects=True,
        timeout=httpx.Timeout(8.0, connect=6.0),
        proxy=(proxy or "").strip() or None,
    ) as client:
        r = client.get(
            "https://itunes.apple.com/search",
            params={"term": query, "entity": "song", "country": "ru", "limit": limit},
        )
        r.raise_for_status()
        payload = r.json()
    out: list[dict[str, Any]] = []
    for item in payload.get("results") or []:
        title = str(item.get("trackName") or "").strip()
        artist = str(item.get("artistName") or "").strip()
        if not title or not artist:
            continue
        art = str(item.get("artworkUrl100") or "")
        cover = art.replace("100x100bb", "512x512bb").replace("100x100", "512x512") if art else None
        tid = str(item.get("trackId") or "")
        duration = float(item.get("trackTimeMillis") or 0) / 1000.0
        dl_url = str(item.get("trackViewUrl") or f"ytsearch1:{artist} - {title} audio")
        out.append({
            "key": _make_track_key("itunes", artist, title, tid or None),
            "title": title,
            "artist": artist,
            "album": str(item.get("collectionName") or "Single").strip(),
            "duration": round(duration, 1),
            "cover_url": cover,
            "source": "itunes",
            "ym_id": None,
            "download_url": dl_url,
            "stream_query": f"{artist} - {title}",
            "in_library": False,
        })
        if len(out) >= limit:
            break
    return out


def _detect_js_runtimes() -> dict[str, dict[str, str]]:
    runtimes: dict[str, dict[str, str]] = {}
    for runtime_name, binary_name in (("deno", "deno"), ("node", "node"), ("bun", "bun"), ("quickjs", "qjs")):
        found = shutil.which(binary_name)
        if found:
            runtimes[runtime_name] = {"path": found}
    return runtimes


def _base_ydl_opts(proxy: str | None = None) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": 10,
        "retries": 1,
        "extractor_retries": 1,
        "geo_bypass": True,
    }
    js = _detect_js_runtimes()
    if js:
        opts["js_runtimes"] = js
    ffmpeg = find_ffmpeg()
    if ffmpeg:
        opts["ffmpeg_location"] = ffmpeg
    if proxy and proxy.strip():
        opts["proxy"] = proxy.strip()
    return opts


def _search_ytdlp(prefix: str, source_name: str, query: str, limit: int = 16, proxy: str | None = None) -> list[dict[str, Any]]:
    opts = _base_ydl_opts(proxy=proxy)
    opts["extract_flat"] = True
    out: list[dict[str, Any]] = []
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(f"{prefix}{limit}:{query}", download=False)
    for entry in (info or {}).get("entries") or []:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()
        if not title:
            continue
        artist = str(entry.get("uploader") or entry.get("channel") or "Unknown Artist").strip()
        raw_url = str(entry.get("url") or entry.get("webpage_url") or "").strip()
        vid_id = str(entry.get("id") or "")
        if source_name == "youtube" and raw_url and not raw_url.startswith("http"):
            raw_url = f"https://www.youtube.com/watch?v={vid_id or raw_url}"
        elif not raw_url and vid_id and source_name == "youtube":
            raw_url = f"https://www.youtube.com/watch?v={vid_id}"
        thumbs = entry.get("thumbnails") or []
        cover = entry.get("thumbnail")
        if not cover and isinstance(thumbs, list) and thumbs:
            cover = thumbs[-1].get("url")
        if source_name == "youtube" and not cover and vid_id:
            cover = f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg"
        duration = float(entry.get("duration") or 0.0)
        out.append({
            "key": _make_track_key(source_name, artist, title, vid_id or raw_url),
            "title": title,
            "artist": artist,
            "album": "YouTube" if source_name == "youtube" else "SoundCloud",
            "duration": round(duration, 1),
            "cover_url": cover if isinstance(cover, str) and cover.startswith("http") else None,
            "source": source_name,
            "ym_id": None,
            "download_url": raw_url or f"ytsearch1:{artist} - {title}",
            "stream_query": f"{artist} - {title}",
            "in_library": False,
        })
        if len(out) >= limit:
            break
    return out


def search_discover(
    query: str,
    source: str = "yandex",
    limit: int = 20,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not q:
        return []
    src = (source or "yandex").strip().lower()
    safe_limit = max(1, min(40, int(limit or 20)))

    items: list[dict[str, Any]] = []
    if src == "yandex":
        try:
            items = _search_yandex(q, limit=safe_limit, proxy=proxy, yandex_token=yandex_token)
        except Exception:
            items = _search_itunes(q, limit=safe_limit, proxy=proxy)
    elif src == "itunes":
        items = _search_itunes(q, limit=safe_limit, proxy=proxy)
    elif src == "soundcloud":
        items = _search_ytdlp("scsearch", "soundcloud", q, limit=min(safe_limit, 18), proxy=proxy)
    elif src == "youtube":
        items = _search_ytdlp("ytsearch", "youtube", q, limit=min(safe_limit, 18), proxy=proxy)
    else:
        items = _search_yandex(q, limit=safe_limit, proxy=proxy, yandex_token=yandex_token)

    return _mark_in_library(items)


def get_charts(region: str = "ru", limit: int = 30, proxy: str | None = None) -> list[dict[str, Any]]:
    reg = "global" if (region or "").lower() == "global" else "ru"
    safe_limit = max(1, min(50, int(limit or 30)))
    now = time.time()

    with _CACHE_LOCK:
        cached = _CHART_CACHE.get(reg)
        if cached and (now - cached[0]) < _CHART_TTL_SEC:
            return _mark_in_library([dict(x) for x in cached[1][:safe_limit]])

    items: list[dict[str, Any]] = []
    if reg == "ru":
        try:
            with _make_client(proxy=proxy, timeout=10.0) as client:
                r = client.get(f"{YM_API_BASE}/landing3/chart")
                r.raise_for_status()
                raw_tracks = r.json().get("result", {}).get("chart", {}).get("tracks") or []
            for row in raw_tracks:
                norm = _normalize_ym_track(row, default_album="Топ чарт РФ")
                if norm:
                    items.append(norm)
                if len(items) >= 50:
                    break
        except Exception:
            items = []

    if reg == "global" or not items:
        try:
            with httpx.Client(
                follow_redirects=True,
                timeout=httpx.Timeout(10.0, connect=6.0),
                proxy=(proxy or "").strip() or None,
            ) as client:
                r = client.get("https://api.deezer.com/chart/0/tracks", params={"limit": 50})
                r.raise_for_status()
                data = r.json().get("data") or []
            for row in data:
                title = str(row.get("title") or "").strip()
                artist = str((row.get("artist") or {}).get("name") or "").strip()
                if not title or not artist:
                    continue
                album_obj = row.get("album") or {}
                cover = album_obj.get("cover_xl") or album_obj.get("cover_big") or album_obj.get("cover_medium")
                tid = str(row.get("id") or "")
                items.append({
                    "key": _make_track_key("deezer", artist, title, tid or None),
                    "title": title,
                    "artist": artist,
                    "album": str(album_obj.get("title") or "Топ чарт Мир").strip(),
                    "duration": float(row.get("duration") or 0.0),
                    "cover_url": cover if isinstance(cover, str) and cover.startswith("http") else None,
                    "source": "itunes",
                    "ym_id": None,
                    "download_url": f"https://music.yandex.ru/search?text={quote_plus(artist + ' ' + title)}",
                    "stream_query": f"{artist} - {title}",
                    "in_library": False,
                })
        except Exception:
            pass

    if items:
        with _CACHE_LOCK:
            _CHART_CACHE[reg] = (now, items)

    return _mark_in_library([dict(x) for x in items[:safe_limit]])


def _get_user_seed_tracks(limit: int = 4) -> list[tuple[str, str]]:
    seeds: list[tuple[str, str]] = []
    try:
        if not Path(DB_PATH).exists():
            return seeds
        conn = sqlite3.connect(str(DB_PATH), timeout=2.0)
        try:
            cur = conn.execute(
                """
                SELECT t.artist, t.title, COALESCE(SUM(ph.seconds_listened), 0) AS sec
                FROM tracks t
                LEFT JOIN play_history ph ON ph.track_id = t.id
                WHERE t.artist IS NOT NULL AND t.title IS NOT NULL
                GROUP BY t.id
                ORDER BY sec DESC, t.is_favorite DESC, t.created_at DESC
                LIMIT 12
                """
            )
            rows = cur.fetchall()
            random.shuffle(rows)
            for artist, title, _ in rows:
                a = str(artist or "").strip()
                t = str(title or "").strip()
                if a and t and a.lower() != "unknown artist":
                    seeds.append((a, t))
                if len(seeds) >= limit:
                    break
        finally:
            conn.close()
    except Exception:
        pass
    return seeds


def get_recommendations(
    mood: str | None = None,
    limit: int = 24,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any]:
    safe_limit = max(6, min(40, int(limit or 24)))
    mood_key = (mood or "personal").strip().lower()

    if mood_key in MOOD_QUERIES:
        label, query = MOOD_QUERIES[mood_key]
        tracks = search_discover(query, source="yandex", limit=safe_limit, proxy=proxy, yandex_token=yandex_token)
        random.shuffle(tracks)
        return {"tracks": tracks[:safe_limit], "based_on": [label], "mood": mood_key}

    # Personalized «Моя волна» based on play history & favorites
    seeds = _get_user_seed_tracks(limit=3)
    collected: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    based_on: list[str] = []

    if seeds:
        try:
            with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=8.0) as client:
                for artist, title in seeds:
                    try:
                        sr = client.get(
                            f"{YM_API_BASE}/search",
                            params={"type": "track", "text": f"{artist} {title}", "page": 0},
                        )
                        if sr.status_code != 200:
                            continue
                        found = sr.json().get("result", {}).get("tracks", {}).get("results") or []
                        if not found:
                            continue
                        seed_id = str(found[0].get("id") or "").split(":", 1)[0]
                        if not seed_id:
                            continue
                        based_on.append(f"{artist} — {title}")
                        sim_r = client.get(f"{YM_API_BASE}/tracks/{seed_id}/similar")
                        if sim_r.status_code != 200:
                            continue
                        sim_tracks = sim_r.json().get("result", {}).get("similarTracks") or []
                        for st in sim_tracks:
                            norm = _normalize_ym_track(st, default_album="Моя волна")
                            if norm and norm["key"] not in seen_keys:
                                seen_keys.add(norm["key"])
                                collected.append(norm)
                    except Exception:
                        continue
        except Exception:
            pass

    if len(collected) < safe_limit:
        chart = get_charts(region="ru", limit=30, proxy=proxy)
        for item in chart:
            if item["key"] not in seen_keys:
                seen_keys.add(item["key"])
                collected.append(item)
            if len(collected) >= safe_limit:
                break
        if not based_on:
            based_on = ["Топ чарт РФ"]

    random.shuffle(collected)
    return {
        "tracks": _mark_in_library(collected[:safe_limit]),
        "based_on": based_on[:3],
        "mood": "personal",
    }


def _cleanup_expired_streams(now: float) -> None:
    for k in [k for k, v in _STREAM_CACHE.items() if v.get("expires_at", 0) < now]:
        _STREAM_CACHE.pop(k, None)
    for k in [k for k, v in _STREAM_BY_ID.items() if v.get("expires_at", 0) < now]:
        _STREAM_BY_ID.pop(k, None)


def _extract_direct_with_ytdlp(target: str, proxy: str | None = None) -> dict[str, Any] | None:
    opts = _base_ydl_opts(proxy=proxy)
    opts["format"] = "bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best"
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(target, download=False)
    if not info:
        return None
    entry = info["entries"][0] if "entries" in info and info["entries"] else info
    if not isinstance(entry, dict):
        return None
    stream_url = entry.get("url")
    if not stream_url or not isinstance(stream_url, str) or not stream_url.startswith("http"):
        return None
    ext = str(entry.get("ext") or "m4a").lower()
    ctype = {
        "m4a": "audio/mp4",
        "mp4": "audio/mp4",
        "mp3": "audio/mpeg",
        "webm": "audio/webm",
        "opus": "audio/ogg",
        "ogg": "audio/ogg",
    }.get(ext, "audio/mpeg")
    http_headers = entry.get("http_headers") if isinstance(entry.get("http_headers"), dict) else {}
    return {
        "url": stream_url,
        "headers": {str(k): str(v) for k, v in http_headers.items()},
        "content_type": ctype,
        "duration": float(entry.get("duration") or 0.0),
    }


def _resolve_itunes_preview(query: str, proxy: str | None = None) -> dict[str, Any] | None:
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(6.0, connect=4.0),
            proxy=(proxy or "").strip() or None,
        ) as client:
            r = client.get(
                "https://itunes.apple.com/search",
                params={"term": query, "entity": "song", "country": "ru", "limit": 1},
            )
            if r.status_code != 200:
                return None
            results = r.json().get("results") or []
            if not results:
                return None
            preview = results[0].get("previewUrl")
            if not isinstance(preview, str) or not preview.startswith("http"):
                return None
            return {
                "url": preview,
                "headers": {},
                "content_type": "audio/mp4",
                "duration": 30.0,
            }
    except Exception:
        return None


def _is_url_reachable(url: str, headers: dict[str, str], proxy: str | None = None) -> bool:
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(3.5, connect=2.5),
            proxy=(proxy or "").strip() or None,
        ) as client:
            r = client.get(url, headers={**headers, "Range": "bytes=0-1023"})
            return r.status_code in (200, 206)
    except Exception:
        return False


def resolve_stream(
    title: str,
    artist: str,
    source_url: str | None = None,
    ym_id: str | None = None,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any]:
    now = time.time()
    cache_key = (ym_id or "").strip() or (source_url or "").strip() or _norm_key(artist, title)

    with _CACHE_LOCK:
        _cleanup_expired_streams(now)
        cached = _STREAM_CACHE.get(cache_key)
        if cached and cached.get("expires_at", 0) > now:
            return {
                "stream_id": cached["stream_id"],
                "stream_url": f"/api/discover/stream/{cached['stream_id']}",
                "duration": cached.get("duration", 0.0),
                "title": title,
                "artist": artist,
                "cached": True,
            }

    resolved: dict[str, Any] | None = None
    clean_proxy = (proxy or "").strip() or None

    # 1. Fast path: Yandex Music direct MP3 when user has Yandex token
    if ym_id and yandex_token and yandex_token.strip():
        try:
            with _make_client(proxy=clean_proxy, yandex_token=yandex_token, timeout=8.0) as client:
                direct_mp3 = _ym_direct_url(client, str(ym_id).strip())
                if direct_mp3:
                    resolved = {
                        "url": direct_mp3,
                        "headers": dict(YM_HEADERS),
                        "content_type": "audio/mpeg",
                        "duration": 0.0,
                    }
        except Exception:
            resolved = None

    # 2. Direct YouTube/SoundCloud URL if provided
    src = (source_url or "").strip()
    if not resolved and src and src.startswith(("http://", "https://")):
        low = src.lower()
        if any(dom in low for dom in ("youtube.com", "youtu.be", "soundcloud.com")):
            try:
                cand = _extract_direct_with_ytdlp(src, proxy=clean_proxy)
                if cand and _is_url_reachable(cand["url"], cand["headers"], proxy=clean_proxy):
                    resolved = cand
            except Exception:
                resolved = None

    # 3. Search YouTube (best direct HTTP stream when proxy/VPN works)
    query = f"{artist} - {title}".strip(" -")
    if not resolved and query:
        try:
            cand = _extract_direct_with_ytdlp(f"ytsearch1:{query} audio", proxy=clean_proxy)
            if cand and _is_url_reachable(cand["url"], cand["headers"], proxy=clean_proxy):
                resolved = cand
        except Exception:
            resolved = None

    # 4. Fallback: instant iTunes 30s preview (works reliably worldwide without VPN)
    if not resolved and query:
        resolved = _resolve_itunes_preview(query, proxy=clean_proxy)

    if not resolved:
        raise RuntimeError(
            f"Не удалось получить аудиопоток для «{artist} — {title}». "
            "Укажите Yandex Токен или прокси в Настройках для полных треков."
        )

    stream_id = secrets.token_urlsafe(12)
    entry = {
        "stream_id": stream_id,
        "url": resolved["url"],
        "headers": resolved["headers"],
        "content_type": resolved["content_type"],
        "duration": resolved.get("duration", 0.0),
        "expires_at": now + _STREAM_TTL_SEC,
        "proxy": clean_proxy,
    }
    with _CACHE_LOCK:
        _STREAM_CACHE[cache_key] = entry
        _STREAM_BY_ID[stream_id] = entry

    return {
        "stream_id": stream_id,
        "stream_url": f"/api/discover/stream/{stream_id}",
        "duration": entry["duration"],
        "title": title,
        "artist": artist,
        "cached": False,
    }


def get_stream_entry(stream_id: str) -> dict[str, Any] | None:
    now = time.time()
    with _CACHE_LOCK:
        entry = _STREAM_BY_ID.get(stream_id)
        if not entry or entry.get("expires_at", 0) < now:
            return None
        return dict(entry)
