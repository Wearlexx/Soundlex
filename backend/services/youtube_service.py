from __future__ import annotations

import re
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any, Callable

from urllib.parse import unquote
import httpx
import yt_dlp

_CLOUD_API_URL = "https://2-26-80-220.sslip.io"

from services.ffmpeg_utils import embed_id3_tags, find_ffmpeg, get_audio_duration
from services.image_utils import download_and_process_cover
from services.text_utils import clean_artist_name, clean_youtube_title, sanitize_filename

ProgressCb = Callable[[str, float], None]


def _pick_best_thumbnail(info: dict[str, Any]) -> str | None:
    thumb = info.get("thumbnail")
    if isinstance(thumb, str) and thumb.startswith("http"):
        return thumb
    thumbs = info.get("thumbnails")
    if isinstance(thumbs, list) and thumbs:
        best = max(
            (t for t in thumbs if isinstance(t, dict) and t.get("url")),
            key=lambda t: (t.get("width") or 0) * (t.get("height") or 0),
            default=None,
        )
        if best:
            return best.get("url")
    return None


def _detect_js_runtimes() -> dict[str, dict[str, str]]:
    runtimes: dict[str, dict[str, str]] = {}
    for runtime_name, binary_name in (
        ("deno", "deno"),
        ("node", "node"),
        ("bun", "bun"),
        ("quickjs", "qjs"),
    ):
        found = shutil.which(binary_name)
        if found:
            runtimes[runtime_name] = {"path": found}
    return runtimes


def _is_youtube_url(url: str) -> bool:
    lower = (url or "").lower()
    return lower.startswith("ytsearch") or "youtube.com" in lower or "youtu.be" in lower


def _is_permanent_unavailable_error(exc: Exception) -> bool:
    lower = str(exc).lower()
    return any(
        tok in lower
        for tok in (
            "private video",
            "video unavailable",
            "has been removed",
            "copyright",
            "account associated",
            "sign in to confirm your age",
            "age-restricted",
            "members-only",
            "unsupported url",
        )
    )


def _base_ydl_opts(proxy: str | None = None) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": False,
        "geo_bypass": True,
        "socket_timeout": 15,
        "retries": 2,
        "fragment_retries": 3,
        "extractor_retries": 2,
        "concurrent_fragment_downloads": 1,
        "noprogress": True,
    }
    js_runtimes = _detect_js_runtimes()
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes
    ffmpeg = find_ffmpeg()
    if ffmpeg:
        opts["ffmpeg_location"] = ffmpeg
    if proxy and proxy.strip():
        opts["proxy"] = proxy.strip()
    return opts


def inspect_youtube(url: str, proxy: str | None = None) -> dict[str, Any]:
    opts = _base_ydl_opts(proxy)
    opts["extract_flat"] = "in_playlist"
    opts["skip_download"] = True

    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)

    if not info:
        raise RuntimeError("Не удалось получить информацию с YouTube")

    if info.get("_type") == "playlist" or "entries" in info:
        entries = [e for e in (info.get("entries") or []) if e]
        tracks = []
        for entry in entries:
            entry_url = entry.get("url") or entry.get("webpage_url")
            if entry_url and not str(entry_url).startswith("http"):
                entry_url = f"https://www.youtube.com/watch?v={entry_url}"
            if not entry_url:
                continue
            raw_title = entry.get("title") or "Untitled"
            uploader = entry.get("artist") or entry.get("uploader") or entry.get("channel")
            clean_title, clean_artist = clean_youtube_title(raw_title, uploader)
            tracks.append(
                {
                    "url": entry_url,
                    "title": clean_title,
                    "artist": clean_artist,
                    "album": info.get("title") or "YouTube Playlist",
                    "duration": float(entry.get("duration") or 0),
                    "thumbnail": _pick_best_thumbnail(entry),
                }
            )
        return {
            "kind": "playlist",
            "title": info.get("title") or "YouTube Playlist",
            "thumbnail": _pick_best_thumbnail(info),
            "tracks": tracks,
        }

    raw_title = info.get("track") or info.get("title") or "Untitled"
    uploader = info.get("artist") or info.get("uploader") or info.get("channel")
    clean_title, clean_artist = clean_youtube_title(raw_title, uploader)
    if info.get("artist"):
        clean_artist = clean_artist_name(info["artist"])

    return {
        "kind": "track",
        "title": clean_title,
        "artist": clean_artist,
        "album": info.get("album") or "YouTube",
        "duration": float(info.get("duration") or 0),
        "thumbnail": _pick_best_thumbnail(info),
        "url": info.get("webpage_url") or url,
    }


