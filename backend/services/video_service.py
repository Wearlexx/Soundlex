from __future__ import annotations

import re
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

import yt_dlp

from config import load_settings
from database import get_track, update_track_music_video
from services.youtube_service import _base_ydl_opts

_STREAM_CACHE_TTL_SEC = 9000  # 2.5 hours
_CANDIDATES_CACHE_TTL_SEC = 3600  # 1 hour
_stream_cache: dict[str, dict[str, Any]] = {}
_candidates_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_cache_lock = threading.Lock()

_NOISE_PATTERNS = [
    r"\(\s*slowed\s*(\+|&|and)?\s*reverb\s*\)",
    r"\[\s*slowed\s*(\+|&|and)?\s*reverb\s*\]",
    r"\(\s*nightcore\s*\)",
    r"\[\s*nightcore\s*\]",
    r"\(\s*bass\s*boosted\s*\)",
    r"\[\s*bass\s*boosted\s*\]",
    r"\(\s*official\s*(music\s*)?(video|audio|lyric\s*video|lyrics|visualizer|mv)\s*\)",
    r"\[\s*official\s*(music\s*)?(video|audio|lyric\s*video|lyrics|visualizer|mv)\s*\]",
    r"\(\s*(feat\.?|ft\.?)\s*[^)]+\)",
    r"\[\s*(feat\.?|ft\.?)\s*[^\]]+\]",
    r"\(\s*(hd|hq|4k|8d|audio|lyrics|lyric|explicit|clean|remastered|remaster)\s*\)",
    r"\[\s*(hd|hq|4k|8d|audio|lyrics|lyric|explicit|clean|remastered|remaster)\s*\]",
    r"\bslowed\s*\+\s*reverb\b",
    r"\bslowed\b",
    r"\bnightcore\b",
]

_COMPILED_NOISE = [re.compile(pat, re.IGNORECASE) for pat in _NOISE_PATTERNS]
_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


def clean_video_search_query(title: str, artist: str = "") -> str:
    raw_title = title or ""
    for pattern in _COMPILED_NOISE:
        raw_title = pattern.sub(" ", raw_title)
    raw_title = re.sub(r"\s{2,}", " ", raw_title).strip(" -–—|")

    raw_artist = (artist or "").strip()
    if raw_artist.lower() in ("unknown artist", "неизвестный исполнитель", "various artists"):
        raw_artist = ""
    raw_artist = re.sub(r"\s*-\s*topic$", "", raw_artist, flags=re.IGNORECASE).strip()

    if raw_artist and raw_artist.lower() not in raw_title.lower():
        return f"{raw_artist} {raw_title}".strip()
    return raw_title.strip() or (title or "").strip()


def extract_youtube_video_id(url: str | None) -> str | None:
    if not url:
        return None
    raw = url.strip()
    if _YT_ID_RE.match(raw):
        return raw
    try:
        parsed = urlparse(raw)
        host = (parsed.hostname or "").lower()
        if "youtu.be" in host:
            vid = parsed.path.lstrip("/").split("/")[0]
            return vid if _YT_ID_RE.match(vid) else None
        if "youtube.com" in host:
            qs = parse_qs(parsed.query)
            if "v" in qs and qs["v"] and _YT_ID_RE.match(qs["v"][0]):
                return qs["v"][0]
            parts = [p for p in parsed.path.split("/") if p]
            for idx, part in enumerate(parts):
                if part in ("shorts", "embed", "live", "v") and idx + 1 < len(parts):
                    vid = parts[idx + 1]
                    if _YT_ID_RE.match(vid):
                        return vid
    except Exception:
        return None
    return None


def _norm(s: str) -> str:
    return " ".join((s or "").lower().replace("ё", "е").strip().split())


def _tokens(s: str) -> list[str]:
    return [t for t in re.split(r"[^a-zA-Zа-яА-ЯёЁ0-9]+", _norm(s)) if len(t) >= 2]


def _clean_title_only(title: str) -> str:
    raw = title or ""
    for pattern in _COMPILED_NOISE:
        raw = pattern.sub(" ", raw)
    return re.sub(r"\s{2,}", " ", raw).strip(" -–—|")


def _clean_artist_only(artist: str) -> str:
    raw = (artist or "").strip()
    if raw.lower() in ("unknown artist", "неизвестный исполнитель", "various artists"):
        return ""
    return re.sub(r"\s*-\s*topic$", "", raw, flags=re.IGNORECASE).strip()


