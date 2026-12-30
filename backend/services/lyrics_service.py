from __future__ import annotations

import base64
import hashlib
import hmac
import html
import re
import time
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from config import load_settings
from database import get_track, update_track_lyrics

_LRCLIB_BASE = "https://lrclib.net/api"
_YM_API_BASE = "https://api.music.yandex.net"
_YM_LYRICS_SECRET = b"p93jhgh689SBReK6ghtw62"
_USER_AGENT = "Soundlex/1.0 (https://github.com/Wearlexx/Soundlex)"
_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_TIMESTAMP_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
_OFFSET_RE = re.compile(r"^\[offset:\s*([+-]?\d+)\s*\]$", re.IGNORECASE)
_META_TAG_RE = re.compile(r"^\[(ar|ti|al|au|length|by|re|ve|id|#):", re.IGNORECASE)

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
    r"\(\s*(hd|hq|4k|8d|audio|audio\s*only|music\s*video|lyrics|lyric|explicit|clean|remastered|remaster|sped\s*up|full)\s*\)",
    r"\[\s*(hd|hq|4k|8d|audio|audio\s*only|music\s*video|lyrics|lyric|explicit|clean|remastered|remaster|sped\s*up|full)\s*\]",
    r"\(\s*prod\.?\s*(?:by\s+)?[^)]+\)",
    r"\[\s*prod\.?\s*(?:by\s+)?[^\]]+\]",
    r"\bprod\.?\s*(?:by\s+)?[a-zA-Zа-яА-Я0-9_.-]+",
    r"\b(?:feat\.?|ft\.?)\s+[^(\[|–—-]+$",
    r"\|.*$",
    r"\bslowed\s*\+\s*reverb\b",
    r"\bslowed\b",
    r"\bnightcore\b",
    r"\bsped\s*up\b",
    r"\(\s*из\s+(?:фильма|к/ф|сериала|м/ф)[^)]*\)",
    r"\[\s*из\s+(?:фильма|к/ф|сериала|м/ф)[^\]]*\]",
    r"\(\s*from\s+[^)]+\)",
    r"\[\s*from\s+[^\]]+\]",
    r"\(\s*bonus\s+track\s*\)",
    r"\[\s*bonus\s+track\s*\]",
    r"\(\s*deluxe[^)]*\)",
    r"\(\s*(?:radio\s+edit|original\s+mix|extended(?:\s+mix)?|single\s+version|album\s+version|acoustic|live)\s*\)",
    r"\[\s*(?:radio\s+edit|original\s+mix|extended(?:\s+mix)?|single\s+version|album\s+version|acoustic|live)\s*\]",
]
_COMPILED_NOISE = [re.compile(pat, re.IGNORECASE) for pat in _NOISE_PATTERNS]


def _clean_text(raw: str) -> str:
    text = unicodedata.normalize("NFKC", raw or "")
    for pat in _COMPILED_NOISE:
        text = pat.sub(" ", text)
    text = re.sub(r"\s{2,}", " ", text).strip(" -–—|")
    return text


def _clean_artist(raw: str) -> str:
    artist = unicodedata.normalize("NFKC", raw or "").strip()
    if artist.lower() in ("unknown artist", "неизвестный исполнитель", "various artists"):
        return ""
    artist = re.sub(r"\s*-\s*topic$", "", artist, flags=re.IGNORECASE).strip()
    # Keep primary artist if comma/feat separated
    artist = re.split(r"\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*", artist, maxsplit=1, flags=re.IGNORECASE)[0].strip()
    return artist