_NON_MUSIC_TERMS = (
    "обзор", "реакция", "реакции", "разбор", "интервью", "подкаст", "стрим",
    "прохождение", "история создания", "смысл песни", "перевод песни", "урок",
    "аккорды", "на гитаре", "на пианино", "тир лист", "влог", "трейлер",
    "подборка", "мнение", "критика", "review", "reaction", "reacts to",
    "explained", "breakdown", "interview", "podcast", "vlog", "trailer",
    "gameplay", "walkthrough", "tutorial", "lesson", "how to play", "chords",
    "guitar tab", "piano tutorial", "unboxing", "tier list", "ranking",
    "commentary", "behind the scenes", "making of", "documentary", "essay",
    "analysis", "parody", "reaction video",
)

_BAD_AUDIO_TERMS = (
    "full album", "1 hour", "2 hours", "compilation", "megamix", "mashup mix",
    "playlist", "сборник", "плейлист", "альбом целиком", "1 час", "nonstop",
)

_VERSION_PENALTY_TERMS = (
    "remix", "slowed", "nightcore", "sped up", "speed up", "cover",
    "karaoke", "instrumental", "acoustic", "live", "8d", "bass boosted",
    "reverb",
)


def _score_audio_candidate(
    entry: dict[str, Any], artist: str, title: str, expected_duration: float
) -> float:
    cand_title = str(entry.get("title") or "").lower()
    cand_uploader = str(entry.get("uploader") or entry.get("channel") or "").lower()
    cand_dur = float(entry.get("duration") or 0.0)
    req_low = f"{artist} {title}".lower()

    for term in _NON_MUSIC_TERMS:
        if term in cand_title and term not in req_low:
            return -999.0

    if expected_duration > 15.0 and cand_dur > 0.0:
        if cand_dur > max(expected_duration * 1.45, expected_duration + 45.0):
            return -999.0
        if cand_dur < expected_duration * 0.55:
            return -999.0
    elif cand_dur > 540.0 and "mix" not in req_low and "hour" not in req_low and "live" not in req_low:
        return -999.0

    score = 0.0
    t_low = (title or "").strip().lower()
    t_tokens = [w for w in re.split(r"[^a-zа-яё0-9]+", t_low) if len(w) >= 2]
    a_tokens = [w for w in re.split(r"[^a-zа-яё0-9]+", (artist or "").lower()) if len(w) >= 2]
    title_hits = 0
    for w in t_tokens:
        if w in cand_title:
            score += 20.0
            title_hits += 1
    if t_tokens and title_hits == 0:
        return -999.0
    if len(t_tokens) >= 2 and (title_hits / len(t_tokens)) < 0.5:
        score -= 70.0
    if t_low and len(t_low) >= 3 and t_low in cand_title:
        score += 30.0

    artist_hits = 0
    for w in a_tokens:
        if w in cand_title or w in cand_uploader:
            score += 18.0
            artist_hits += 1
    if a_tokens and artist_hits == 0:
        score -= 60.0

    if "official audio" in cand_title:
        score += 18.0
    elif "official" in cand_title:
        score += 10.0
    if cand_uploader.endswith("- topic") or "vevo" in cand_uploader:
        score += 35.0
    elif "topic" in cand_uploader:
        score += 15.0
    if artist and (artist.lower() in cand_uploader):
        score += 20.0

    for term in _VERSION_PENALTY_TERMS:
        if term in cand_title and term not in req_low:
            score -= 22.0
    for term in _BAD_AUDIO_TERMS:
        if term in cand_title and term.strip() not in req_low:
            score -= 80.0

    if expected_duration > 15.0 and cand_dur > 0.0:
        diff = abs(cand_dur - expected_duration)
        if diff <= 8.0:
            score += 65.0
        elif diff <= 18.0:
            score += 45.0
        elif diff <= 35.0:
            score += 20.0
    return score