def _score_candidate(
    entry: dict[str, Any],
    clean_title: str,
    clean_artist: str,
    raw_title: str = "",
) -> float:
    title = _norm(str(entry.get("title") or ""))
    channel = _norm(str(entry.get("channel") or entry.get("uploader") or ""))
    dur = float(entry.get("duration") or 0)
    raw_low = _norm(raw_title)

    score = 0.0

    if dur <= 0:
        score += 1.0
    elif 45 <= dur <= 600:
        score += 18.0
    elif 30 <= dur <= 780:
        score += 4.0
    else:
        score -= 60.0

    title_words = set(_tokens(title))
    channel_words = set(_tokens(channel))
    title_compact = re.sub(r"[^a-zа-я0-9]+", "", title)
    channel_compact = re.sub(r"[^a-zа-я0-9]+", "", channel.replace(" - topic", ""))
    stop = {"the", "of", "and", "feat", "ft", "official", "video", "music"}

    # Strict artist gate: never accept another artist's video
    primary_artist = re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?)\s*", clean_artist or "", maxsplit=1, flags=re.IGNORECASE)[0]
    a_tokens = [t for t in _tokens(primary_artist) if t not in stop] or _tokens(primary_artist)
    if a_tokens:
        a_compact = re.sub(r"[^a-zа-я0-9]+", "", _norm(primary_artist))
        matched_a = [tok for tok in a_tokens if tok in title_words or tok in channel_words]
        compact_hit = bool(a_compact) and (a_compact in title_compact or a_compact in channel_compact)
        if not matched_a and not compact_hit:
            return -100.0
        if bool(a_compact) and a_compact in channel_compact:
            score += 26.0
        score += 6.0 * min(3, len(matched_a))

    # Strict title gate
    t_tokens = _tokens(clean_title)
    if t_tokens:
        t_norm = _norm(clean_title)
        matched_t = sum(1 for tok in t_tokens if tok in title_words)
        ratio = matched_t / len(t_tokens)
        if t_norm and t_norm in title:
            score += 26.0
        elif ratio >= 0.5:
            score += 16.0 * ratio
        else:
            return -100.0

    for kw, pts in (
        ("official music video", 44.0),
        ("официальный клип", 42.0),
        ("official video", 36.0),
        ("official mv", 34.0),
        ("music video", 24.0),
        ("клип", 18.0),
        ("official visualizer", 22.0),
        ("visualizer", 14.0),
        (" m/v", 22.0),
    ):
        if kw in title:
            score += pts

    if "vevo" in channel:
        score += 22.0
    if "official" in channel:
        score += 12.0

    junk: list[tuple[str, float]] = [
        ("official audio", -36.0),
        ("(audio)", -30.0),
        ("[audio]", -30.0),
        ("lyric video", -28.0),
        ("lyrics", -24.0),
        ("1 hour", -60.0),
        ("10 hour", -70.0),
        ("loop", -40.0),
        ("karaoke", -55.0),
        ("караоке", -55.0),
        ("instrumental", -40.0),
        ("минус", -40.0),
        ("reaction", -65.0),
        ("реакция", -65.0),
        ("cover", -55.0),
        ("кавер", -55.0),
        ("amv", -65.0),
        ("gmv", -65.0),
        ("fan made", -55.0),
        ("fan video", -55.0),
        ("edit", -40.0),
        ("roblox", -75.0),
        ("minecraft", -75.0),
        ("fortnite", -75.0),
        ("tiktok", -45.0),
        ("shorts", -45.0),
        ("tutorial", -55.0),
        ("разбор", -55.0),
        ("piano", -55.0),
        ("guitar", -55.0),
        ("parody", -65.0),
        ("пародия", -65.0),
        ("teaser", -45.0),
        ("тизер", -45.0),
        ("trailer", -45.0),
        ("трейлер", -45.0),
        ("behind the scenes", -50.0),
        ("mashup", -55.0),
        ("live", -14.0),
    ]
    for kw, pts in junk:
        if kw in title and kw not in raw_low:
            score += pts

    for kw, pts in (("slowed", -45.0), ("nightcore", -45.0), ("sped up", -45.0), ("remix", -35.0)):
        if kw in title and kw not in raw_low:
            score += pts

    if channel.endswith("topic"):
        score -= 40.0

    return score


