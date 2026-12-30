from __future__ import annotations

import hashlib
import random
import secrets
import shutil
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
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
_SEARCH_CACHE: dict[tuple[str, str, int], tuple[float, list[dict[str, Any]]]] = {}
_WAVE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_MIXES_CACHE: tuple[float, list[dict[str, Any]]] | None = None
_PL_SEARCH_CACHE: dict[tuple[str, int], tuple[float, list[dict[str, Any]]]] = {}
_PL_TRACKS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_STREAM_CACHE: dict[str, dict[str, Any]] = {}
_STREAM_BY_ID: dict[str, dict[str, Any]] = {}
_HOST_COOLDOWN: dict[tuple[str, str], float] = {}

_CHART_TTL_SEC = 600.0
_SEARCH_TTL_SEC = 300.0
_WAVE_TTL_SEC = 600.0
_MIXES_TTL_SEC = 600.0
_PL_SEARCH_TTL_SEC = 300.0
_PL_TRACKS_TTL_SEC = 600.0
_STREAM_TTL_SEC = 1200.0
_HOST_COOLDOWN_SEC = 300.0


def _is_host_in_cooldown(host: str, proxy: str | None) -> bool:
    key = (host, (proxy or "").strip())
    with _CACHE_LOCK:
        until = _HOST_COOLDOWN.get(key, 0.0)
        return until > time.time()


def _mark_host_cooldown(host: str, proxy: str | None, sec: float = _HOST_COOLDOWN_SEC) -> None:
    key = (host, (proxy or "").strip())
    with _CACHE_LOCK:
        _HOST_COOLDOWN[key] = time.time() + sec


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


def _mark_in_library(items: list[dict[str, Any]], lib: set[str] | None = None) -> list[dict[str, Any]]:
    lib_keys = lib if lib is not None else _get_library_keys()
    for it in items:
        it["in_library"] = _norm_key(it.get("artist", ""), it.get("title", "")) in lib_keys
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


def _clean_yandex_token(raw: str | None) -> str:
    try:
        from services.yandex_music_service import normalize_yandex_token
        return normalize_yandex_token(raw)
    except Exception:
        tok = (raw or "").strip().strip('"').strip("'")
        if not tok:
            return ""
        m = re.search(r"access_token=([^&#\s]+)", tok, re.IGNORECASE)
        if m:
            tok = m.group(1).strip()
        tok = re.sub(r"^(?:oauth|bearer)\s+", "", tok, flags=re.IGNORECASE).strip()
        return tok.strip('"').strip("'")


def _make_client(proxy: str | None = None, yandex_token: str | None = None, timeout: float = 6.5) -> httpx.Client:
    headers = dict(YM_HEADERS)
    tok = _clean_yandex_token(yandex_token)
    if tok:
        headers["Authorization"] = f"OAuth {tok}"
    return httpx.Client(
        headers=headers,
        follow_redirects=True,
        timeout=httpx.Timeout(timeout, connect=3.5),
        proxy=(proxy or "").strip() or None,
    )


def _norm_text(s: str) -> str:
    return " ".join((s or "").lower().replace("ё", "е").strip().split())


def _ym_find_track_id(client: httpx.Client, artist: str, title: str) -> str | None:
    q = f"{artist} {title}".strip()
    if not q:
        return None
    try:
        r = client.get(f"{YM_API_BASE}/search", params={"type": "track", "text": q, "page": 0})
        if r.status_code != 200:
            return None
        results = r.json().get("result", {}).get("tracks", {}).get("results") or []
        if not results:
            return None
        raw_id = results[0].get("id")
        tid = str(raw_id).split(":", 1)[0].strip() if raw_id is not None else ""
        return tid or None
    except Exception:
        return None


def _search_yandex(query: str, limit: int = 20, proxy: str | None = None, yandex_token: str | None = None) -> list[dict[str, Any]]:
    norm_q = _norm_text(query)
    out: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def _add(item: dict[str, Any]) -> None:
        norm = _normalize_ym_track(item)
        if norm and norm["key"] not in seen_keys and len(out) < limit:
            seen_keys.add(norm["key"])
            out.append(norm)

    with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=6.5) as client:
        payload: dict[str, Any] | None = None
        try:
            r = client.get(f"{YM_API_BASE}/search", params={"type": "all", "text": query, "page": 0})
            if r.status_code == 200:
                payload = r.json()
        except Exception:
            payload = None

        if payload:
            result = payload.get("result") or {}
            best = result.get("best") if isinstance(result.get("best"), dict) else {}
            artists_results = (result.get("artists") or {}).get("results") or []
            tracks_results = (result.get("tracks") or {}).get("results") or []

            matched_artist_id: str | None = None
            if best.get("type") == "artist" and isinstance(best.get("result"), dict):
                raw_aid = best["result"].get("id")
                if raw_aid is not None:
                    matched_artist_id = str(raw_aid).strip() or None
            elif artists_results and isinstance(artists_results[0], dict) and norm_q:
                top_name = _norm_text(str(artists_results[0].get("name") or ""))
                if top_name and (top_name == norm_q or norm_q in top_name or top_name in norm_q):
                    raw_aid = artists_results[0].get("id")
                    if raw_aid is not None:
                        matched_artist_id = str(raw_aid).strip() or None

            if matched_artist_id:
                try:
                    ar = client.get(
                        f"{YM_API_BASE}/artists/{matched_artist_id}/tracks",
                        params={"page-size": 20},
                    )
                    if ar.status_code == 200:
                        for tr in (ar.json().get("result") or {}).get("tracks") or []:
                            _add(tr)
                except Exception:
                    pass

            for item in tracks_results:
                _add(item)

        if not out:
            r = client.get(f"{YM_API_BASE}/search", params={"type": "track", "text": query, "page": 0})
            r.raise_for_status()
            results = r.json().get("result", {}).get("tracks", {}).get("results") or []
            for item in results:
                _add(item)

    return out


def _search_deezer(query: str, limit: int = 20, proxy: str | None = None) -> list[dict[str, Any]]:
    with httpx.Client(
        follow_redirects=True,
        timeout=httpx.Timeout(6.0, connect=3.5),
        proxy=(proxy or "").strip() or None,
    ) as client:
        r = client.get(
            "https://api.deezer.com/search",
            params={"q": query, "limit": limit},
        )
        r.raise_for_status()
        payload = r.json()
    out: list[dict[str, Any]] = []
    for row in payload.get("data") or []:
        title = str(row.get("title") or "").strip()
        artist = str((row.get("artist") or {}).get("name") or "").strip()
        if not title or not artist:
            continue
        album_obj = row.get("album") or {}
        cover = album_obj.get("cover_xl") or album_obj.get("cover_big") or album_obj.get("cover_medium")
        tid = str(row.get("id") or "")
        out.append({
            "key": _make_track_key("deezer", artist, title, tid or None),
            "title": title,
            "artist": artist,
            "album": str(album_obj.get("title") or "Single").strip(),
            "duration": float(row.get("duration") or 0.0),
            "cover_url": cover if isinstance(cover, str) and cover.startswith("http") else None,
            "source": "deezer",
            "ym_id": None,
            "download_url": f"ytsearch1:{artist} - {title} audio",
            "stream_query": f"{artist} - {title}",
            "in_library": False,
        })
        if len(out) >= limit:
            break
    return out


def _search_itunes(query: str, limit: int = 20, proxy: str | None = None) -> list[dict[str, Any]]:
    with httpx.Client(
        follow_redirects=True,
        timeout=httpx.Timeout(6.5, connect=3.5),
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
    has_proxy = bool(proxy and proxy.strip())
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": 8 if has_proxy else 5,
        "retries": 1 if has_proxy else 0,
        "extractor_retries": 1 if has_proxy else 0,
        "geo_bypass": True,
    }
    js = _detect_js_runtimes()
    if js:
        opts["js_runtimes"] = js
    ffmpeg = find_ffmpeg()
    if ffmpeg:
        opts["ffmpeg_location"] = ffmpeg
    if has_proxy:
        opts["proxy"] = proxy.strip()  # type: ignore[union-attr]
    return opts


