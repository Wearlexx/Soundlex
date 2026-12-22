from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import httpx
from mutagen.flac import FLAC, Picture
from mutagen.mp4 import MP4, MP4Cover

from config import COVERS_DIR
from database import get_track, update_track_metadata
from services.ffmpeg_utils import embed_id3_tags
from services.image_utils import crop_local_image_to_square, download_and_process_cover

_NOISE_BRACKET_RE = re.compile(
    r"[\(\[\{][^\)\]\}]*(?:slowed|reverb|nightcore|sped\s*up|speed\s*up|official|video|music\s*video|audio|lyrics?|visualizer|bass\s*boost(?:ed)?|8d|hq|hd|4k|remaster(?:ed)?|version|edit|looped|feat\.?|ft\.?|featuring|prod\.?)[^\)\]\}]*[\)\]\}]",
    re.IGNORECASE,
)


def _clean_search_query(raw: str) -> str:
    cleaned = _NOISE_BRACKET_RE.sub(" ", raw or "")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -–—|:;,")
    return cleaned or (raw or "").strip()


def search_itunes_covers(
    query: str,
    proxy: str | None = None,
    limit: int = 6,
) -> list[dict[str, str]]:
    clean_q = _clean_search_query(query)
    if not clean_q:
        return []

    safe_limit = max(1, min(12, int(limit)))
    client_kwargs: dict[str, Any] = {
        "timeout": 10.0,
        "follow_redirects": True,
        "headers": {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Soundlex/0.3.0"
        },
    }
    if proxy and proxy.strip():
        client_kwargs["proxy"] = proxy.strip()

    try:
        with httpx.Client(**client_kwargs) as client:
            resp = client.get(
                "https://itunes.apple.com/search",
                params={"term": clean_q, "entity": "song", "limit": safe_limit},
            )
            resp.raise_for_status()
            payload = resp.json()
    except Exception:
        return []

    results: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for item in payload.get("results") or []:
        if not isinstance(item, dict):
            continue
        raw_art = str(item.get("artworkUrl100") or "").strip()
        if not raw_art:
            continue
        high_res = raw_art.replace("100x100bb", "600x600bb").replace("100x100", "600x600")
        if high_res.startswith("http://"):
            high_res = "https://" + high_res[len("http://") :]
        if high_res in seen_urls:
            continue
        seen_urls.add(high_res)
        results.append(
            {
                "title": str(item.get("trackName") or "").strip(),
                "artist": str(item.get("artistName") or "").strip(),
                "album": str(item.get("collectionName") or "").strip(),
                "artworkUrl": high_res,
                "previewUrl": raw_art,
            }
        )
    return results


def _write_tags_to_audio_file(
    file_path: str,
    title: str,
    artist: str,
    album: str,
    cover_path: str | None = None,
) -> bool:
    target = Path(file_path)
    if not target.exists() or not target.is_file():
        return False

    ext = target.suffix.lower()
    cover_bytes: bytes | None = None
    cover_mime = "image/jpeg"
    if cover_path and Path(cover_path).exists():
        cover_bytes = Path(cover_path).read_bytes()
        if cover_path.lower().endswith(".png"):
            cover_mime = "image/png"

    try:
        if ext == ".mp3":
            embed_id3_tags(
                str(target),
                title=title,
                artist=artist,
                album=album,
                cover_path=cover_path,
            )
            return True

        if ext in (".m4a", ".mp4", ".aac"):
            audio = MP4(str(target))
            audio["\xa9nam"] = [title]
            audio["\xa9ART"] = [artist]
            audio["\xa9alb"] = [album]
            if cover_bytes:
                img_fmt = (
                    MP4Cover.FORMAT_PNG
                    if cover_mime == "image/png"
                    else MP4Cover.FORMAT_JPEG
                )
                audio["covr"] = [MP4Cover(cover_bytes, imageformat=img_fmt)]
            audio.save()
            return True

        if ext == ".flac":
            audio = FLAC(str(target))
            audio["title"] = [title]
            audio["artist"] = [artist]
            audio["album"] = [album]
            if cover_bytes:
                pic = Picture()
                pic.type = 3
                pic.mime = cover_mime
                pic.desc = "Cover"
                pic.data = cover_bytes
                audio.clear_pictures()
                audio.add_picture(pic)
            audio.save()
            return True

        return False
    except Exception:
        return False


def update_track_tags(
    track_id: int,
    *,
    title: str,
    artist: str,
    album: str,
    cover_file_path: str | None = None,
    cover_url: str | None = None,
    proxy: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    existing = get_track(int(track_id), db_path=db_path)
    if not existing:
        raise LookupError(f"Трек с id={track_id} не найден")

    clean_title = (title or "").strip() or existing["title"]
    clean_artist = (artist or "").strip() or "Unknown Artist"
    clean_album = (album or "").strip() or "Unknown Album"

    new_cover_path: str | None = None
    new_public_cover_url: str | None = None
    update_cover = False
    update_public_url = False

    if cover_file_path and cover_file_path.strip():
        src = Path(cover_file_path.strip())
        if not src.exists():
            raise FileNotFoundError("Выбранный файл обложки не найден")
        digest = hashlib.sha256(
            f"local:{track_id}:{src}:{src.stat().st_mtime_ns}".encode("utf-8", errors="ignore")
        ).hexdigest()[:16]
        dst = COVERS_DIR / f"edit_{digest}.jpg"
        new_cover_path = crop_local_image_to_square(str(src), str(dst), max_size=1000)
        update_cover = True
        new_public_cover_url = None
        update_public_url = True
    elif cover_url and cover_url.strip():
        raw_url = cover_url.strip()
        if raw_url.startswith("http://"):
            raw_url = "https://" + raw_url[len("http://") :]
        if raw_url.startswith("https://"):
            downloaded = download_and_process_cover(
                raw_url,
                cache_key=f"edit:{track_id}:{raw_url}",
                covers_dir=str(COVERS_DIR),
                crop_square=True,
                proxy=proxy,
            )
            if downloaded:
                new_cover_path = downloaded
                update_cover = True
            new_public_cover_url = raw_url
            update_public_url = True

    effective_cover_path = new_cover_path if update_cover else existing.get("cover_path")

    tags_written = False
    file_path = existing.get("file_path")
    if file_path:
        tags_written = _write_tags_to_audio_file(
            file_path,
            title=clean_title,
            artist=clean_artist,
            album=clean_album,
            cover_path=effective_cover_path,
        )

    updated = update_track_metadata(
        int(track_id),
        title=clean_title,
        artist=clean_artist,
        album=clean_album,
        cover_path=new_cover_path,
        public_cover_url=new_public_cover_url,
        update_cover_path=update_cover,
        update_public_cover_url=update_public_url,
        db_path=db_path,
    )
    if not updated:
        raise LookupError(f"Трек с id={track_id} не найден")

    return {"track": updated, "tags_written": tags_written}
