from __future__ import annotations

import shutil
import tempfile
from pathlib import Path
from typing import Any, Callable

import yt_dlp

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


def _base_ydl_opts(proxy: str | None = None) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": False,
        "geo_bypass": True,
    }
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
) -> dict[str, Any]:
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
            pct = (downloaded / total * 80.0) if total > 0 else 15.0
            progress_cb("Извлечение аудио...", min(80.0, max(5.0, pct)))
        elif status == "finished":
            progress_cb("Конвертация в MP3...", 85.0)

    try:
        opts = _base_ydl_opts(proxy)
        opts.update(
            {
                "format": "bestaudio/best",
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
        )

        if progress_cb:
            progress_cb("Извлечение аудио...", 5.0)

        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)

        if not info:
            raise RuntimeError("yt-dlp не вернул данные о треке")

        # Handle ytsearch1: returning a playlist wrapper with 1 entry
        if "entries" in info and info["entries"]:
            info = next((e for e in info["entries"] if e), None)
            if not info:
                raise RuntimeError("Не удалось найти подходящее аудио")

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
            "source_url": info.get("webpage_url") or url,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