def _search_ytdlp(prefix: str, source_name: str, query: str, limit: int = 12, proxy: str | None = None) -> list[dict[str, Any]]:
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
    cache_key = (src, q.lower(), safe_limit)
    now = time.time()

    with _CACHE_LOCK:
        cached = _SEARCH_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _SEARCH_TTL_SEC:
            return _mark_in_library([dict(x) for x in cached[1]])

    items: list[dict[str, Any]] = []
    if src == "yandex":
        try:
            items = _search_yandex(q, limit=safe_limit, proxy=proxy, yandex_token=yandex_token)
        except Exception:
            items = _search_deezer(q, limit=safe_limit, proxy=proxy)
    elif src == "deezer":
        items = _search_deezer(q, limit=safe_limit, proxy=proxy)
    elif src == "itunes":
        items = _search_itunes(q, limit=safe_limit, proxy=proxy)
    elif src in ("soundcloud", "youtube"):
        prefix = "scsearch" if src == "soundcloud" else "ytsearch"
        clean_proxy = (proxy or "").strip() or None
        if not clean_proxy and _is_host_in_cooldown(src, clean_proxy):
            raise RuntimeError(
                "SoundCloud/YouTube недоступны с текущего IP без VPN/прокси. "
                "Переключитесь на Яндекс Музыку или Deezer — они работают мгновенно."
            )
        try:
            items = _search_ytdlp(prefix, src, q, limit=min(safe_limit, 12), proxy=clean_proxy)
        except Exception:
            if not clean_proxy:
                _mark_host_cooldown(src, clean_proxy)
                raise RuntimeError(
                    "SoundCloud/YouTube недоступны с текущего IP без VPN/прокси. "
                    "Переключитесь на Яндекс Музыку или Deezer — они работают мгновенно."
                )
            raise
        if not items and not clean_proxy:
            _mark_host_cooldown(src, clean_proxy)
            raise RuntimeError(
                "SoundCloud/YouTube недоступны с текущего IP без VPN/прокси. "
                "Переключитесь на Яндекс Музыку или Deezer — они работают мгновенно."
            )
    else:
        items = _search_yandex(q, limit=safe_limit, proxy=proxy, yandex_token=yandex_token)

    if items:
        with _CACHE_LOCK:
            _SEARCH_CACHE[cache_key] = (now, [dict(x) for x in items])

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
            with _make_client(proxy=proxy, timeout=6.5) as client:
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

    if reg == "ru" and not items:
        try:
            with httpx.Client(
                follow_redirects=True,
                timeout=httpx.Timeout(6.5, connect=3.5),
                proxy=(proxy or "").strip() or None,
            ) as client:
                for q_pl in ("Хиты России", "Русский Топ", "Russian Hits"):
                    sr = client.get(
                        "https://api.deezer.com/search/playlist",
                        params={"q": q_pl, "limit": 5},
                    )
                    if sr.status_code != 200:
                        continue
                    pl_list = sr.json().get("data") or []
                    for pl_row in pl_list:
                        pid = str(pl_row.get("id") or "")
                        if not pid:
                            continue
                        tr_r = client.get(
                            f"https://api.deezer.com/playlist/{pid}/tracks",
                            params={"limit": 40},
                        )
                        if tr_r.status_code != 200:
                            continue
                        for row in tr_r.json().get("data") or []:
                            norm = _normalize_deezer_track(row, default_album="Топ чарт РФ")
                            if norm:
                                items.append(norm)
                            if len(items) >= 50:
                                break
                        if len(items) >= 15:
                            break
                    if len(items) >= 15:
                        break
        except Exception:
            items = []

    if reg == "global" or not items:
        try:
            with httpx.Client(
                follow_redirects=True,
                timeout=httpx.Timeout(6.5, connect=3.5),
                proxy=(proxy or "").strip() or None,
            ) as client:
                r = client.get("https://api.deezer.com/chart/0/tracks", params={"limit": 50})
                r.raise_for_status()
                data = r.json().get("data") or []
            for row in data:
                norm = _normalize_deezer_track(row, default_album="Топ чарт Мир")
                if norm:
                    items.append(norm)
        except Exception:
            pass

    if items:
        with _CACHE_LOCK:
            _CHART_CACHE[reg] = (now, items)

    return _mark_in_library([dict(x) for x in items[:safe_limit]])


def _get_user_seed_tracks(limit: int = 3) -> list[tuple[str, str]]:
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


def _get_user_top_artists(limit: int = 3) -> list[tuple[str, str]]:
    artists: list[tuple[str, str]] = []
    try:
        if not Path(DB_PATH).exists():
            return artists
        conn = sqlite3.connect(str(DB_PATH), timeout=2.0)
        try:
            cur = conn.execute(
                """
                SELECT
                    t.artist,
                    MAX(t.title) AS sample_title,
                    COALESCE(SUM(ph.seconds_listened), 0) AS total_sec,
                    MAX(t.is_favorite) AS fav,
                    COUNT(DISTINCT t.id) AS cnt
                FROM tracks t
                LEFT JOIN play_history ph ON ph.track_id = t.id
                WHERE t.artist IS NOT NULL
                  AND trim(t.artist) != ''
                  AND lower(trim(t.artist)) != 'unknown artist'
                GROUP BY lower(trim(t.artist))
                ORDER BY total_sec DESC, fav DESC, cnt DESC
                LIMIT ?
                """,
                (max(1, int(limit)),),
            )
            for artist, sample_title, *_ in cur.fetchall():
                a = str(artist or "").strip()
                t = str(sample_title or "").strip()
                if a:
                    artists.append((a, t))
        finally:
            conn.close()
    except Exception:
        pass
    return artists


def _fetch_seed_similar(
    artist: str,
    title: str,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> tuple[str | None, list[dict[str, Any]]]:
    try:
        with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=6.0) as client:
            sr = client.get(
                f"{YM_API_BASE}/search",
                params={"type": "track", "text": f"{artist} {title}", "page": 0},
            )
            if sr.status_code != 200:
                return None, []
            found = sr.json().get("result", {}).get("tracks", {}).get("results") or []
            if not found:
                return None, []
            seed_id = str(found[0].get("id") or "").split(":", 1)[0]
            if not seed_id:
                return None, []
            sim_r = client.get(f"{YM_API_BASE}/tracks/{seed_id}/similar")
            if sim_r.status_code != 200:
                return f"{artist} — {title}", []
            sim_tracks = sim_r.json().get("result", {}).get("similarTracks") or []
            out: list[dict[str, Any]] = []
            for st in sim_tracks:
                norm = _normalize_ym_track(st, default_album="Моя волна")
                if norm:
                    out.append(norm)
            return f"{artist} — {title}", out
    except Exception:
        return None, []


_TIME_BUCKET_MIX: dict[str, tuple[str, str, str]] = {
    "morning": ("Утренний заряд", "Бодрые треки для старта дня", "morning upbeat indie pop"),
    "day": ("Дневной фокус", "Ровный ритм для дел и учёбы", "focus electronic chill"),
    "evening": ("Вечерний вайб", "Тёплая атмосфера под конец дня", "evening atmospheric indie r&b"),
    "night": ("Ночной вайб", "Тёмные атмосферные треки для ночи", "night drive slowed ambient"),
}


def _current_time_bucket() -> str:
    h = datetime.now().hour
    if 5 <= h <= 11:
        return "morning"
    if 12 <= h <= 17:
        return "day"
    if 18 <= h <= 22:
        return "evening"
    return "night"


def _filter_disliked(
    tracks: list[dict[str, Any]],
    disliked_keys: list[str] | None = None,
    disliked_artists: list[str] | None = None,
) -> list[dict[str, Any]]:
    dk = {str(k).strip() for k in (disliked_keys or []) if str(k).strip()}
    da = {_norm_text(str(a)) for a in (disliked_artists or []) if str(a).strip()}
    if not dk and not da:
        return tracks
    out: list[dict[str, Any]] = []
    for t in tracks:
        if str(t.get("key") or "") in dk:
            continue
        if da:
            primary = _norm_text(str(t.get("artist") or "").split(",")[0])
            if primary and primary in da:
                continue
        out.append(t)
    return out