def _pick_direct_video_format(formats: list[dict[str, Any]]) -> dict[str, Any] | None:
    direct: list[dict[str, Any]] = []
    for fmt in formats:
        url = fmt.get("url")
        if not isinstance(url, str) or not url.startswith("http"):
            continue
        proto = str(fmt.get("protocol") or "").lower()
        if proto not in ("http", "https"):
            continue
        vcodec = str(fmt.get("vcodec") or "").lower()
        if not vcodec or vcodec == "none":
            continue
        height = int(fmt.get("height") or 0)
        if height <= 0 or height > 1080:
            continue
        direct.append(fmt)

    if not direct:
        return None

    def _rank(fmt: dict[str, Any]) -> tuple[int, int, int, int, int]:
        ext = str(fmt.get("ext") or "").lower()
        vcodec = str(fmt.get("vcodec") or "").lower()
        acodec = str(fmt.get("acodec") or "").lower()
        height = int(fmt.get("height") or 0)
        tbr = int(fmt.get("tbr") or fmt.get("vbr") or 0)

        # Prefer hardware-friendly H.264 MP4 around 720p-1080p
        is_mp4 = 1 if ext == "mp4" else 0
        is_h264 = 1 if ("avc1" in vcodec or "h264" in vcodec) else 0
        is_webm_vp9 = 1 if (ext == "webm" and "vp9" in vcodec) else 0
        # Slight preference for video-only or muxed MP4 >= 480p without excessive bitrate
        has_good_res = 2 if height >= 720 else (1 if height >= 480 else 0)
        # Prefer muxed only as tiebreaker; Chromium plays muted video-only streams smoothly too
        is_video_only = 1 if (not acodec or acodec == "none") else 0
        return (is_mp4 * 2 + is_h264 * 2 + is_webm_vp9, has_good_res, height, is_video_only, -abs(tbr - 2200))

    direct.sort(key=_rank, reverse=True)
    return direct[0]


def _extract_video_stream(video_id: str, proxy: str | None = None) -> dict[str, Any]:
    now = time.time()
    with _cache_lock:
        cached = _stream_cache.get(video_id)
        if cached and cached.get("expires_at", 0) > now:
            return cached

    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    strategies: list[dict[str, Any]] = [
        {},
        {"extractor_args": {"youtube": {"player_client": ["android_vr", "mweb", "tv_embedded"]}}},
    ]

    last_error: Exception | None = None
    for strat in strategies:
        opts = _base_ydl_opts(proxy)
        opts.update(
            {
                "skip_download": True,
                "noplaylist": True,
                "retries": 1,
            }
        )
        opts.update(strat)
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(watch_url, download=False)
            if not info:
                continue
            formats = info.get("formats") or []
            picked = _pick_direct_video_format(formats)
            if not picked:
                continue

            ext = str(picked.get("ext") or "mp4").lower()
            content_type = "video/webm" if ext == "webm" else "video/mp4"
            headers = dict(picked.get("http_headers") or info.get("http_headers") or {})
            entry = {
                "video_id": video_id,
                "url": picked["url"],
                "headers": headers,
                "content_type": content_type,
                "title": info.get("title") or "YouTube Video",
                "channel": info.get("channel") or info.get("uploader") or "",
                "duration": float(info.get("duration") or 0),
                "webpage_url": info.get("webpage_url") or watch_url,
                "expires_at": now + _STREAM_CACHE_TTL_SEC,
            }
            with _cache_lock:
                _stream_cache[video_id] = entry
            return entry
        except Exception as exc:
            last_error = exc
            continue

    raise RuntimeError(
        f"Не удалось получить прямой видеопоток для клипа ({video_id})"
        + (f": {last_error}" if last_error else "")
    )


def get_cached_or_extract_stream(video_id: str) -> dict[str, Any]:
    clean_id = (video_id or "").strip()
    if not _YT_ID_RE.match(clean_id):
        raise ValueError("Некорректный ID видео YouTube")
    settings = load_settings()
    proxy = settings.get("proxy") or None
    return _extract_video_stream(clean_id, proxy=proxy)