def parse_lrc(lrc_text: str | None) -> list[dict[str, Any]]:
    if not lrc_text or not isinstance(lrc_text, str):
        return []

    offset_sec = 0.0
    parsed: list[tuple[float, str]] = []

    for raw_line in lrc_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        offset_match = _OFFSET_RE.match(line)
        if offset_match:
            try:
                offset_sec = int(offset_match.group(1)) / 1000.0
            except ValueError:
                pass
            continue

        if _META_TAG_RE.match(line):
            continue

        matches = list(_TIMESTAMP_RE.finditer(line))
        if not matches:
            continue

        text = _TIMESTAMP_RE.sub("", line).strip()
        for m in matches:
            mins = int(m.group(1))
            secs = int(m.group(2))
            frac_raw = m.group(3)
            if frac_raw:
                if len(frac_raw) == 1:
                    frac = int(frac_raw) / 10.0
                elif len(frac_raw) == 2:
                    frac = int(frac_raw) / 100.0
                else:
                    frac = int(frac_raw[:3]) / 1000.0
            else:
                frac = 0.0
            ts = max(0.0, mins * 60.0 + secs + frac + offset_sec)
            parsed.append((round(ts, 3), text))

    parsed.sort(key=lambda pair: pair[0])

    # Collapse consecutive empty instrumental markers
    result: list[dict[str, Any]] = []
    for ts, text in parsed:
        if not text and (not result or not result[-1]["text"]):
            continue
        result.append({"time": ts, "text": text})
    return result


def _norm_lrc(s: str) -> str:
    return " ".join((s or "").lower().replace("ё", "е").strip().split())


_VARIANT_KEYWORDS = (
    "remix",
    "live",
    "acoustic",
    "instrumental",
    "karaoke",
    "cover",
    "sped up",
    "slowed",
    "nightcore",
    "demo",
    "radio edit",
)


def _tokenize_lrc(s: str) -> list[str]:
    return [tok for tok in re.split(r"[^a-zA-Zа-яА-ЯёЁ0-9]+", s) if len(tok) >= 2]


def _score_lrclib_item(
    item: dict[str, Any],
    clean_title: str,
    clean_artist: str,
    duration: float,
) -> float:
    if item.get("instrumental"):
        return -100.0

    score = 0.0
    synced = item.get("syncedLyrics")
    plain = item.get("plainLyrics")

    if isinstance(synced, str) and synced.strip():
        score += 45.0
    elif isinstance(plain, str) and plain.strip():
        score += 18.0
    else:
        return -100.0

    cand_title = _norm_lrc(str(item.get("trackName") or item.get("name") or ""))
    cand_artist = _norm_lrc(str(item.get("artistName") or ""))
    cand_dur = float(item.get("duration") or 0)

    t_low = _norm_lrc(clean_title)
    a_low = _norm_lrc(clean_artist)

    # Strict artist gate: never return another artist's lyrics
    if a_low:
        a_tokens = _tokenize_lrc(a_low)
        if cand_artist == a_low:
            score += 35.0
        elif a_low in cand_artist or (cand_artist and cand_artist in a_low):
            score += 22.0
        elif a_tokens:
            overlap = sum(1 for tok in a_tokens if tok in cand_artist)
            overlap_ratio = overlap / len(a_tokens)
            if overlap_ratio < 0.5:
                return -100.0
            score += 16.0 * overlap_ratio
        else:
            return -100.0

    # Strict title gate
    t_tokens = _tokenize_lrc(t_low)
    cand_tokens = _tokenize_lrc(cand_title)
    cand_token_set = set(cand_tokens)
    if t_low and cand_title == t_low:
        score += 40.0
    elif (
        t_low
        and cand_title
        and (t_low in cand_title or cand_title in t_low)
        and (
            min(len(t_low), len(cand_title)) >= 4
            or min(len(t_low), len(cand_title)) / max(1, max(len(t_low), len(cand_title))) >= 0.5
        )
    ):
        score += 24.0
    elif t_tokens:
        if len(t_tokens) == 1:
            if t_tokens[0] not in cand_token_set:
                return -100.0
            matched = 1
        else:
            matched = sum(1 for tok in t_tokens if tok in cand_token_set or tok in cand_title)
        coverage = matched / len(t_tokens)
        if coverage < 0.6:
            return -100.0
        cand_coverage = matched / max(1, len(cand_tokens))
        score += 28.0 * coverage * (0.5 + 0.5 * cand_coverage)
    else:
        return -100.0

    # Penalize remix/live/karaoke/etc. mismatch when not requested in title
    for kw in _VARIANT_KEYWORDS:
        if kw in cand_title and kw not in t_low:
            score -= 28.0
            break

    # Strict duration gate (relaxed when exact title + strong artist match, since YouTube/SC intros add 20-45s)
    exact_title = bool(t_low and cand_title == t_low)
    strong_artist = bool(
        a_low and (cand_artist == a_low or a_low in cand_artist or (cand_artist and cand_artist in a_low))
    )
    if duration > 20 and cand_dur > 0:
        diff = abs(cand_dur - duration)
        if diff <= 4:
            score += 22.0
        elif diff <= 10:
            score += 14.0
        elif diff <= 20:
            score += 6.0
        elif exact_title and strong_artist:
            if diff > 60:
                score -= 25.0
            elif diff > 30:
                score -= 12.0
        elif diff > 45:
            return -100.0
        elif diff > 25:
            score -= 50.0

    return score