def get_taste_profile() -> dict[str, Any]:
    time_bucket = _current_time_bucket()
    profile: dict[str, Any] = {
        "seeds": [],
        "top_artists": [],
        "dominant_mode": "Normal",
        "time_bucket": time_bucket,
        "skip_count": 0,
        "repeat_count": 0,
        "total_plays": 0,
    }
    try:
        if not Path(DB_PATH).exists():
            return profile
        conn = sqlite3.connect(str(DB_PATH), timeout=2.0)
        try:
            # Aggregate play_history stats per track with 14-day half-life time decay & time-of-day affinity
            ph_rows = conn.execute(
                """
                SELECT
                    ph.track_id,
                    ph.seconds_listened,
                    ph.effect_mode,
                    ph.was_repeated,
                    ph.played_at,
                    COALESCE(t.duration, 0) AS duration
                FROM play_history ph
                LEFT JOIN tracks t ON t.id = ph.track_id
                """
            ).fetchall()

            track_scores: dict[int, float] = {}
            time_track_scores: dict[int, float] = {}
            mode_seconds: dict[str, float] = {}
            skip_count = 0
            repeat_count = 0
            now_dt = time.time()

            def _bucket_from_hour(hour: int) -> str:
                if 6 <= hour < 12:
                    return "morning"
                if 12 <= hour < 18:
                    return "day"
                if 18 <= hour < 23:
                    return "evening"
                return "night"

            for tid, sec_raw, mode_raw, was_rep, played_at_raw, dur_raw in ph_rows:
                sec = float(sec_raw or 0.0)
                dur = float(dur_raw or 0.0)
                mode = str(mode_raw or "Normal").strip() or "Normal"

                decay = 1.0
                same_bucket = False
                if played_at_raw:
                    try:
                        from datetime import datetime, timezone
                        p_str = str(played_at_raw).strip().replace("Z", "+00:00")
                        p_dt = datetime.fromisoformat(p_str)
                        if p_dt.tzinfo is None:
                            p_dt = p_dt.replace(tzinfo=timezone.utc)
                        age_days = max(0.0, (now_dt - p_dt.timestamp()) / 86400.0)
                        decay = max(0.18, 0.5 ** (age_days / 14.0))
                        local_hour = p_dt.astimezone().hour
                        same_bucket = _bucket_from_hour(local_hour) == time_bucket
                    except Exception:
                        decay = 1.0

                mode_seconds[mode] = mode_seconds.get(mode, 0.0) + max(0.0, sec) * decay

                delta = 0.0
                if (dur > 0 and sec >= 0.75 * dur) or sec >= 90.0:
                    delta += 4.0
                elif sec >= 25.0:
                    delta += 1.5
                elif dur >= 60.0 and sec < 18.0:
                    delta -= 2.0
                    skip_count += 1

                if int(was_rep or 0) == 1:
                    delta += 5.0
                    repeat_count += 1

                t_id = int(tid)
                weighted = delta * decay * (1.35 if same_bucket else 1.0)
                track_scores[t_id] = track_scores.get(t_id, 0.0) + weighted
                if same_bucket and delta > 0:
                    time_track_scores[t_id] = time_track_scores.get(t_id, 0.0) + delta * decay

            total_mode_sec = sum(mode_seconds.values())
            dominant_mode = "Normal"
            if total_mode_sec > 0:
                best_non_normal = max(
                    ((m, s) for m, s in mode_seconds.items() if m in ("Slowed + Reverb", "Nightcore")),
                    key=lambda x: x[1],
                    default=("Normal", 0.0),
                )
                if best_non_normal[1] >= 0.25 * total_mode_sec:
                    dominant_mode = best_non_normal[0]

            tracks_rows = conn.execute(
                """
                SELECT id, artist, title, is_favorite
                FROM tracks
                WHERE artist IS NOT NULL AND title IS NOT NULL
                  AND trim(artist) != ''
                  AND lower(trim(artist)) != 'unknown artist'
                ORDER BY is_favorite DESC, created_at DESC
                LIMIT 200
                """
            ).fetchall()

            scored_tracks: list[tuple[float, str, str]] = []
            artist_scores: dict[str, tuple[float, str, str]] = {}
            time_artist_scores: dict[str, tuple[float, str, str]] = {}
            for tid, artist_raw, title_raw, is_fav in tracks_rows:
                a = str(artist_raw or "").strip()
                ti = str(title_raw or "").strip()
                if not a or not ti:
                    continue
                t_id = int(tid)
                sc = track_scores.get(t_id, 0.0) + (6.0 if int(is_fav or 0) else 0.0)
                scored_tracks.append((sc, a, ti))
                akey = _norm_text(a)
                prev = artist_scores.get(akey)
                if prev:
                    best_ti = ti if sc >= prev[0] else prev[2]
                    artist_scores[akey] = (prev[0] + max(0.2, sc), prev[1], best_ti)
                else:
                    artist_scores[akey] = (max(0.2, sc), a, ti)
                tsc = time_track_scores.get(t_id, 0.0)
                if tsc > 0:
                    tp = time_artist_scores.get(akey)
                    if tp:
                        time_artist_scores[akey] = (tp[0] + tsc, tp[1], ti if tsc >= tp[0] else tp[2])
                    else:
                        time_artist_scores[akey] = (tsc, a, ti)

            scored_tracks.sort(key=lambda x: x[0], reverse=True)
            pos_seeds = [[a, ti] for sc, a, ti in scored_tracks if sc > 0][:6]
            if not pos_seeds:
                pos_seeds = [[a, ti] for _, a, ti in scored_tracks[:6]]

            top_artists_sorted = sorted(artist_scores.values(), key=lambda x: x[0], reverse=True)
            top_artists = [[a, ti] for _, a, ti in top_artists_sorted[:6]]
            time_artists_sorted = sorted(time_artist_scores.values(), key=lambda x: x[0], reverse=True)
            time_bucket_artists = [[a, ti] for _, a, ti in time_artists_sorted[:4]]

            profile.update({
                "seeds": pos_seeds,
                "top_artists": top_artists,
                "time_bucket_artists": time_bucket_artists,
                "dominant_mode": dominant_mode,
                "skip_count": skip_count,
                "repeat_count": repeat_count,
                "total_plays": len(ph_rows),
            })
        finally:
            conn.close()
    except Exception:
        pass
    return profile


def get_recommendations(
    mood: str | None = None,
    limit: int = 24,
    proxy: str | None = None,
    yandex_token: str | None = None,
    force_refresh: bool = False,
    seeds: list[list[str]] | None = None,
    disliked_keys: list[str] | None = None,
    disliked_artists: list[str] | None = None,
) -> dict[str, Any]:
    safe_limit = max(6, min(40, int(limit or 24)))
    mood_key = (mood or "personal").strip().lower()
    now = time.time()
    has_overrides = bool(seeds or disliked_keys or disliked_artists)

    if not force_refresh and not has_overrides:
        with _CACHE_LOCK:
            cached = _WAVE_CACHE.get(mood_key)
            if cached and (now - cached[0]) < _WAVE_TTL_SEC:
                payload = cached[1]
                tracks_copy = _mark_in_library([dict(x) for x in payload["tracks"][:safe_limit]])
                return {
                    "tracks": tracks_copy,
                    "based_on": list(payload["based_on"]),
                    "mood": mood_key,
                }

    if mood_key in MOOD_QUERIES:
        label, query = MOOD_QUERIES[mood_key]
        tracks = search_discover(query, source="yandex", limit=safe_limit + 10, proxy=proxy, yandex_token=yandex_token)
        tracks = _filter_disliked(tracks, disliked_keys, disliked_artists)
        random.shuffle(tracks)
        result = {"tracks": tracks[:safe_limit], "based_on": [label], "mood": mood_key}
        if tracks and not has_overrides:
            with _CACHE_LOCK:
                _WAVE_CACHE[mood_key] = (now, {"tracks": [dict(x) for x in tracks], "based_on": [label]})
        return result

    # Personalized «Моя волна» — parallelize seed lookups using taste profile
    seed_pairs: list[tuple[str, str]] = []
    if seeds:
        for s in seeds[:4]:
            if len(s) >= 2 and s[0] and s[1]:
                seed_pairs.append((str(s[0]), str(s[1])))
    if not seed_pairs:
        taste = get_taste_profile()
        seed_pairs = [(str(s[0]), str(s[1])) for s in taste.get("seeds", [])[:4] if len(s) >= 2]
    if not seed_pairs:
        seed_pairs = _get_user_seed_tracks(limit=3)

    collected: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    based_on: list[str] = []

    if seed_pairs:
        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [
                pool.submit(_fetch_seed_similar, artist, title, proxy, yandex_token)
                for artist, title in seed_pairs[:3]
            ]
            for fut in as_completed(futures):
                try:
                    label, sim_list = fut.result()
                except Exception:
                    continue
                if label:
                    based_on.append(label)
                for norm in sim_list:
                    if norm["key"] not in seen_keys:
                        seen_keys.add(norm["key"])
                        collected.append(norm)

    if len(collected) < safe_limit:
        chart = get_charts(region="ru", limit=30, proxy=proxy)
        for item in chart:
            if item["key"] not in seen_keys:
                seen_keys.add(item["key"])
                collected.append(item)
            if len(collected) >= safe_limit + 10:
                break
        if not based_on:
            based_on = ["Топ чарт РФ"]

    collected = _filter_disliked(collected, disliked_keys, disliked_artists)
    random.shuffle(collected)
    marked = _mark_in_library(collected)
    if marked and not has_overrides:
        with _CACHE_LOCK:
            _WAVE_CACHE[mood_key] = (now, {"tracks": [dict(x) for x in marked], "based_on": based_on[:3]})
    return {
        "tracks": marked[:safe_limit],
        "based_on": based_on[:3],
        "mood": "personal",
    }


def _collect_covers_and_meta(tracks: list[dict[str, Any]]) -> tuple[list[str], float, str]:
    covers: list[str] = []
    seen_cov: set[str] = set()
    total_dur = 0.0
    artists: list[str] = []
    seen_art: set[str] = set()
    for t in tracks:
        cov = t.get("cover_url")
        if isinstance(cov, str) and cov.startswith("http") and cov not in seen_cov:
            seen_cov.add(cov)
            if len(covers) < 4:
                covers.append(cov)
        total_dur += float(t.get("duration") or 0.0)
        art = str(t.get("artist") or "").split(",")[0].strip()
        if art and art.lower() not in seen_art and art.lower() != "unknown artist":
            seen_art.add(art.lower())
            if len(artists) < 3:
                artists.append(art)
    subtitle = ", ".join(artists) + (" и др." if len(tracks) > len(artists) and artists else "")
    return covers, round(total_dur, 1), subtitle


def _build_playlist_obj(
    *,
    pid: str,
    title: str,
    tag: str,
    kind: str,
    tracks: list[dict[str, Any]],
    subtitle_override: str | None = None,
    source_url: str | None = None,
    owner_uid: str | None = None,
    playlist_kind: str | None = None,
) -> dict[str, Any]:
    covers, total_dur, auto_sub = _collect_covers_and_meta(tracks)
    return {
        "id": pid,
        "title": title,
        "subtitle": subtitle_override or auto_sub or f"{len(tracks)} треков",
        "tag": tag,
        "kind": kind,
        "covers": covers,
        "track_count": len(tracks),
        "total_duration": total_dur,
        "source_url": source_url,
        "owner_uid": owner_uid,
        "playlist_kind": playlist_kind,
        "tracks": tracks,
    }


def _normalize_deezer_track(row: dict[str, Any], default_album: str = "Single") -> dict[str, Any] | None:
    if not isinstance(row, dict):
        return None
    title = str(row.get("title") or "").strip()
    artist_obj = row.get("artist")
    artist = str((artist_obj.get("name") if isinstance(artist_obj, dict) else artist_obj) or "").strip()
    if not title or not artist:
        return None
    album_obj = row.get("album") if isinstance(row.get("album"), dict) else {}
    cover = album_obj.get("cover_xl") or album_obj.get("cover_big") or album_obj.get("cover_medium")
    tid = str(row.get("id") or "")
    return {
        "key": _make_track_key("deezer", artist, title, tid or None),
        "title": title,
        "artist": artist,
        "album": str(album_obj.get("title") or default_album).strip(),
        "duration": float(row.get("duration") or 0.0),
        "cover_url": cover if isinstance(cover, str) and cover.startswith("http") else None,
        "source": "deezer",
        "ym_id": None,
        "download_url": f"ytsearch1:{artist} - {title} audio",
        "stream_query": f"{artist} - {title}",
        "bpm": float(row.get("bpm") or 0.0),
        "rank": int(row.get("rank") or 0),
        "in_library": False,
    }