def find_and_resolve_music_video(
    *,
    track_id: int | None,
    title: str,
    artist: str = "",
    source_url: str | None = None,
    exclude_ids: list[str] | None = None,
    preferred_video_id: str | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    settings = load_settings()
    proxy = settings.get("proxy") or None
    exclude_set = {str(v).strip() for v in (exclude_ids or []) if str(v).strip()}
    cand_cache_key = f"{(artist or '').strip().lower()}||{(title or '').strip().lower()}"

    def _get_cached_candidates() -> list[dict[str, Any]]:
        now = time.time()
        with _cache_lock:
            entry = _candidates_cache.get(cand_cache_key)
            if entry and (now - entry[0]) < _CANDIDATES_CACHE_TTL_SEC:
                return [dict(c) for c in entry[1]]
        return []

    def _set_cached_candidates(items: list[dict[str, Any]]) -> None:
        if not items:
            return
        with _cache_lock:
            _candidates_cache[cand_cache_key] = (time.time(), [dict(c) for c in items])

    # 0. Explicit clip selection from the left picker mini-window
    pref_id = (preferred_video_id or "").strip()
    if pref_id and _YT_ID_RE.match(pref_id):
        try:
            stream = _extract_video_stream(pref_id, proxy=proxy)
            if track_id:
                try:
                    update_track_music_video(int(track_id), stream["video_id"], stream["title"])
                except Exception:
                    pass
            return {
                "found": True,
                "video_id": stream["video_id"],
                "title": stream["title"],
                "channel": stream["channel"],
                "duration": stream["duration"],
                "webpage_url": stream["webpage_url"],
                "candidates": _get_cached_candidates(),
            }
        except Exception:
            pass

    # 1. Try cached music_video_id from SQLite when not explicitly cycling/refreshing
    cached_cands = _get_cached_candidates()
    if track_id and not force_refresh and not exclude_set and cached_cands:
        try:
            row = get_track(int(track_id))
            cached_vid = (row or {}).get("music_video_id")
            if cached_vid and _YT_ID_RE.match(str(cached_vid)):
                stream = _extract_video_stream(str(cached_vid), proxy=proxy)
                return {
                    "found": True,
                    "video_id": stream["video_id"],
                    "title": stream["title"],
                    "channel": stream["channel"],
                    "duration": stream["duration"],
                    "webpage_url": stream["webpage_url"],
                    "candidates": cached_cands,
                }
        except Exception:
            pass

    # 2. Search YouTube for official music video candidates
    query = clean_video_search_query(title, artist)
    clean_t = _clean_title_only(title)
    clean_a = _clean_artist_only(artist)
    if not query:
        return {"found": False, "message": "Недостаточно данных для поиска клипа", "candidates": []}

    search_opts = _base_ydl_opts(proxy)
    search_opts.update(
        {
            "extract_flat": "in_playlist",
            "skip_download": True,
            "retries": 1,
        }
    )

    scored_entries: list[tuple[float, dict[str, Any]]] = []
    seen_ids: set[str] = set()

    try:
        with yt_dlp.YoutubeDL(search_opts) as ydl:
            info = ydl.extract_info(f"ytsearch10:{query} official music video", download=False)
        entries = (info or {}).get("entries") or []
        for entry in entries:
            if not entry:
                continue
            vid = str(entry.get("id") or extract_youtube_video_id(entry.get("url")) or "").strip()
            if not _YT_ID_RE.match(vid) or vid in seen_ids:
                continue
            seen_ids.add(vid)
            sc = _score_candidate(entry, clean_t, clean_a, raw_title=title)
            if sc >= 15.0:
                scored_entries.append(
                    (
                        sc,
                        {
                            "video_id": vid,
                            "title": str(entry.get("title") or "YouTube Video"),
                            "channel": str(entry.get("channel") or entry.get("uploader") or ""),
                            "duration": float(entry.get("duration") or 0),
                            "thumbnail": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
                        },
                    )
                )
    except Exception:
        pass

    # 3. Include original YouTube source_url as fallback
    source_vid = extract_youtube_video_id(source_url)
    if source_vid and source_vid not in seen_ids:
        scored_entries.append(
            (
                12.0,
                {
                    "video_id": source_vid,
                    "title": title,
                    "channel": artist,
                    "duration": 0.0,
                    "thumbnail": f"https://i.ytimg.com/vi/{source_vid}/mqdefault.jpg",
                },
            )
        )

    scored_entries.sort(key=lambda item: item[0], reverse=True)
    candidate_list = [item[1] for item in scored_entries[:6]]
    if candidate_list:
        _set_cached_candidates(candidate_list)

    playable_candidates = [c for c in candidate_list if c["video_id"] not in exclude_set]
    if not playable_candidates:
        return {
            "found": False,
            "message": "Официальный клип для этого трека не найден",
            "candidates": candidate_list,
        }

    # 4. Try top candidates until one yields a direct playable HTTP(S) MP4/WebM stream
    for cand in playable_candidates[:3]:
        try:
            stream = _extract_video_stream(cand["video_id"], proxy=proxy)
            if track_id:
                try:
                    update_track_music_video(int(track_id), stream["video_id"], stream["title"])
                except Exception:
                    pass
            return {
                "found": True,
                "video_id": stream["video_id"],
                "title": stream["title"],
                "channel": stream["channel"],
                "duration": stream["duration"],
                "webpage_url": stream["webpage_url"],
                "candidates": candidate_list,
            }
        except Exception:
            continue

    return {
        "found": False,
        "message": "Не удалось загрузить поток клипа с YouTube",
        "candidates": candidate_list,
    }