def pick_best_youtube_url(
    query: str,
    artist: str = "",
    title: str = "",
    expected_duration: float = 0.0,
    proxy: str | None = None,
) -> str | None:
    clean_q = (query or "").strip()
    if not clean_q:
        return None
    a = (artist or "").strip()
    t = (title or "").strip()
    if not t and " - " in clean_q:
        parts = clean_q.split(" - ", 1)
        if not a:
            a = parts[0].strip()
        t = re.sub(r"\s+(?:official\s+)?audio$", "", parts[1], flags=re.IGNORECASE).strip()
    elif not t:
        t = re.sub(r"\s+(?:official\s+)?audio$", "", clean_q, flags=re.IGNORECASE).strip()

    searches = [f"ytsearch6:{clean_q}"]
    sc_q = f"{a} {t}".strip()
    if sc_q:
        searches.append(f"scsearch4:{sc_q}")

    for spec in searches:
        try:
            opts = _base_ydl_opts(proxy)
            opts.update({
                "quiet": True,
                "no_warnings": True,
                "skip_download": True,
                "extract_flat": "in_playlist",
                "socket_timeout": 10,
                "retries": 1,
            })
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(spec, download=False)
            entries = [e for e in ((info or {}).get("entries") or []) if isinstance(e, dict)]
            ranked: list[tuple[float, str]] = []
            for e in entries:
                sc = _score_audio_candidate(e, a, t, expected_duration)
                if sc < 15.0:
                    continue
                raw_u = str(e.get("webpage_url") or e.get("url") or "").strip()
                vid = str(e.get("id") or "").strip()
                if not raw_u.startswith("http") and re.match(r"^[A-Za-z0-9_-]{11}$", vid):
                    raw_u = f"https://www.youtube.com/watch?v={vid}"
                if raw_u.startswith("http"):
                    ranked.append((sc, raw_u))
            if ranked:
                ranked.sort(key=lambda x: x[0], reverse=True)
                return ranked[0][1]
        except Exception:
            continue
    return None