def _order_by_bpm_flow(tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Arrange tracks into a smooth warm-up -> peak -> chill BPM arc without repeating artists."""
    if len(tracks) < 5:
        return tracks
    with_bpm = [t for t in tracks if float(t.get("bpm") or 0.0) > 40.0]
    if len(with_bpm) < max(4, int(len(tracks) * 0.4)):
        return tracks
    sorted_t = sorted(tracks, key=lambda t: float(t.get("bpm") or 105.0))
    # Build gentle arc: even indices ascend (warm-up -> peak), odd indices descend (peak -> chill)
    up = sorted_t[::2]
    down = list(reversed(sorted_t[1::2]))
    arc = up + down
    # Softly avoid consecutive identical artist
    out: list[dict[str, Any]] = []
    pool = list(arc)
    while pool:
        last_a = str(out[-1].get("artist") or "").split(",")[0].strip().lower() if out else ""
        pick_idx = 0
        for i, cand in enumerate(pool):
            ca = str(cand.get("artist") or "").split(",")[0].strip().lower()
            if ca != last_a:
                pick_idx = i
                break
        out.append(pool.pop(pick_idx))
    return out


def _cluster_seed_artists(
    artist_pairs: list[tuple[str, str]],
    proxy: str | None = None,
) -> tuple[list[list[tuple[str, str]]], dict[str, dict[str, Any]], set[str]]:
    """Cluster user's seed artists by Deezer related-artist graph overlap.

    Returns:
      - clusters: up to 3 cohesive taste clusters of (artist, sample_title)
      - related_meta: map of related_artist_id -> {"id", "name", "nb_fan", "seed_hits"}
      - seed_ids: set of resolved Deezer artist IDs for the seed artists
    """
    clean_pairs = [(a, t) for a, t in artist_pairs if a and a.strip()][:6]
    if not clean_pairs:
        return [], {}, set()

    def _fetch_one(pair: tuple[str, str]) -> tuple[tuple[str, str], str | None, dict[str, dict[str, Any]]]:
        artist_name = pair[0]
        rel_map: dict[str, dict[str, Any]] = {}
        try:
            with httpx.Client(
                follow_redirects=True,
                timeout=httpx.Timeout(6.0, connect=3.5),
                proxy=(proxy or "").strip() or None,
            ) as client:
                aid = _deezer_find_artist_id(client, artist_name)
                if not aid:
                    return pair, None, {}
                rel_r = client.get(f"https://api.deezer.com/artist/{aid}/related", params={"limit": 15})
                if rel_r.status_code == 200:
                    for rel in rel_r.json().get("data") or []:
                        rid = str(rel.get("id") or "").strip()
                        if rid:
                            rel_map[rid] = {
                                "id": rid,
                                "name": str(rel.get("name") or "").strip(),
                                "nb_fan": int(rel.get("nb_fan") or 0),
                            }
                return pair, aid, rel_map
        except Exception:
            return pair, None, {}

    fetched: list[tuple[tuple[str, str], str | None, dict[str, dict[str, Any]]]] = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        fetched = list(pool.map(_fetch_one, clean_pairs))

    seed_ids: set[str] = set()
    rel_sets: list[set[str]] = []
    aid_list: list[str | None] = []
    related_meta: dict[str, dict[str, Any]] = {}

    for _, aid, rel_map in fetched:
        aid_list.append(aid)
        if aid:
            seed_ids.add(aid)
        rel_sets.append(set(rel_map.keys()))
        for rid, info in rel_map.items():
            prev = related_meta.get(rid)
            if prev:
                prev["seed_hits"] += 1
                prev["nb_fan"] = max(prev["nb_fan"], info["nb_fan"])
            else:
                related_meta[rid] = {**info, "seed_hits": 1}

    # Union-find clustering: merge if direct related OR >= 2 shared related artists
    n = len(fetched)
    parent = list(range(n))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(a: int, b: int) -> None:
        ra, rb = _find(a), _find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(n):
        for j in range(i + 1, n):
            direct = (
                (aid_list[i] and aid_list[i] in rel_sets[j])
                or (aid_list[j] and aid_list[j] in rel_sets[i])
            )
            shared = len(rel_sets[i] & rel_sets[j])
            if direct or shared >= 2:
                _union(i, j)

    groups: dict[int, list[tuple[str, str]]] = {}
    for i in range(n):
        root = _find(i)
        groups.setdefault(root, []).append(fetched[i][0])

    # Preserve input importance order across clusters
    ordered_clusters = list(groups.values())
    return ordered_clusters[:3], related_meta, seed_ids


def _deezer_hidden_gems(
    related_meta: dict[str, dict[str, Any]],
    seed_ids: set[str],
    limit: int = 20,
    proxy: str | None = None,
    exclude_keys: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Find underrated / niche related artists (SoundCloud-style Hidden Gems)."""
    niche = [
        info
        for rid, info in related_meta.items()
        if rid not in seed_ids and 300 <= int(info.get("nb_fan") or 0) <= 120_000
    ]
    if len(niche) < 4:
        niche = [
            info
            for rid, info in related_meta.items()
            if rid not in seed_ids and int(info.get("nb_fan") or 0) <= 250_000
        ]
    if not niche:
        return []
    # Prioritize artists connected to multiple user seeds, then smaller fanbases
    niche.sort(key=lambda info: (-int(info.get("seed_hits") or 0), int(info.get("nb_fan") or 0)))
    chosen = niche[:10]

    raw_tracks: list[dict[str, Any]] = []
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(6.5, connect=3.5),
            proxy=(proxy or "").strip() or None,
        ) as client:
            for info in chosen:
                rid = info["id"]
                tr_r = client.get(f"https://api.deezer.com/artist/{rid}/top", params={"limit": 5})
                if tr_r.status_code != 200:
                    continue
                rows = tr_r.json().get("data") or []
                # Prefer less-mainstream tracks (lower rank) when available
                rows_sorted = sorted(rows, key=lambda r: int(r.get("rank") or 0))
                for row in rows_sorted[:4]:
                    norm = _normalize_deezer_track(row, default_album="Hidden Gems")
                    if norm:
                        raw_tracks.append(norm)
    except Exception:
        pass

    diverse = _interleave_diverse(
        raw_tracks,
        max_per_artist=2,
        limit=limit,
        exclude_keys=exclude_keys,
    )
    return _order_by_bpm_flow(diverse)


def _build_cluster_mix(
    cluster_pairs: list[tuple[str, str]],
    idx: int,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any] | None:
    if not cluster_pairs:
        return None
    if len(cluster_pairs) == 1:
        a, t = cluster_pairs[0]
        pl = _build_artist_mix(a, t, idx, proxy=proxy, yandex_token=yandex_token)
        if pl and pl.get("tracks"):
            pl["tracks"] = _order_by_bpm_flow(pl["tracks"])
        return pl

    pool_tracks: list[dict[str, Any]] = []
    for artist, sample_title in cluster_pairs[:3]:
        try:
            pool_tracks.extend(_deezer_artist_radio(artist, limit=18, proxy=proxy))
        except Exception:
            pass
        try:
            sub = _build_artist_mix(artist, sample_title, idx, proxy=proxy, yandex_token=yandex_token)
            if sub and sub.get("tracks"):
                pool_tracks.extend(sub["tracks"][:10])
        except Exception:
            pass

    combined = _interleave_diverse(pool_tracks, max_per_artist=2, limit=22)
    if len(combined) < 4:
        return None
    combined = _order_by_bpm_flow(combined)
    lead_names = [a for a, _ in cluster_pairs[:2]]
    title_label = " & ".join(lead_names)
    return _build_playlist_obj(
        pid=f"mix-artist-{idx}",
        title=f"Daily Mix #{idx} • {title_label}",
        tag="Daily Mix",
        kind="mix",
        tracks=combined,
    )


def _interleave_diverse(
    tracks: list[dict[str, Any]],
    *,
    max_per_artist: int = 2,
    limit: int = 22,
    exclude_keys: set[str] | None = None,
) -> list[dict[str, Any]]:
    excl = exclude_keys or set()
    seen_keys: set[str] = set()
    seen_sig: set[str] = set()
    buckets: dict[str, list[dict[str, Any]]] = {}
    bucket_order: list[str] = []

    for t in tracks:
        if not isinstance(t, dict):
            continue
        k = str(t.get("key") or "")
        artist = str(t.get("artist") or "").strip()
        title = str(t.get("title") or "").strip()
        if not k or not title or k in excl or k in seen_keys:
            continue
        a_norm = artist.split(",")[0].strip().lower().replace("ё", "е")
        sig = f"{a_norm}|{title.lower().replace('ё', 'е')}"
        if sig in seen_sig:
            continue
        seen_keys.add(k)
        seen_sig.add(sig)
        if a_norm not in buckets:
            buckets[a_norm] = []
            bucket_order.append(a_norm)
        if len(buckets[a_norm]) < max_per_artist:
            buckets[a_norm].append(t)

    out: list[dict[str, Any]] = []
    round_idx = 0
    while len(out) < limit:
        added = False
        for a_norm in bucket_order:
            b = buckets[a_norm]
            if round_idx < len(b):
                out.append(b[round_idx])
                added = True
                if len(out) >= limit:
                    break
        if not added:
            break
        round_idx += 1
    return out


