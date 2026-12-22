from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

from mutagen.id3 import ID3

from services.ffmpeg_utils import embed_id3_tags, find_ffmpeg, get_audio_duration
from services.image_utils import download_and_process_cover, save_cover_bytes
from services.text_utils import sanitize_filename

ProgressCb = Callable[[str, float], None]


def _spotdl_env(proxy: str | None) -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    if proxy and proxy.strip():
        env["HTTP_PROXY"] = proxy.strip()
        env["HTTPS_PROXY"] = proxy.strip()
        env["ALL_PROXY"] = proxy.strip()
    return env


def _base_spotdl_cmd(proxy: str | None) -> list[str]:
    cmd = [sys.executable, "-m", "spotdl"]
    if proxy and proxy.strip():
        cmd.extend(["--proxy", proxy.strip()])
    return cmd


def inspect_spotify(url: str, proxy: str | None = None) -> dict[str, Any]:
    tmp_dir = Path(tempfile.mkdtemp(prefix="sw-sp-meta-"))
    save_file = tmp_dir / "meta.spotdl"
    try:
        cmd = _base_spotdl_cmd(proxy) + [
            "save",
            url,
            "--save-file",
            str(save_file),
            "--simple-tui",
        ]
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_spotdl_env(proxy),
            timeout=120,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if res.returncode != 0 or not save_file.exists():
            err = res.stderr.decode("utf-8", errors="ignore")[-400:]
            raise RuntimeError(f"spotdl не смог получить метаданные Spotify: {err}")

        raw_items = json.loads(save_file.read_text(encoding="utf-8"))
        if not isinstance(raw_items, list) or not raw_items:
            raise RuntimeError("Spotify вернул пустой список треков")

        is_playlist = "/playlist/" in url.lower() or "/album/" in url.lower() or len(raw_items) > 1
        tracks = []
        for item in raw_items:
            artists = item.get("artists") or []
            artist = ", ".join(artists) if isinstance(artists, list) and artists else item.get("artist") or "Unknown Artist"
            tracks.append(
                {
                    "url": item.get("url") or url,
                    "title": (item.get("name") or item.get("title") or "Untitled").strip(),
                    "artist": artist.strip(),
                    "album": (item.get("album_name") or "Spotify").strip(),
                    "duration": float(item.get("duration") or 0),
                    "thumbnail": item.get("cover_url"),
                }
            )

        if is_playlist:
            first = raw_items[0]
            playlist_name = first.get("list_name") or first.get("album_name") or "Spotify Playlist"
            return {
                "kind": "playlist",
                "title": playlist_name,
                "thumbnail": first.get("cover_url"),
                "tracks": tracks,
            }

        single = tracks[0]
        return {"kind": "track", **single}
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def download_spotify_track(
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
    out_dir = Path(music_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix="sw-sp-dl-"))
    ffmpeg = find_ffmpeg()

    try:
        if progress_cb:
            progress_cb("Извлечение аудио через spotdl...", 15.0)

        cmd = _base_spotdl_cmd(proxy) + [
            "download",
            url,
            "--format",
            "mp3",
            "--bitrate",
            "320k",
            "--output",
            str(tmp_dir / "{artists} - {title}.{output-ext}"),
            "--simple-tui",
        ]
        if ffmpeg:
            cmd.extend(["--ffmpeg", ffmpeg])

        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_spotdl_env(proxy),
            timeout=300,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        mp3_files = list(tmp_dir.glob("*.mp3"))
        if not mp3_files:
            err = res.stderr.decode("utf-8", errors="ignore")[-400:]
            raise RuntimeError(f"spotdl не смог скачать трек Spotify: {err}")

        if progress_cb:
            progress_cb("Конвертация в MP3...", 85.0)

        src_mp3 = mp3_files[0]
        title = override_title or src_mp3.stem
        artist = override_artist or "Unknown Artist"
        album = override_album or "Spotify"
        cover_path: str | None = None

        try:
            tags = ID3(str(src_mp3))
            if not override_title and tags.get("TIT2"):
                title = str(tags["TIT2"].text[0])
            if not override_artist and tags.get("TPE1"):
                artist = str(tags["TPE1"].text[0])
            if not override_album and tags.get("TALB"):
                album = str(tags["TALB"].text[0])
            apic_frames = tags.getall("APIC")
            if apic_frames:
                cover_path = save_cover_bytes(
                    apic_frames[0].data,
                    cache_key=url,
                    covers_dir=covers_dir,
                    crop_square=False,
                )
        except Exception:
            pass

        if not cover_path and override_cover_url:
            cover_path = download_and_process_cover(
                override_cover_url,
                cache_key=url,
                covers_dir=covers_dir,
                crop_square=False,
                proxy=proxy,
            )

        final_mp3 = out_dir / f"{sanitize_filename(f'{artist} - {title}')}.mp3"
        shutil.move(str(src_mp3), str(final_mp3))
        embed_id3_tags(str(final_mp3), title=title, artist=artist, album=album, cover_path=cover_path)
        duration = get_audio_duration(str(final_mp3))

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