def download_youtube_track(
    url: str,
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
    override_title: str | None = None,
    override_artist: str | None = None,
    override_album: str | None = None,
    override_cover_url: str | None = None,
    crop_cover_square: bool = True,
    expected_duration: float = 0.0,
) -> dict[str, Any]:
    if url.lower().startswith(("ytsearch", "scsearch")):
        q_part = url.split(":", 1)[1].strip() if ":" in url else url
        if progress_cb:
            progress_cb("Подбор точного трека...", 3.0)
        best_url = pick_best_youtube_url(
            q_part,
            artist=override_artist or "",
            title=override_title or "",
            expected_duration=float(expected_duration or 0.0),
            proxy=proxy,
        )
        if not best_url:
            raise RuntimeError(
                f"Не удалось найти точный аудио-трек для «{override_artist or ''} - {override_title or q_part}»"
            )
        url = best_url

    out_dir = Path(music_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="sw-yt-"))

    def _hook(d: dict[str, Any]) -> None:
        if not progress_cb:
            return
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            frag_idx = d.get("fragment_index") or 0
            frag_cnt = d.get("fragment_count") or 0
            if total > 0:
                pct = downloaded / total * 80.0
            elif frag_cnt > 0:
                pct = frag_idx / frag_cnt * 80.0
            else:
                pct = 15.0
            progress_cb("Извлечение аудио...", min(80.0, max(5.0, pct)))
        elif status == "finished":
            progress_cb("Конвертация в MP3...", 85.0)

    def _clear_tmp_dir() -> None:
        for entry in tmp_dir.iterdir():
            try:
                if entry.is_dir():
                    shutil.rmtree(entry, ignore_errors=True)
                else:
                    entry.unlink(missing_ok=True)
            except Exception:
                pass

    try:
        common_opts = {
            "outtmpl": str(tmp_dir / "%(id)s.%(ext)s"),
            "noplaylist": True,
            "progress_hooks": [_hook],
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "320",
                }
            ],
            "postprocessor_args": {"FFmpegExtractAudio": ["-b:a", "320k", "-ar", "44100", "-ac", "2"]},
        }

        if _is_youtube_url(url):
            strategies: list[dict[str, Any]] = [
                # 1. Primary (fast DASH + JS runtime; fail fast on 403 into HLS fallback)
                {"format": "bestaudio/best", "retries": 1},
                # 2. HLS m3u8 audio fallback (403-proof, bypasses stale yt-dlp cache)
                {
                    "format": "bestaudio[protocol*=m3u8]/bestaudio[protocol=m3u8_native]/bestaudio/best",
                    "cachedir": False,
                },
                # 3. Alternate client + m4a/HLS fallback
                {
                    "format": "bestaudio[ext=m4a]/bestaudio[protocol*=m3u8]/best[protocol*=m3u8]/bestaudio/best",
                    "extractor_args": {"youtube": {"player_client": ["visionos", "mweb", "android_vr"]}},
                    "cachedir": False,
                },
                # 4. Last-resort muxed HLS/progressive fallback
                {"format": "best[protocol*=m3u8]/best", "cachedir": False},
            ]
        else:
            strategies = [{"format": "bestaudio/best"}]

        if progress_cb:
            progress_cb("Извлечение аудио...", 5.0)

        info: dict[str, Any] | None = None
        last_exc: Exception | None = None

        for attempt_idx, strategy in enumerate(strategies):
            if attempt_idx > 0:
                _clear_tmp_dir()
                if progress_cb:
                    progress_cb("Повторная попытка (обход 403)...", 10.0)

            opts = _base_ydl_opts(proxy)
            opts.update(common_opts)
            opts.update(strategy)

            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    extracted = ydl.extract_info(url, download=True)
                if not extracted:
                    raise RuntimeError("yt-dlp не вернул данные о треке")
                info = extracted
                break
            except Exception as exc:
                last_exc = exc
                if _is_permanent_unavailable_error(exc) or attempt_idx >= len(strategies) - 1:
                    raise
                time.sleep(0.8)

        if not info:
            if last_exc:
                raise last_exc
            raise RuntimeError("yt-dlp не вернул данные о треке")

        # Handle ytsearch1: / scsearch1: returning a playlist wrapper (including empty entries)
        if "entries" in info:
            entries = [e for e in (info.get("entries") or []) if e]
            if not entries:
                raise RuntimeError("Не удалось найти подходящее аудио")
            info = entries[0]

        mp3_candidates = list(tmp_dir.glob("*.mp3"))
        if not mp3_candidates:
            raise RuntimeError("MP3-файл не был создан после конвертации ffmpeg")
        src_mp3 = mp3_candidates[0]

        raw_title = info.get("track") or info.get("title") or "Untitled"
        uploader = info.get("artist") or info.get("uploader") or info.get("channel")
        clean_title, clean_artist = clean_youtube_title(raw_title, uploader)
        if info.get("artist"):
            clean_artist = clean_artist_name(info["artist"])

        title = (override_title or clean_title).strip() or "Untitled"
        artist = (override_artist or clean_artist).strip() or "Unknown Artist"
        album = (override_album or info.get("album") or "YouTube").strip() or "YouTube"

        if progress_cb:
            progress_cb("Обработка обложки 1:1..." if crop_cover_square else "Сохранение обложки...", 92.0)

        thumb_url = override_cover_url or _pick_best_thumbnail(info)
        cover_path = download_and_process_cover(
            thumb_url,
            cache_key=info.get("webpage_url") or url,
            covers_dir=covers_dir,
            crop_square=crop_cover_square,
            proxy=proxy,
        )

        file_stem = sanitize_filename(f"{artist} - {title}")
        final_mp3 = out_dir / f"{file_stem}.mp3"
        shutil.move(str(src_mp3), str(final_mp3))

        embed_id3_tags(str(final_mp3), title=title, artist=artist, album=album, cover_path=cover_path)
        duration = get_audio_duration(str(final_mp3)) or float(info.get("duration") or 0)

        if progress_cb:
            progress_cb("Готово", 100.0)

        return {
            "title": title,
            "artist": artist,
            "album": album,
            "duration": duration,
            "file_path": str(final_mp3),
            "cover_path": cover_path,
            "public_cover_url": thumb_url if isinstance(thumb_url, str) and thumb_url.startswith(("http://", "https://")) else None,
            "source_url": info.get("webpage_url") or url,
        }
    except Exception as direct_exc:
        if proxy or _is_permanent_unavailable_error(direct_exc):
            raise
        # Cloud DE fallback for VPN-free MP3 downloads
        if progress_cb:
            progress_cb("Загрузка через облачный сервер DE...", 25.0)
        payload: dict[str, Any] = {
            "url": url if url.startswith(("http://", "https://")) else None,
            "query": None if url.startswith(("http://", "https://")) else url,
            "title": override_title or "",
            "artist": override_artist or "",
        }
        with httpx.Client(timeout=httpx.Timeout(120.0, connect=8.0), follow_redirects=True) as client:
            with client.stream("POST", f"{_CLOUD_API_URL}/api/cloud/download-audio", json=payload) as resp:
                if resp.status_code != 200:
                    raise direct_exc
                hdr_title = unquote(resp.headers.get("x-track-title") or "").strip()
                hdr_artist = unquote(resp.headers.get("x-track-artist") or "").strip()
                try:
                    hdr_dur = float(resp.headers.get("x-track-duration") or 0.0)
                except ValueError:
                    hdr_dur = 0.0
                title = (override_title or hdr_title or "Untitled").strip() or "Untitled"
                artist = (override_artist or hdr_artist or "Unknown Artist").strip() or "Unknown Artist"
                album = (override_album or "YouTube").strip() or "YouTube"
                file_stem = sanitize_filename(f"{artist} - {title}")
                final_mp3 = out_dir / f"{file_stem}.mp3"
                tmp_mp3 = tmp_dir / "cloud.mp3"
                with tmp_mp3.open("wb") as fh:
                    for chunk in resp.iter_bytes(chunk_size=65536):
                        if chunk:
                            fh.write(chunk)
                if tmp_mp3.stat().st_size < 16384:
                    raise direct_exc
                shutil.move(str(tmp_mp3), str(final_mp3))

        if progress_cb:
            progress_cb("Обработка обложки 1:1..." if crop_cover_square else "Сохранение обложки...", 92.0)
        cover_path = download_and_process_cover(
            override_cover_url,
            cache_key=url,
            covers_dir=covers_dir,
            crop_square=crop_cover_square,
            proxy=proxy,
        )
        embed_id3_tags(str(final_mp3), title=title, artist=artist, album=album, cover_path=cover_path)
        duration = get_audio_duration(str(final_mp3)) or hdr_dur
        if progress_cb:
            progress_cb("Готово", 100.0)
        return {
            "title": title,
            "artist": artist,
            "album": album,
            "duration": duration,
            "file_path": str(final_mp3),
            "cover_path": cover_path,
            "public_cover_url": override_cover_url if isinstance(override_cover_url, str) and override_cover_url.startswith(("http://", "https://")) else None,
            "source_url": url,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