def _deezer_find_artist_id(client: httpx.Client, artist: str) -> str | None:
    clean = (artist or "").split(",")[0].strip()
    if not clean:
        return None
    r = client.get("https://api.deezer.com/search/artist", params={"q": clean, "limit": 6})
    if r.status_code != 200:
        return None
    rows = r.json().get("data") or []
    if not rows:
        return None
    target_low = clean.lower().replace("ё", "е")
    exact = [a for a in rows if str(a.get("name") or "").strip().lower().replace("ё", "е") == target_low]
    pool = exact if exact else rows
    best = max(pool, key=lambda a: int(a.get("nb_fan") or 0))
    aid = str(best.get("id") or "").strip()
    return aid or None


def _deezer_artist_radio(
    artist: str,
    limit: int = 28,
    proxy: str | None = None,
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(6.5, connect=3.5),
            proxy=(proxy or "").strip() or None,
        ) as client:
            aid = _deezer_find_artist_id(client, artist)
            if not aid:
                return []
            # 1) Seed artist top 5 tracks
            top_r = client.get(f"https://api.deezer.com/artist/{aid}/top", params={"limit": 5})
            if top_r.status_code == 200:
                for row in top_r.json().get("data") or []:
                    norm = _normalize_deezer_track(row, default_album=f"Микс • {artist}")
                    if norm:
                        out.append(norm)
            # 2) Deezer collaborative-filtering Artist Radio
            rad_r = client.get(f"https://api.deezer.com/artist/{aid}/radio", params={"limit": 30})
            if rad_r.status_code == 200:
                for row in rad_r.json().get("data") or []:
                    norm = _normalize_deezer_track(row, default_album=f"Микс • {artist}")
                    if norm:
                        out.append(norm)
            # 3) If radio is sparse, supplement from /related artists' top tracks
            if len(out) < 16:
                rel_r = client.get(f"https://api.deezer.com/artist/{aid}/related", params={"limit": 6})
                if rel_r.status_code == 200:
                    for rel in (rel_r.json().get("data") or [])[:5]:
                        rid = str(rel.get("id") or "")
                        if not rid:
                            continue
                        rt = client.get(f"https://api.deezer.com/artist/{rid}/top", params={"limit": 4})
                        if rt.status_code == 200:
                            for row in rt.json().get("data") or []:
                                norm = _normalize_deezer_track(row, default_album=f"Микс • {artist}")
                                if norm:
                                    out.append(norm)
    except Exception:
        return out
    return out[:limit + 12]


def _deezer_related_discovery(
    artists: list[str],
    limit: int = 26,
    proxy: str | None = None,
    exclude_keys: set[str] | None = None,
) -> list[dict[str, Any]]:
    clean_seeds = [a.split(",")[0].strip() for a in artists if a and a.strip()][:4]
    if not clean_seeds:
        return []
    rel_scores: dict[str, tuple[int, int, str]] = {}  # id -> (overlap_count, nb_fan, name)
    seed_ids: set[str] = set()
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(6.5, connect=3.5),
            proxy=(proxy or "").strip() or None,
        ) as client:
            for seed_a in clean_seeds:
                aid = _deezer_find_artist_id(client, seed_a)
                if not aid:
                    continue
                seed_ids.add(aid)
                rel_r = client.get(f"https://api.deezer.com/artist/{aid}/related", params={"limit": 10})
                if rel_r.status_code != 200:
                    continue
                for rel in rel_r.json().get("data") or []:
                    rid = str(rel.get("id") or "").strip()
                    if not rid or rid in seed_ids:
                        continue
                    prev = rel_scores.get(rid)
                    fans = int(rel.get("nb_fan") or 0)
                    rname = str(rel.get("name") or "")
                    if prev:
                        rel_scores[rid] = (prev[0] + 1, max(prev[1], fans), prev[2] or rname)
                    else:
                        rel_scores[rid] = (1, fans, rname)

            ranked = sorted(
                ((rid, cnt, fans) for rid, (cnt, fans, _) in rel_scores.items() if rid not in seed_ids),
                key=lambda x: (x[1], x[2]),
                reverse=True,
            )[:8]
            raw_tracks: list[dict[str, Any]] = []
            for rid, _, _ in ranked:
                tr_r = client.get(f"https://api.deezer.com/artist/{rid}/top", params={"limit": 4})
                if tr_r.status_code == 200:
                    for row in tr_r.json().get("data") or []:
                        norm = _normalize_deezer_track(row, default_album="Открытия недели")
                        if norm:
                            raw_tracks.append(norm)
            return _interleave_diverse(
                raw_tracks,
                max_per_artist=2,
                limit=limit,
                exclude_keys=exclude_keys,
            )
    except Exception:
        return []


def _build_artist_mix(
    artist: str,
    sample_title: str,
    idx: int,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any] | None:
    pool_tracks: list[dict[str, Any]] = []
    try:
        # 1) Deezer Artist Radio (Spotify Daily Mix style: seed + similar artists)
        dz_radio = _deezer_artist_radio(artist, limit=30, proxy=proxy)
        pool_tracks.extend(dz_radio)
    except Exception:
        pass

    try:
        # 2) Yandex artist tracks + similar tracks (crucial for CIS/Russian artists)
        artist_tracks: list[dict[str, Any]] = []
        similar_tracks: list[dict[str, Any]] = []
        with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=6.0) as client:
            ar = client.get(f"{YM_API_BASE}/search", params={"type": "artist", "text": artist, "page": 0})
            if ar.status_code == 200:
                a_results = ar.json().get("result", {}).get("artists", {}).get("results") or []
                if a_results:
                    aid = str(a_results[0].get("id") or "")
                    if aid:
                        tr_r = client.get(f"{YM_API_BASE}/artists/{aid}/tracks", params={"page-size": 6})
                        if tr_r.status_code == 200:
                            for raw in tr_r.json().get("result", {}).get("tracks") or []:
                                norm = _normalize_ym_track(raw, default_album=f"Микс • {artist}")
                                if norm:
                                    artist_tracks.append(norm)

            query_text = f"{artist} {sample_title}".strip()
            sr = client.get(f"{YM_API_BASE}/search", params={"type": "track", "text": query_text, "page": 0})
            if sr.status_code == 200:
                t_results = sr.json().get("result", {}).get("tracks", {}).get("results") or []
                if t_results:
                    tid = str(t_results[0].get("id") or "").split(":", 1)[0]
                    if tid:
                        sim_r = client.get(f"{YM_API_BASE}/tracks/{tid}/similar")
                        if sim_r.status_code == 200:
                            for raw in sim_r.json().get("result", {}).get("similarTracks") or []:
                                norm = _normalize_ym_track(raw, default_album=f"Микс • {artist}")
                                if norm:
                                    similar_tracks.append(norm)

        pool_tracks.extend(similar_tracks)
        pool_tracks.extend(artist_tracks)
    except Exception:
        pass

    combined = _interleave_diverse(pool_tracks, max_per_artist=3, limit=22)
    if len(combined) < 4:
        try:
            dz_fallback = _search_deezer(artist, limit=20, proxy=proxy)
            combined = _interleave_diverse(dz_fallback, max_per_artist=3, limit=22)
        except Exception:
            pass

    if len(combined) < 4:
        return None
    return _build_playlist_obj(
        pid=f"mix-artist-{idx}",
        title=f"Daily Mix #{idx} • {artist}",
        tag="Daily Mix",
        kind="mix",
        tracks=combined,
    )


def _build_mood_mix(
    mix_id: str,
    title: str,
    subtitle: str,
    tag: str,
    query: str,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any] | None:
    tracks: list[dict[str, Any]] = []
    try:
        tracks = _search_yandex(query, limit=20, proxy=proxy, yandex_token=yandex_token)
    except Exception:
        tracks = []
    if len(tracks) < 4:
        try:
            tracks = _search_deezer(query, limit=20, proxy=proxy)
        except Exception:
            tracks = []
    if len(tracks) < 4:
        return None
    return _build_playlist_obj(
        pid=mix_id,
        title=title,
        subtitle_override=subtitle,
        tag=tag,
        kind="mood",
        tracks=tracks,
    )


