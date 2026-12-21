from __future__ import annotations

from typing import Any

import yt_dlp

from services.text_utils import clean_artist_name
from services.youtube_service import ProgressCb, _base_ydl_opts, _pick_best_thumbnail, download_youtube_track


def _upgrade_soundcloud_cover(url: str | None) -> str | None:
    if not url:
        return None
    for marker in ("-large.", "-small.", "-badge.", "-tiny.", "-mini."):
        if marker in url:
            return url.replace(marker, "-t500x500.")
    return url


def inspect_soundcloud(url: str, proxy: str | None = None) -> dict[str, Any]:
    opts = _base_ydl_opts(proxy)
    opts["extract_flat"] = "in_playlist"
    opts["skip_download"] = True

    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)

    if not info:
        raise RuntimeError("Не удалось получить информацию с SoundCloud")

    if info.get("_type") == "playlist" or "entries" in info:
        entries = [e for e in (info.get("entries") or []) if e]
        tracks = []
        for entry in entries:
            entry_url = entry.get("url") or entry.get("webpage_url")
            if not entry_url:
                continue
            tracks.append(
                {
                    "url": entry_url,
                    "title": (entry.get("title") or "Untitled").strip(),
                    "artist": clean_artist_name(entry.get("uploader") or entry.get("artist")),
                    "album": info.get("title") or "SoundCloud Set",
                    "duration": float(entry.get("duration") or 0),
                    "thumbnail": _upgrade_soundcloud_cover(_pick_best_thumbnail(entry)),
                }
            )
        return {
            "kind": "playlist",
            "title": info.get("title") or "SoundCloud Playlist",
            "thumbnail": _upgrade_soundcloud_cover(_pick_best_thumbnail(info)),
            "tracks": tracks,
        }

    return {
        "kind": "track",
        "title": (info.get("title") or "Untitled").strip(),
        "artist": clean_artist_name(info.get("uploader") or info.get("artist")),
        "album": info.get("album") or "SoundCloud",
        "duration": float(info.get("duration") or 0),
        "thumbnail": _upgrade_soundcloud_cover(_pick_best_thumbnail(info)),
        "url": info.get("webpage_url") or url,
    }


def download_soundcloud_track(
    url: str,
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
    override_title: str | None = None,
    override_artist: str | None = None,
    override_album: str | None = None,
    override_cover_url: str | None = None,
) -> dict[str, Any]:
    return download_youtube_track(
        url=url,
        music_dir=music_dir,
        covers_dir=covers_dir,
        proxy=proxy,
        progress_cb=progress_cb,
        override_title=override_title,
        override_artist=override_artist,
        override_album=override_album or "SoundCloud",
        override_cover_url=_upgrade_soundcloud_cover(override_cover_url),
        crop_cover_square=False,  # SoundCloud artwork is already square
    )