def _read_sidecar_lrc(file_path: str | None) -> str | None:
    if not file_path:
        return None
    try:
        lrc_path = Path(file_path).with_suffix(".lrc")
        if lrc_path.is_file():
            return lrc_path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return None
    return None


def _build_response(
    *,
    lrc_text: str | None,
    plain_text: str | None,
    source: str,
    lrclib_id: int | None = None,
    matched_title: str | None = None,
    matched_artist: str | None = None,
) -> dict[str, Any]:
    lines = parse_lrc(lrc_text)
    if lines:
        return {
            "found": True,
            "synced": True,
            "lines": lines,
            "plain_lyrics": plain_text,
            "source": source,
            "lrclib_id": lrclib_id,
            "matched_title": matched_title,
            "matched_artist": matched_artist,
        }
    if plain_text and plain_text.strip():
        return {
            "found": True,
            "synced": False,
            "lines": [],
            "plain_lyrics": plain_text.strip(),
            "source": source,
            "lrclib_id": lrclib_id,
            "matched_title": matched_title,
            "matched_artist": matched_artist,
        }
    return {
        "found": False,
        "synced": False,
        "lines": [],
        "message": "Текст песни не найден",
    }


def find_lyrics(
    *,
    track_id: int | None,
    title: str,
    artist: str = "",
    album: str = "",
    duration: float = 0.0,
    file_path: str | None = None,
    exclude_ids: list[int] | None = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    exclude_set = {int(x) for x in (exclude_ids or []) if isinstance(x, int)}
    db_row: dict[str, Any] | None = None

    if track_id:
        try:
            db_row = get_track(int(track_id))
        except Exception:
            db_row = None

    effective_file_path = file_path or (db_row or {}).get("file_path")

    # 1. Check cached lyrics in SQLite when not cycling/refreshing
    if db_row and not force_refresh and not exclude_set:
        cached_lrc = db_row.get("lyrics_lrc")
        cached_plain = db_row.get("lyrics_plain")
        if (cached_lrc and str(cached_lrc).strip()) or (cached_plain and str(cached_plain).strip()):
            return _build_response(
                lrc_text=cached_lrc,
                plain_text=cached_plain,
                source=db_row.get("lyrics_source") or "cache",
            )

    # 2. Check sidecar .lrc file next to local audio file
    if not force_refresh and not exclude_set:
        sidecar = _read_sidecar_lrc(effective_file_path)
        if sidecar:
            parsed = parse_lrc(sidecar)
            if parsed:
                if track_id:
                    try:
                        update_track_lyrics(int(track_id), sidecar, None, "local-lrc")
                    except Exception:
                        pass
                return _build_response(
                    lrc_text=sidecar,
                    plain_text=None,
                    source="local-lrc",
                    matched_title=title,
                    matched_artist=artist,
                )

    clean_t = _clean_text(title)
    clean_a = _clean_artist(artist)
    # Handle titles formatted as "Artist - Title" / "Artist — Title" when artist is generic or duplicated
    for sep in (" - ", " — ", " – "):
        if not clean_a and sep in clean_t:
            parts = clean_t.split(sep, 1)
            clean_a = _clean_artist(parts[0])
            clean_t = _clean_text(parts[1])
            break
        elif clean_a and clean_t.lower().startswith(f"{clean_a.lower()}{sep}"):
            clean_t = _clean_text(clean_t[len(clean_a) + len(sep) :])
            break

    if not clean_t:
        return {"found": False, "synced": False, "lines": [], "message": "Недостаточно данных для поиска текста"}

    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    raw_ym_token = str(settings.get("yandex_token") or "").strip()
    try:
        from services.yandex_music_service import normalize_yandex_token
        ym_token = normalize_yandex_token(raw_ym_token)
    except Exception:
        ym_token = re.sub(r"^(?:oauth|bearer)\s+", "", raw_ym_token, flags=re.IGNORECASE).strip()

    def _tokens_overlap(target: str, candidate: str) -> bool:
        t_toks = set(_tokenize_lrc(_norm_lrc(target)))
        c_toks = set(_tokenize_lrc(_norm_lrc(candidate)))
        if not t_toks or not c_toks:
            return False
        if t_toks & c_toks:
            return True
        return _norm_lrc(target) in _norm_lrc(candidate) or _norm_lrc(candidate) in _norm_lrc(target)

    def _fetch_yandex_lyrics() -> dict[str, Any] | None:
        if not ym_token or not clean_t:
            return None
        query = f"{clean_a} {clean_t}".strip() if clean_a else clean_t
        headers = {
            "User-Agent": "Yandex-Music-API",
            "Accept-Language": "ru",
            "X-Yandex-Music-Client": "YandexMusicAndroid/24023621",
            "Authorization": f"OAuth {ym_token}",
        }
        try:
            with httpx.Client(proxy=proxy, headers=headers, timeout=httpx.Timeout(6.0, connect=3.5), follow_redirects=True) as yc:
                sr = yc.get(f"{_YM_API_BASE}/search", params={"type": "track", "text": query, "page": 0})
                if sr.status_code != 200:
                    return None
                results = (((sr.json().get("result") or {}).get("tracks") or {}).get("results")) or []
                best_item: tuple[float, dict[str, Any]] | None = None
                for item in results[:8]:
                    if not isinstance(item, dict):
                        continue
                    ym_id_raw = item.get("id")
                    if ym_id_raw is None:
                        continue
                    try:
                        ym_id_int = abs(int(str(ym_id_raw).split(":", 1)[0]))
                    except ValueError:
                        continue
                    if -ym_id_int in exclude_set:
                        continue
                    cand_title = _clean_text(str(item.get("title") or ""))
                    if not _tokens_overlap(clean_t, cand_title):
                        continue
                    artists_list = [str(a.get("name") or "") for a in (item.get("artists") or []) if isinstance(a, dict)]
                    cand_artist_joined = ", ".join(artists_list)
                    sc = 0.0
                    if _norm_lrc(cand_title) == _norm_lrc(clean_t):
                        sc += 40.0
                    else:
                        sc += 20.0
                    if clean_a:
                        if _tokens_overlap(clean_a, cand_artist_joined):
                            sc += 35.0
                        else:
                            # Skip mismatched artist unless exact title + duration within 5s
                            c_dur = float(item.get("durationMs") or 0) / 1000.0
                            if not (duration > 20 and _norm_lrc(cand_title) == _norm_lrc(clean_t) and c_dur > 0 and abs(c_dur - duration) <= 5.0):
                                continue
                    c_dur = float(item.get("durationMs") or 0) / 1000.0
                    if duration > 10 and c_dur > 0:
                        diff = abs(c_dur - duration)
                        if diff <= 3.0:
                            sc += 20.0
                        elif diff <= 7.0:
                            sc += 10.0
                        elif diff > 25.0:
                            sc -= 25.0
                    if item.get("lyricsInfo", {}).get("hasAvailableSyncLyrics"):
                        sc += 25.0
                    if best_item is None or sc > best_item[0]:
                        best_item = (sc, item)

                if not best_item or best_item[0] < 35.0:
                    return None
                chosen = best_item[1]
                ym_id = str(chosen.get("id")).split(":", 1)[0]
                syn_id = -abs(int(ym_id))
                ts = int(time.time())
                sign = base64.b64encode(
                    hmac.new(_YM_LYRICS_SECRET, f"{ym_id}{ts}".encode("utf-8"), hashlib.sha256).digest()
                ).decode("ascii")
                lr = yc.get(
                    f"{_YM_API_BASE}/tracks/{ym_id}/lyrics",
                    params={"format": "LRC", "timeStamp": ts, "sign": sign},
                )
                if lr.status_code != 200:
                    return None
                dl_url = (lr.json().get("result") or {}).get("downloadUrl")
                if not dl_url:
                    return None
                lrc_resp = yc.get(dl_url)
                if lrc_resp.status_code != 200 or not lrc_resp.text.strip():
                    return None
                raw_text = lrc_resp.text.strip()
                parsed = parse_lrc(raw_text)
                m_title = str(chosen.get("title") or clean_t)
                m_artist = ", ".join(str(a.get("name") or "") for a in (chosen.get("artists") or []) if isinstance(a, dict)) or clean_a
                lrc_out = raw_text if parsed else None
                plain_out = None if parsed else raw_text
                if track_id:
                    try:
                        update_track_lyrics(int(track_id), lrc_out, plain_out, "yandex")
                    except Exception:
                        pass
                return _build_response(
                    lrc_text=lrc_out,
                    plain_text=plain_out,
                    source="yandex",
                    lrclib_id=syn_id,
                    matched_title=m_title,
                    matched_artist=m_artist,
                )
        except Exception:
            return None

    def _fetch_netease_lyrics() -> dict[str, Any] | None:
        if not clean_t:
            return None
        query = f"{clean_a} {clean_t}".strip() if clean_a else clean_t
        headers = {"User-Agent": _BROWSER_UA, "Referer": "https://music.163.com/"}
        try:
            with httpx.Client(proxy=proxy, headers=headers, timeout=httpx.Timeout(6.0, connect=3.5), follow_redirects=True) as nc:
                sr = nc.get("https://music.163.com/api/search/get/web", params={"s": query, "type": 1, "limit": 6})
                if sr.status_code != 200:
                    return None
                songs = ((sr.json().get("result") or {}).get("songs")) or []
                chosen: dict[str, Any] | None = None
                best_sc = -100.0
                for song in songs:
                    if not isinstance(song, dict) or not song.get("id"):
                        continue
                    sid = abs(int(song["id"]))
                    syn_id = -1_000_000_000 - sid
                    if syn_id in exclude_set:
                        continue
                    cand_title = _clean_text(str(song.get("name") or ""))
                    if not _tokens_overlap(clean_t, cand_title):
                        continue
                    artists_str = ", ".join(str(a.get("name") or "") for a in (song.get("artists") or []) if isinstance(a, dict))
                    c_dur = float(song.get("duration") or 0) / 1000.0
                    sc = 35.0 if _norm_lrc(cand_title) == _norm_lrc(clean_t) else 15.0
                    if clean_a:
                        if _tokens_overlap(clean_a, artists_str):
                            sc += 35.0
                        elif not (duration > 20 and _norm_lrc(cand_title) == _norm_lrc(clean_t) and c_dur > 0 and abs(c_dur - duration) <= 5.0):
                            continue
                    if duration > 10 and c_dur > 0:
                        diff = abs(c_dur - duration)
                        if diff <= 3.0:
                            sc += 20.0
                        elif diff <= 7.0:
                            sc += 10.0
                        elif diff > 20.0:
                            continue
                    if sc > best_sc:
                        best_sc = sc
                        chosen = song
                if not chosen or best_sc < 40.0:
                    return None
                sid = abs(int(chosen["id"]))
                syn_id = -1_000_000_000 - sid
                lr = nc.get("https://music.163.com/api/song/lyric", params={"id": sid, "lv": 1, "tv": 0})
                if lr.status_code != 200:
                    return None
                lrc_raw = ((lr.json().get("lrc") or {}).get("lyric")) or ""
                if not isinstance(lrc_raw, str) or not lrc_raw.strip():
                    return None
                parsed = parse_lrc(lrc_raw)
                if not parsed:
                    return None
                m_title = str(chosen.get("name") or clean_t)
                m_artist = ", ".join(str(a.get("name") or "") for a in (chosen.get("artists") or []) if isinstance(a, dict)) or clean_a
                if track_id:
                    try:
                        update_track_lyrics(int(track_id), lrc_raw.strip(), None, "netease")
                    except Exception:
                        pass
                return _build_response(
                    lrc_text=lrc_raw.strip(),
                    plain_text=None,
                    source="netease",
                    lrclib_id=syn_id,
                    matched_title=m_title,
                    matched_artist=m_artist,
                )
        except Exception:
            return None

    def _fetch_genius_lyrics() -> dict[str, Any] | None:
        if not clean_t:
            return None
        query = f"{clean_a} {clean_t}".strip() if clean_a else clean_t
        headers = {"User-Agent": _BROWSER_UA, "Accept-Language": "ru,en;q=0.9"}
        try:
            with httpx.Client(proxy=proxy, headers=headers, timeout=httpx.Timeout(7.0, connect=4.0), follow_redirects=True) as gc:
                sr = gc.get("https://genius.com/api/search/multi", params={"per_page": 5, "q": query})
                if sr.status_code != 200:
                    return None
                sections = ((sr.json().get("response") or {}).get("sections")) or []
                hits: list[dict[str, Any]] = []
                for sec in sections:
                    if isinstance(sec, dict) and sec.get("type") in ("song", "top_hit"):
                        for h in sec.get("hits") or []:
                            if isinstance(h, dict) and h.get("type") == "song" and isinstance(h.get("result"), dict):
                                hits.append(h["result"])
                chosen: dict[str, Any] | None = None
                for res in hits:
                    hid = res.get("id")
                    if not isinstance(hid, int):
                        continue
                    syn_id = -2_000_000_000 - abs(hid)
                    if syn_id in exclude_set:
                        continue
                    cand_title = _clean_text(str(res.get("title") or ""))
                    cand_artist = str((res.get("primary_artist") or {}).get("name") or res.get("artist_names") or "")
                    if not _tokens_overlap(clean_t, cand_title):
                        continue
                    if clean_a and not _tokens_overlap(clean_a, cand_artist):
                        continue
                    if res.get("url"):
                        chosen = res
                        break
                if not chosen:
                    return None
                syn_id = -2_000_000_000 - abs(int(chosen["id"]))
                page = gc.get(str(chosen["url"]))
                if page.status_code != 200:
                    return None
                blocks = re.findall(
                    r'<div[^>]*data-lyrics-container="true"[^>]*>(.*?)</div>',
                    page.text,
                    flags=re.DOTALL | re.IGNORECASE,
                )
                if not blocks:
                    return None
                cleaned_parts: list[str] = []
                for blk in blocks:
                    part = re.sub(r"<br\s*/?>", "\n", blk, flags=re.IGNORECASE)
                    part = re.sub(r"<[^>]+>", "", part)
                    part = html.unescape(part).strip()
                    if part:
                        cleaned_parts.append(part)
                plain_text = "\n\n".join(cleaned_parts).strip()
                if len(plain_text) < 20:
                    return None
                m_title = str(chosen.get("title") or clean_t)
                m_artist = str((chosen.get("primary_artist") or {}).get("name") or clean_a)
                if track_id:
                    try:
                        update_track_lyrics(int(track_id), None, plain_text, "genius")
                    except Exception:
                        pass
                return _build_response(
                    lrc_text=None,
                    plain_text=plain_text,
                    source="genius",
                    lrclib_id=syn_id,
                    matched_title=m_title,
                    matched_artist=m_artist,
                )
        except Exception:
            return None

    # Source 1: Official Yandex Music Synced LRC (when token is configured)
    ym_res = _fetch_yandex_lyrics()
    if ym_res and ym_res.get("synced"):
        return ym_res

    candidates: list[dict[str, Any]] = []
    seen_ids: set[int] = set()

    def _add_candidate(item: dict[str, Any]) -> None:
        item_id = item.get("id")
        if isinstance(item_id, int):
            if item_id in exclude_set or item_id in seen_ids:
                return
            seen_ids.add(item_id)
        candidates.append(item)

    with httpx.Client(
        proxy=proxy,
        timeout=httpx.Timeout(10.0, connect=6.0),
        headers={"User-Agent": _USER_AGENT},
        follow_redirects=True,
    ) as client:
        # 3a. Exact lookup via /api/get when artist is known and not cycling variants
        if clean_a and not exclude_set:
            params: dict[str, Any] = {
                "track_name": clean_t,
                "artist_name": clean_a,
            }
            if album and album.lower() not in ("unknown album", "youtube", "онлайн-поток"):
                params["album_name"] = album
            if duration and duration > 0:
                params["duration"] = int(round(duration))
            try:
                resp = client.get(f"{_LRCLIB_BASE}/get", params=params)
                if resp.status_code == 200:
                    data = resp.json()
                    if isinstance(data, dict) and data.get("syncedLyrics"):
                        _add_candidate(data)
            except Exception:
                pass

        # 3b. Search fallback via /api/search
        has_synced_exact = any(isinstance(c.get("syncedLyrics"), str) and c["syncedLyrics"].strip() for c in candidates)
        if not has_synced_exact or exclude_set:
            search_params_list: list[dict[str, str]] = []
            if clean_a:
                search_params_list.append({"track_name": clean_t, "artist_name": clean_a})
                search_params_list.append({"q": f"{clean_a} {clean_t}"})
            else:
                search_params_list.append({"q": clean_t})

            for sp in search_params_list:
                try:
                    resp = client.get(f"{_LRCLIB_BASE}/search", params=sp)
                    if resp.status_code == 200:
                        arr = resp.json()
                        if isinstance(arr, list):
                            for entry in arr:
                                if isinstance(entry, dict):
                                    _add_candidate(entry)
                except Exception:
                    continue
                if any(isinstance(c.get("syncedLyrics"), str) and c["syncedLyrics"].strip() for c in candidates):
                    break

    def _fetch_lyrics_ovh() -> dict[str, Any] | None:
        if not clean_a or not clean_t:
            return None
        try:
            url = f"https://api.lyrics.ovh/v1/{quote(clean_a)}/{quote(clean_t)}"
            with httpx.Client(proxy=proxy, timeout=httpx.Timeout(3.5, connect=2.5), follow_redirects=True) as ovh:
                r = ovh.get(url)
                if r.status_code == 200:
                    data = r.json()
                    txt = data.get("lyrics")
                    if isinstance(txt, str) and txt.strip():
                        return _build_response(
                            lrc_text=None,
                            plain_text=txt.strip(),
                            source="lyrics.ovh",
                            matched_title=clean_t,
                            matched_artist=clean_a,
                        )
        except Exception:
            return None
        return None

    scored: list[tuple[float, dict[str, Any]]] = []
    if candidates:
        scored = sorted(
            (
                (_score_lrclib_item(c, clean_t, clean_a, float(duration or 0)), c)
                for c in candidates
            ),
            key=lambda pair: pair[0],
            reverse=True,
        )

    best_score = scored[0][0] if scored else -100.0
    best = scored[0][1] if scored else None
    best_lrc = best.get("syncedLyrics") if (best and isinstance(best.get("syncedLyrics"), str)) else None
    best_plain = best.get("plainLyrics") if (best and isinstance(best.get("plainLyrics"), str)) else None
    min_score = 52.0 if (best_lrc and best_lrc.strip()) else 34.0

    # Extra fallback: track-only LRCLIB search when artist may be a YouTube/SoundCloud uploader name
    if (not best or best_score < min_score) and clean_t:
        extra_cands: list[dict[str, Any]] = []
        try:
            with httpx.Client(
                proxy=proxy,
                timeout=httpx.Timeout(6.0, connect=4.0),
                headers={"User-Agent": _USER_AGENT},
                follow_redirects=True,
            ) as client:
                r = client.get(f"{_LRCLIB_BASE}/search", params={"track_name": clean_t})
                if r.status_code == 200 and isinstance(r.json(), list):
                    for entry in r.json():
                        if isinstance(entry, dict):
                            eid = entry.get("id")
                            if isinstance(eid, int) and (eid in exclude_set or eid in seen_ids):
                                continue
                            extra_cands.append(entry)
        except Exception:
            pass

        if extra_cands:
            extra_scored = sorted(
                (
                    (_score_lrclib_item(c, clean_t, clean_a, float(duration or 0)), c)
                    for c in extra_cands
                ),
                key=lambda pair: pair[0],
                reverse=True,
            )
            if extra_scored and extra_scored[0][0] >= 34.0:
                best_score_cand, best_cand = extra_scored[0]
                cand_artist = str(best_cand.get("artistName") or "")
                cand_title = str(best_cand.get("trackName") or best_cand.get("name") or "")
                cand_dur = float(best_cand.get("duration") or 0)
                artist_ok = (not clean_a) or _tokens_overlap(clean_a, cand_artist)
                strict_dur_ok = (
                    duration > 20
                    and _norm_lrc(cand_title) == _norm_lrc(clean_t)
                    and cand_dur > 0
                    and abs(cand_dur - float(duration)) <= 5.0
                )
                if artist_ok or strict_dur_ok:
                    best_score, best = best_score_cand, best_cand
            elif duration and duration > 20:
                # Exact title + duration within 5s fallback (ignoring mismatched uploader artist)
                t_low = _norm_lrc(clean_t)
                dur_matches = [
                    c for c in extra_cands
                    if _norm_lrc(str(c.get("trackName") or c.get("name") or "")) == t_low
                    and float(c.get("duration") or 0) > 0
                    and abs(float(c.get("duration") or 0) - float(duration)) <= 5.0
                    and (c.get("syncedLyrics") or c.get("plainLyrics"))
                ]
                if dur_matches:
                    dur_matches.sort(key=lambda c: (0 if c.get("syncedLyrics") else 1, abs(float(c.get("duration") or 0) - float(duration))))
                    best = dur_matches[0]
                    best_score = 55.0

    best_lrc = best.get("syncedLyrics") if (best and isinstance(best.get("syncedLyrics"), str)) else None
    best_plain = best.get("plainLyrics") if (best and isinstance(best.get("plainLyrics"), str)) else None
    min_score = 52.0 if (best_lrc and best_lrc.strip()) else 34.0

    if not best or best_score < min_score or not (best_lrc and best_lrc.strip()):
        # Source 3: NetEase Cloud Music Synced LRC
        netease_res = _fetch_netease_lyrics()
        if netease_res and netease_res.get("synced"):
            return netease_res

    if not best or best_score < min_score:
        # Source 4: Yandex plain fallback (if we found one above) or Genius
        if ym_res and ym_res.get("found"):
            return ym_res
        genius_res = _fetch_genius_lyrics()
        if genius_res and genius_res.get("found"):
            return genius_res
        # Source 5: lyrics.ovh
        ovh_res = _fetch_lyrics_ovh()
        if ovh_res:
            return ovh_res
        return {"found": False, "synced": False, "lines": [], "message": "Официальный текст песни не найден"}
    best_id = best.get("id") if isinstance(best.get("id"), int) else None

    if track_id:
        try:
            update_track_lyrics(int(track_id), best_lrc, best_plain, "lrclib")
        except Exception:
            pass

    return _build_response(
        lrc_text=best_lrc,
        plain_text=best_plain,
        source="lrclib",
        lrclib_id=best_id,
        matched_title=best.get("trackName") or best.get("name"),
        matched_artist=best.get("artistName"),
    )