def get_recommended_playlists(
    proxy: str | None = None,
    yandex_token: str | None = None,
    force_refresh: bool = False,
    top_artists: list[list[str]] | None = None,
    seeds: list[list[str]] | None = None,
    dominant_mode: str | None = None,
    time_bucket: str | None = None,
    disliked_keys: list[str] | None = None,
    disliked_artists: list[str] | None = None,
) -> list[dict[str, Any]]:
    global _MIXES_CACHE
    now = time.time()
    lib_keys = _get_library_keys()
    has_overrides = bool(
        top_artists or seeds or dominant_mode or time_bucket or disliked_keys or disliked_artists
    )

    if not force_refresh and not has_overrides:
        with _CACHE_LOCK:
            if _MIXES_CACHE and (now - _MIXES_CACHE[0]) < _MIXES_TTL_SEC:
                out: list[dict[str, Any]] = []
                for pl in _MIXES_CACHE[1]:
                    tracks_copy = _mark_in_library([dict(t) for t in (pl.get("tracks") or [])], lib_keys)
                    out.append({**pl, "tracks": tracks_copy})
                return out

    local_taste = get_taste_profile() if not has_overrides else {}
    artist_pairs: list[tuple[str, str]] = []
    if top_artists:
        for p in top_artists[:6]:
            if len(p) >= 2 and p[0]:
                artist_pairs.append((str(p[0]), str(p[1] or "")))
    if not artist_pairs:
        for p in (local_taste.get("top_artists") or [])[:6]:
            if len(p) >= 2 and p[0]:
                artist_pairs.append((str(p[0]), str(p[1] or "")))
    if not artist_pairs:
        artist_pairs = _get_user_top_artists(limit=6)

    eff_mode = (dominant_mode or local_taste.get("dominant_mode") or "Normal").strip()
    eff_bucket = (time_bucket or local_taste.get("time_bucket") or _current_time_bucket()).strip()
    results_map: dict[str, dict[str, Any]] = {}

    # Cluster user's top artists by Deezer related-artist graph (Spotify Daily Mix style)
    # Also prefetches related_meta reused by Discover Weekly & Hidden Gems (zero extra API calls)
    clusters, related_meta, seed_ids = _cluster_seed_artists(artist_pairs, proxy=proxy)
    if not clusters and artist_pairs:
        clusters = [[p] for p in artist_pairs[:3]]

    def _task_discovery() -> dict[str, Any] | None:
        seed_artists = [a for a, _ in artist_pairs[:4]]
        fresh: list[dict[str, Any]] = []
        # 1) Collaborative related-artist intersection (Spotify Discover Weekly style)
        related = _deezer_related_discovery(
            seed_artists,
            limit=24,
            proxy=proxy,
            exclude_keys=lib_keys | set(disliked_keys or []),
        )
        fresh.extend(related)
        # 2) Yandex personal wave for CIS discovery
        try:
            wave = get_recommendations(
                mood="personal",
                limit=26,
                proxy=proxy,
                yandex_token=yandex_token,
                seeds=seeds,
                disliked_keys=disliked_keys,
                disliked_artists=disliked_artists,
            )
            fresh.extend(t for t in (wave.get("tracks") or []) if not t.get("in_library"))
        except Exception:
            pass
        if len(fresh) < 8:
            try:
                fresh.extend(
                    c
                    for c in _filter_disliked(
                        get_charts(region="ru", limit=30, proxy=proxy),
                        disliked_keys,
                        disliked_artists,
                    )
                    if not c.get("in_library")
                )
            except Exception:
                pass
        diverse = _order_by_bpm_flow(
            _interleave_diverse(
                _filter_disliked(fresh, disliked_keys, disliked_artists),
                max_per_artist=2,
                limit=22,
                exclude_keys=lib_keys,
            )
        )
        if len(diverse) < 4:
            return None
        return _build_playlist_obj(
            pid="mix-discovery",
            title="Открытия недели",
            subtitle_override="Новые похожие артисты, которых ещё нет в медиатеке",
            tag="Discover Weekly",
            kind="mix",
            tracks=diverse,
        )

    def _task_hidden_gems() -> dict[str, Any] | None:
        gems = _deezer_hidden_gems(
            related_meta,
            seed_ids,
            limit=20,
            proxy=proxy,
            exclude_keys=lib_keys | set(disliked_keys or []),
        )
        gems = _filter_disliked(gems, disliked_keys, disliked_artists)
        if len(gems) < 4:
            return None
        return _build_playlist_obj(
            pid="mix-hidden-gems",
            title="Hidden Gems • Андеграунд",
            subtitle_override="Редкие треки и локальные артисты под твой вкус",
            tag="Андеграунд",
            kind="mix",
            tracks=gems,
        )

    def _task_soundcloud_station() -> dict[str, Any] | None:
        anchor = artist_pairs[0][0] if artist_pairs else "indie electronic"
        mode_tag = (
            "slowed" if eff_mode == "Slowed + Reverb"
            else "nightcore" if eff_mode == "Nightcore"
            else "chill"
        )
        raw: list[dict[str, Any]] = []
        for q in (f"{anchor} {mode_tag}", f"{anchor} remix"):
            try:
                raw.extend(_search_deezer(q, limit=18, proxy=proxy))
            except Exception:
                continue
        if len(raw) < 8:
            raw.extend(_deezer_artist_radio(anchor, limit=20, proxy=proxy))
        diverse = _interleave_diverse(
            _filter_disliked(raw, disliked_keys, disliked_artists),
            max_per_artist=2,
            limit=20,
        )
        if len(diverse) < 4:
            return None
        return _build_playlist_obj(
            pid="mix-soundcloud-vibe",
            title="Свежее по вкусу",
            subtitle_override=f"SoundCloud-вайб на основе {anchor}",
            tag="Станция",
            kind="mix",
            tracks=diverse,
        )

    def _task_chart(region: str, pid: str, title: str, subtitle: str) -> dict[str, Any] | None:
        tr = _filter_disliked(get_charts(region=region, limit=30, proxy=proxy), disliked_keys, disliked_artists)
        if len(tr) < 4:
            return None
        return _build_playlist_obj(
            pid=pid,
            title=title,
            subtitle_override=subtitle,
            tag="Чарт",
            kind="chart",
            tracks=tr,
        )

    with ThreadPoolExecutor(max_workers=7) as pool:
        futs: dict[Any, str] = {}
        for idx, cluster_pairs in enumerate(clusters, start=1):
            key = f"01_artist_{idx}"
            futs[pool.submit(_build_cluster_mix, cluster_pairs, idx, proxy, yandex_token)] = key
        futs[pool.submit(_task_discovery)] = "02_discovery"
        futs[pool.submit(_task_hidden_gems)] = "02_hidden"
        futs[pool.submit(_task_soundcloud_station)] = "02_station"

        if eff_bucket in _TIME_BUCKET_MIX:
            tb_title, tb_sub, tb_query = _TIME_BUCKET_MIX[eff_bucket]
            futs[
                pool.submit(
                    _build_mood_mix,
                    f"mix-time-{eff_bucket}",
                    tb_title,
                    tb_sub,
                    "По времени",
                    tb_query,
                    proxy,
                    yandex_token,
                )
            ] = "02_time"

        if eff_mode == "Slowed + Reverb":
            futs[
                pool.submit(
                    _build_mood_mix,
                    "mix-mode-slowed",
                    "Твой вайб • Slowed + Reverb",
                    "Ты часто слушаешь замедленные треки",
                    "Твой режим",
                    "slowed reverb atmospheric",
                    proxy,
                    yandex_token,
                )
            ] = "02_mode"
        elif eff_mode == "Nightcore":
            futs[
                pool.submit(
                    _build_mood_mix,
                    "mix-mode-nightcore",
                    "Твой вайб • Nightcore",
                    "Подборка под твой любимый быстрый режим",
                    "Твой режим",
                    "nightcore remix energetic",
                    proxy,
                    yandex_token,
                )
            ] = "02_mode"

        futs[
            pool.submit(
                _build_mood_mix,
                "mix-slowed-lofi",
                "Ночной Slowed & Lo-Fi",
                "Атмосферные замедленные треки и chill-биты",
                "Вайб",
                "lofi slowed chill",
                proxy,
                yandex_token,
            )
        ] = "03_slowed"
        futs[
            pool.submit(
                _build_mood_mix,
                "mix-phonk-energy",
                "Phonk & Энергия",
                "Мощный драйв для игр, зала и ночи",
                "Вайб",
                "phonk drift",
                proxy,
                yandex_token,
            )
        ] = "04_phonk"
        futs[pool.submit(_task_chart, "ru", "mix-chart-ru", "Топ-30 РФ", "Главные хиты чарта России прямо сейчас")] = "05_chart_ru"
        futs[pool.submit(_task_chart, "global", "mix-chart-global", "Global Trending", "Самые популярные треки мира (Deezer)")] = "06_chart_global"

        for fut in as_completed(futs):
            slot = futs[fut]
            try:
                pl = fut.result()
                if pl:
                    filtered = _filter_disliked(pl.get("tracks") or [], disliked_keys, disliked_artists)
                    if len(filtered) >= 4:
                        pl["tracks"] = filtered
                        pl["track_count"] = len(filtered)
                        results_map[slot] = pl
            except Exception:
                continue

    ordered = [results_map[k] for k in sorted(results_map.keys())]
    used_personal_keys: set[str] = set()
    for pl in ordered:
        raw_tr = pl.get("tracks") or []
        if pl.get("kind") == "mix" and raw_tr:
            deduped = [t for t in raw_tr if t.get("key") not in used_personal_keys]
            if len(deduped) >= 8:
                raw_tr = deduped
            used_personal_keys.update(str(t.get("key") or "") for t in raw_tr if t.get("key"))
        pl["tracks"] = _mark_in_library(raw_tr, lib_keys)
        pl["track_count"] = len(pl["tracks"])

    if ordered and not has_overrides:
        with _CACHE_LOCK:
            _MIXES_CACHE = (now, ordered)
    return ordered


_REFRESH_QUERY_VARIANTS: dict[str, list[str]] = {
    "mix-slowed-lofi": [
        "lofi slowed chill",
        "slowed reverb lofi beats",
        "chillwave ambient slowed",
        "night lofi hip hop",
    ],
    "mix-phonk-energy": [
        "phonk drift",
        "brazilian phonk bass",
        "aggressive phonk gym",
        "memphis phonk mix",
    ],
    "mix-mode-slowed": [
        "slowed reverb atmospheric",
        "slowed down reverb hits",
        "dreamy slowed reverb",
        "dark slowed reverb",
    ],
    "mix-mode-nightcore": [
        "nightcore remix energetic",
        "nightcore rock pop",
        "nightcore edm sped up",
        "sped up reverb hits",
    ],
    "mix-time-morning": [
        "morning upbeat indie pop",
        "feel good morning hits",
        "energetic pop morning",
    ],
    "mix-time-day": [
        "focus electronic chill",
        "instrumental study beats",
        "deep focus ambient",
    ],
    "mix-time-evening": [
        "evening atmospheric indie r&b",
        "sunset chill rnb",
        "melodic evening indie",
    ],
    "mix-time-night": [
        "night drive slowed ambient",
        "late night synthwave",
        "dark atmospheric electronic",
    ],
}


def refresh_single_mix(
    mix_id: str,
    title: str = "",
    tag: str = "Микс",
    kind: str = "mood",
    exclude_keys: list[str] | None = None,
    disliked_keys: list[str] | None = None,
    disliked_artists: list[str] | None = None,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any]:
    """Rebuild a single recommended playlist with fresh tracks avoiding exclude_keys."""
    mid = (mix_id or "").strip()
    excl = {str(k).strip() for k in (exclude_keys or []) if str(k).strip()}
    lib_keys = _get_library_keys()
    candidates: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _add_many(items: list[dict[str, Any]]) -> None:
        for t in items:
            if not isinstance(t, dict):
                continue
            k = str(t.get("key") or "")
            if not k or k in seen:
                continue
            seen.add(k)
            candidates.append(t)

    if mid.startswith("mix-artist-"):
        artist = ""
        if "•" in title:
            artist = title.split("•", 1)[1].strip()
        if not artist:
            artist = title.strip()
        try:
            _add_many(_deezer_artist_radio(artist, limit=32, proxy=proxy))
        except Exception:
            pass
        try:
            _add_many(_deezer_related_discovery([artist], limit=24, proxy=proxy, exclude_keys=excl))
        except Exception:
            pass
        try:
            _add_many(_search_yandex(f"{artist} mix", limit=24, proxy=proxy, yandex_token=yandex_token))
        except Exception:
            pass
        for q_variant in (f"{artist} similar", f"{artist} type beat", artist):
            if len(candidates) >= 36:
                break
            try:
                _add_many(_search_deezer(q_variant, limit=25, proxy=proxy))
            except Exception:
                continue

    elif mid == "mix-discovery":
        try:
            top_a = [a for a, _ in _get_user_top_artists(limit=4)]
            if top_a:
                _add_many(_deezer_related_discovery(top_a, limit=32, proxy=proxy, exclude_keys=excl))
        except Exception:
            pass
        try:
            wave = get_recommendations(
                mood="personal",
                limit=40,
                proxy=proxy,
                yandex_token=yandex_token,
                force_refresh=True,
                disliked_keys=disliked_keys,
                disliked_artists=disliked_artists,
            )
            _add_many(wave.get("tracks") or [])
        except Exception:
            pass
        if len(candidates) < 28:
            try:
                _add_many(get_charts(region="global", limit=40, proxy=proxy))
            except Exception:
                pass
        if len(candidates) < 28:
            try:
                _add_many(get_charts(region="ru", limit=40, proxy=proxy))
            except Exception:
                pass

    elif mid == "mix-hidden-gems":
        try:
            top_pairs = _get_user_top_artists(limit=6)
            if top_pairs:
                _, rel_meta, s_ids = _cluster_seed_artists(top_pairs, proxy=proxy)
                _add_many(_deezer_hidden_gems(rel_meta, s_ids, limit=28, proxy=proxy, exclude_keys=excl))
        except Exception:
            pass
        if len(candidates) < 12:
            for q_variant in ("indie underground", "bedroom pop hidden gems", "russian indie post punk"):
                try:
                    _add_many(_search_deezer(q_variant, limit=18, proxy=proxy))
                except Exception:
                    continue

    elif mid == "mix-chart-ru":
        try:
            _add_many(get_charts(region="ru", limit=40, proxy=proxy))
        except Exception:
            pass
        try:
            _add_many(_search_deezer("russian hits 2025", limit=25, proxy=proxy))
        except Exception:
            pass

    elif mid == "mix-chart-global":
        try:
            _add_many(get_charts(region="global", limit=40, proxy=proxy))
        except Exception:
            pass
        try:
            _add_many(_search_deezer("top global hits", limit=25, proxy=proxy))
        except Exception:
            pass

    else:
        variants = list(_REFRESH_QUERY_VARIANTS.get(mid) or [])
        if not variants:
            fallback_q = title.replace("•", " ").strip() or "chill mix"
            variants = [fallback_q, f"{fallback_q} remix", f"{fallback_q} playlist"]
        random.shuffle(variants)
        for q_variant in variants[:2]:
            try:
                ym = _search_yandex(q_variant, limit=24, proxy=proxy, yandex_token=yandex_token)
                _add_many(ym)
            except Exception:
                pass
            try:
                dz = _search_deezer(q_variant, limit=24, proxy=proxy)
                _add_many(dz)
            except Exception:
                pass
            if len(candidates) >= 36:
                break

    filtered = _filter_disliked(candidates, disliked_keys, disliked_artists)
    fresh = [t for t in filtered if str(t.get("key") or "") not in excl]
    overlap = [t for t in filtered if str(t.get("key") or "") in excl]

    random.shuffle(fresh)
    random.shuffle(overlap)

    picked = fresh[:20]
    if len(picked) < 8:
        picked.extend(overlap[: max(0, 16 - len(picked))])
    if not picked:
        picked = filtered[:20]

    marked = _mark_in_library(picked, lib_keys)
    return _build_playlist_obj(
        pid=mid or "mix-refreshed",
        title=title or "Обновлённый микс",
        tag=tag or "Микс",
        kind=kind or "mood",
        tracks=marked,
    )


def _extract_ym_playlist_covers(cover_obj: Any) -> list[str]:
    covers: list[str] = []
    if not isinstance(cover_obj, dict):
        return covers
    items_uri = cover_obj.get("itemsUri")
    if isinstance(items_uri, list):
        for u in items_uri:
            formatted = _ym_cover_uri(u, "600x600")
            if formatted and formatted not in covers:
                covers.append(formatted)
            if len(covers) >= 4:
                break
    if not covers:
        single = cover_obj.get("uri") or cover_obj.get("custom")
        if isinstance(single, str):
            formatted = _ym_cover_uri(single, "600x600")
            if formatted:
                covers.append(formatted)
    return covers


def search_discover_playlists(
    query: str,
    limit: int = 12,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not q:
        return []
    safe_limit = max(1, min(24, int(limit or 12)))
    cache_key = (q.lower(), safe_limit)
    now = time.time()

    with _CACHE_LOCK:
        cached = _PL_SEARCH_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _PL_SEARCH_TTL_SEC:
            return [dict(x) for x in cached[1]]

    out: list[dict[str, Any]] = []
    try:
        with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=6.5) as client:
            r = client.get(f"{YM_API_BASE}/search", params={"type": "playlist", "text": q, "page": 0})
            r.raise_for_status()
            raw_playlists = r.json().get("result", {}).get("playlists", {}).get("results") or []
    except Exception:
        return []

    for p in raw_playlists:
        if not isinstance(p, dict):
            continue
        uid = p.get("uid")
        kind = p.get("kind")
        title = str(p.get("title") or "").strip()
        if not uid or not kind or not title:
            continue
        owner = p.get("owner") if isinstance(p.get("owner"), dict) else {}
        owner_login = str(owner.get("login") or "").strip()
        owner_name = str(owner.get("name") or owner_login or "Яндекс Музыка").strip()
        track_count = int(p.get("trackCount") or 0)
        duration_sec = round(float(p.get("durationMs") or 0) / 1000.0, 1)
        covers = _extract_ym_playlist_covers(p.get("cover"))
        if not covers and p.get("ogImage"):
            og = _ym_cover_uri(p.get("ogImage"), "600x600")
            if og:
                covers = [og]
        source_url = (
            f"https://music.yandex.ru/users/{owner_login}/playlists/{kind}"
            if owner_login
            else None
        )
        out.append({
            "id": f"ym-pl-{uid}-{kind}",
            "title": title,
            "subtitle": owner_name,
            "tag": "Плейлист",
            "kind": "yandex_playlist",
            "covers": covers,
            "track_count": track_count,
            "total_duration": duration_sec,
            "source_url": source_url,
            "owner_uid": str(uid),
            "playlist_kind": str(kind),
            "tracks": [],
        })
        if len(out) >= safe_limit:
            break

    if out:
        with _CACHE_LOCK:
            _PL_SEARCH_CACHE[cache_key] = (now, [dict(x) for x in out])
    return out


def get_discover_playlist_tracks(
    owner_uid: str,
    playlist_kind: str,
    proxy: str | None = None,
    yandex_token: str | None = None,
) -> dict[str, Any]:
    uid = str(owner_uid or "").strip()
    kind = str(playlist_kind or "").strip()
    if not uid or not kind:
        raise ValueError("Не указаны параметры плейлиста")

    cache_key = f"{uid}:{kind}"
    now = time.time()
    lib_keys = _get_library_keys()

    with _CACHE_LOCK:
        cached = _PL_TRACKS_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _PL_TRACKS_TTL_SEC:
            pl = cached[1]
            return {
                **pl,
                "tracks": _mark_in_library([dict(t) for t in (pl.get("tracks") or [])], lib_keys),
            }

    with _make_client(proxy=proxy, yandex_token=yandex_token, timeout=8.0) as client:
        r = client.get(f"{YM_API_BASE}/users/{uid}/playlists/{kind}")
        r.raise_for_status()
        res = r.json().get("result") or {}

    title = str(res.get("title") or "Плейлист").strip()
    owner = res.get("owner") if isinstance(res.get("owner"), dict) else {}
    owner_login = str(owner.get("login") or "").strip()
    owner_name = str(owner.get("name") or owner_login or "Яндекс Музыка").strip()
    tracks: list[dict[str, Any]] = []
    for raw in (res.get("tracks") or [])[:60]:
        norm = _normalize_ym_track(raw, default_album=title)
        if norm:
            tracks.append(norm)

    covers = _extract_ym_playlist_covers(res.get("cover"))
    if len(covers) < 4:
        tr_covers, _, _ = _collect_covers_and_meta(tracks)
        for c in tr_covers:
            if c not in covers:
                covers.append(c)
            if len(covers) >= 4:
                break

    total_dur = round(sum(float(t.get("duration") or 0.0) for t in tracks), 1)
    source_url = (
        f"https://music.yandex.ru/users/{owner_login}/playlists/{kind}"
        if owner_login
        else None
    )
    payload = {
        "id": f"ym-pl-{uid}-{kind}",
        "title": title,
        "subtitle": owner_name,
        "tag": "Плейлист",
        "kind": "yandex_playlist",
        "covers": covers,
        "track_count": len(tracks),
        "total_duration": total_dur,
        "source_url": source_url,
        "owner_uid": uid,
        "playlist_kind": kind,
        "tracks": tracks,
    }
    if tracks:
        with _CACHE_LOCK:
            _PL_TRACKS_CACHE[cache_key] = (now, payload)

    return {
        **payload,
        "tracks": _mark_in_library([dict(t) for t in tracks], lib_keys),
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
        "is_preview": False,
    }


def _candidate_matches(req_artist: str, req_title: str, cand_artist: str, cand_title: str) -> bool:
    na = _norm_text(req_artist)
    nt = _norm_text(req_title)
    ca = _norm_text(cand_artist)
    ct = _norm_text(cand_title)
    if na and ca:
        req_tokens = {t for t in na.replace(",", " ").replace("&", " ").split() if len(t) >= 2}
        cand_tokens = {t for t in ca.replace(",", " ").replace("&", " ").split() if len(t) >= 2}
        if req_tokens and cand_tokens and (req_tokens & cand_tokens):
            return True
    if nt and ct and (nt in ct or ct in nt):
        return True
    return False


def _resolve_deezer_preview(
    query: str,
    proxy: str | None = None,
    req_artist: str = "",
    req_title: str = "",
) -> dict[str, Any] | None:
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(4.0, connect=2.5),
            proxy=(proxy or "").strip() or None,
        ) as client:
            r = client.get(
                "https://api.deezer.com/search",
                params={"q": query, "limit": 5},
            )
            if r.status_code != 200:
                return None
            data = r.json().get("data") or []
            if not data:
                return None
            chosen = None
            for row in data:
                preview = row.get("preview")
                if not isinstance(preview, str) or not preview.startswith("http"):
                    continue
                cand_artist = str((row.get("artist") or {}).get("name") or "")
                cand_title = str(row.get("title") or "")
                if not req_artist and not req_title:
                    chosen = row
                    break
                if _candidate_matches(req_artist, req_title, cand_artist, cand_title):
                    chosen = row
                    break
            if not chosen:
                return None
            return {
                "url": chosen["preview"],
                "headers": {},
                "content_type": "audio/mpeg",
                "duration": 30.0,
                "is_preview": True,
            }
    except Exception:
        return None


def _resolve_itunes_preview(
    query: str,
    proxy: str | None = None,
    req_artist: str = "",
    req_title: str = "",
) -> dict[str, Any] | None:
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(4.5, connect=2.8),
            proxy=(proxy or "").strip() or None,
        ) as client:
            r = client.get(
                "https://itunes.apple.com/search",
                params={"term": query, "entity": "song", "country": "ru", "limit": 5},
            )
            if r.status_code != 200:
                return None
            results = r.json().get("results") or []
            if not results:
                return None
            chosen = None
            for row in results:
                preview = row.get("previewUrl")
                if not isinstance(preview, str) or not preview.startswith("http"):
                    continue
                cand_artist = str(row.get("artistName") or "")
                cand_title = str(row.get("trackName") or "")
                if not req_artist and not req_title:
                    chosen = row
                    break
                if _candidate_matches(req_artist, req_title, cand_artist, cand_title):
                    chosen = row
                    break
            if not chosen:
                return None
            return {
                "url": chosen["previewUrl"],
                "headers": {},
                "content_type": "audio/mp4",
                "duration": 30.0,
                "is_preview": True,
            }
    except Exception:
        return None


def _is_url_reachable(url: str, headers: dict[str, str], proxy: str | None = None) -> bool:
    try:
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(2.2, connect=1.8),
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
    force_refresh: bool = False,
) -> dict[str, Any]:
    now = time.time()
    cache_key = (ym_id or "").strip() or (source_url or "").strip() or _norm_key(artist, title)

    with _CACHE_LOCK:
        _cleanup_expired_streams(now)
        if force_refresh:
            old = _STREAM_CACHE.pop(cache_key, None)
            if old and old.get("stream_id"):
                _STREAM_BY_ID.pop(str(old["stream_id"]), None)
        else:
            cached = _STREAM_CACHE.get(cache_key)
            if cached and cached.get("expires_at", 0) > now:
                return {
                    "stream_id": cached["stream_id"],
                    "stream_url": f"/api/discover/stream/{cached['stream_id']}",
                    "duration": cached.get("duration", 0.0),
                    "title": title,
                    "artist": artist,
                    "cached": True,
                    "is_preview": bool(cached.get("is_preview", False)),
                }

    resolved: dict[str, Any] | None = None
    clean_proxy = (proxy or "").strip() or None

    # 1. Fast path: Yandex Music direct MP3 when user has Yandex token
    if ym_id and yandex_token and yandex_token.strip():
        try:
            with _make_client(proxy=clean_proxy, yandex_token=yandex_token, timeout=6.5) as client:
                direct_mp3 = _ym_direct_url(client, str(ym_id).strip())
                if direct_mp3:
                    resolved = {
                        "url": direct_mp3,
                        "headers": dict(YM_HEADERS),
                        "content_type": "audio/mpeg",
                        "duration": 0.0,
                        "is_preview": False,
                    }
        except Exception:
            resolved = None

    # 2. Direct YouTube/SoundCloud URL if provided (with ISP circuit breaker)
    src = (source_url or "").strip()
    if not resolved and src and src.startswith(("http://", "https://")):
        low = src.lower()
        host = "soundcloud" if "soundcloud.com" in low else ("youtube" if ("youtube.com" in low or "youtu.be" in low) else "")
        if host and not _is_host_in_cooldown(host, clean_proxy):
            try:
                cand = _extract_direct_with_ytdlp(src, proxy=clean_proxy)
                if cand and _is_url_reachable(cand["url"], cand["headers"], proxy=clean_proxy):
                    resolved = cand
                elif not clean_proxy:
                    _mark_host_cooldown(host, clean_proxy)
            except Exception:
                if not clean_proxy:
                    _mark_host_cooldown(host, clean_proxy)
                resolved = None

    # 3. Search YouTube with strict non-music/duration filtering (skipped in ISP cooldown)
    query = f"{artist} - {title}".strip(" -")
    if not resolved and query and not _is_host_in_cooldown("youtube", clean_proxy):
        try:
            from services.youtube_service import pick_best_youtube_url

            best_yt = pick_best_youtube_url(
                f"{query} official audio",
                artist=artist,
                title=title,
                proxy=clean_proxy,
            )
            if best_yt:
                cand = _extract_direct_with_ytdlp(best_yt, proxy=clean_proxy)
                if cand and _is_url_reachable(cand["url"], cand["headers"], proxy=clean_proxy):
                    resolved = cand
                elif not clean_proxy:
                    _mark_host_cooldown("youtube", clean_proxy)
        except Exception:
            if not clean_proxy:
                _mark_host_cooldown("youtube", clean_proxy)
            resolved = None

    # 4. Exact Yandex Music preview without token (~50-350ms without VPN)
    if not resolved and (ym_id or (artist and title) or title):
        try:
            with _make_client(proxy=clean_proxy, yandex_token=None, timeout=5.0) as client:
                target_ym_id = (ym_id or "").strip() or _ym_find_track_id(client, artist, title)
                if target_ym_id:
                    ym_preview = _ym_direct_url(client, target_ym_id)
                    if ym_preview:
                        resolved = {
                            "url": ym_preview,
                            "headers": dict(YM_HEADERS),
                            "content_type": "audio/mpeg",
                            "duration": 30.0,
                            "is_preview": True,
                        }
        except Exception:
            resolved = None

    # 5. Deezer preview (with artist/title sanity check)
    if not resolved and query:
        resolved = _resolve_deezer_preview(
            query, proxy=clean_proxy, req_artist=artist, req_title=title
        )

    # 6. iTunes preview (with artist/title sanity check)
    if not resolved and query:
        resolved = _resolve_itunes_preview(
            query, proxy=clean_proxy, req_artist=artist, req_title=title
        )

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
        "is_preview": bool(resolved.get("is_preview", False)),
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
        "is_preview": entry["is_preview"],
    }


def invalidate_stream(stream_id: str) -> None:
    with _CACHE_LOCK:
        _STREAM_BY_ID.pop(stream_id, None)
        for k in [k for k, v in _STREAM_CACHE.items() if v.get("stream_id") == stream_id]:
            _STREAM_CACHE.pop(k, None)


def get_stream_entry(stream_id: str) -> dict[str, Any] | None:
    now = time.time()
    with _CACHE_LOCK:
        entry = _STREAM_BY_ID.get(stream_id)
        if not entry or entry.get("expires_at", 0) < now:
            return None
        return dict(entry)
