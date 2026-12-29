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


_PROD_NOISE_RE = re.compile(
    r"(?:\s*[\(\[\{][^)\]\}]*(?:prod\.?\s*by|official\s*(?:music\s*)?video|official\s*audio|lyrics?|visualizer|hq|hd|4k|m/v|mv|audio|clip|premiere|премьера|клип|текст)[^)\]\}]*[\)\]\}]"
    r"|\s+(?:prod\.?\s*by|produced\s+by)\s+[^|•–—]+"
    r"|\s*[\|•].*$"
    r"|\s+(?:official\s+music\s+video|official\s+video|official\s+audio|m/v)$)",
    re.IGNORECASE,
)
_UPLOADER_NOISE_RE = re.compile(r"(?:\s*-\s*topic|\s+vevo|\s+official)$", re.IGNORECASE)


def clean_track_text(title: str, artist: str) -> tuple[str, str]:
    t = str(title or "").strip()
    a = str(artist or "").strip()
    a = _UPLOADER_NOISE_RE.sub("", a).strip()
    if a.lower() in ("unknown artist", "unknown", "soundcloud", "youtube", "telegram", "url", ""):
        a = ""
    t = _PROD_NOISE_RE.sub("", t)
    t = re.sub(r"\s{2,}", " ", t).strip(" -–—|:;,")
    if not a:
        for sep in (" - ", " — ", " – "):
            if sep in t:
                p0, p1 = t.split(sep, 1)
                if p0.strip() and p1.strip():
                    a, t = p0.strip(), p1.strip()
                    break
    return (t or str(title or "").strip()), (a or "Unknown Artist")


def _lookup_canonical_metadata(
    title: str, artist: str, proxy: str | None = None
) -> dict[str, str]:
    q_artist = "" if artist == "Unknown Artist" else artist
    query = f"{q_artist} {title}".strip()
    if not query:
        return {}
    kwargs: dict[str, Any] = {
        "timeout": 8.0,
        "follow_redirects": True,
        "headers": {"User-Agent": "Mozilla/5.0 Soundlex/1.0.6"},
    }
    if proxy and proxy.strip():
        kwargs["proxy"] = proxy.strip()

    best: dict[str, str] = {}
    # 1) Deezer search + track detail (gives genre/album/cover_xl)
    try:
        with httpx.Client(**kwargs) as client:
            r = client.get("https://api.deezer.com/search", params={"q": query, "limit": 4})
            if r.status_code == 200:
                rows = r.json().get("data") or []
                if rows:
                    row = rows[0]
                    art_obj = row.get("artist") or {}
                    alb_obj = row.get("album") or {}
                    cover = str(
                        alb_obj.get("cover_xl")
                        or alb_obj.get("cover_big")
                        or alb_obj.get("cover_medium")
                        or ""
                    ).strip()
                    genre = ""
                    alb_id = alb_obj.get("id")
                    if alb_id:
                        try:
                            ar = client.get(f"https://api.deezer.com/album/{alb_id}")
                            if ar.status_code == 200:
                                g_data = (ar.json().get("genres") or {}).get("data") or []
                                if g_data:
                                    genre = str(g_data[0].get("name") or "").strip()
                        except Exception:
                            genre = ""
                    best = {
                        "title": str(row.get("title") or "").strip(),
                        "artist": str(art_obj.get("name") or "").strip(),
                        "album": str(alb_obj.get("title") or "").strip(),
                        "cover_url": cover,
                        "genre": genre,
                    }
    except Exception:
        best = {}

    # 2) iTunes fallback / cover + genre enrichment
    if not best.get("cover_url") or not best.get("genre"):
        try:
            with httpx.Client(**kwargs) as client:
                r = client.get(
                    "https://itunes.apple.com/search",
                    params={"term": query, "entity": "song", "limit": 3},
                )
                if r.status_code == 200:
                    items = r.json().get("results") or []
                    if items:
                        it = items[0]
                        raw_art = str(it.get("artworkUrl100") or "").strip()
                        hi_art = (
                            raw_art.replace("100x100bb", "600x600bb").replace("100x100", "600x600")
                            if raw_art
                            else ""
                        )
                        if hi_art.startswith("http://"):
                            hi_art = "https://" + hi_art[len("http://") :]
                        best.setdefault("title", str(it.get("trackName") or "").strip())
                        best.setdefault("artist", str(it.get("artistName") or "").strip())
                        best.setdefault("album", str(it.get("collectionName") or "").strip())
                        if not best.get("cover_url") and hi_art:
                            best["cover_url"] = hi_art
                        if not best.get("genre") and it.get("primaryGenreName"):
                            best["genre"] = str(it.get("primaryGenreName") or "").strip()
        except Exception:
            pass

    return best


def auto_enrich_track(
    track_id: int,
    proxy: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    existing = get_track(int(track_id), db_path=db_path)
    if not existing:
        raise LookupError(f"Трек с id={track_id} не найден")

    cleaned_title, cleaned_artist = clean_track_text(
        existing.get("title") or "", existing.get("artist") or ""
    )
    meta = _lookup_canonical_metadata(cleaned_title, cleaned_artist, proxy=proxy)

    final_title = meta.get("title") or cleaned_title or existing["title"]
    final_artist = meta.get("artist") or cleaned_artist or existing["artist"]
    final_album = meta.get("album") or existing.get("album") or "Single"
    if final_album.lower() in ("unknown album", ""):
        final_album = "Single"
    final_genre = meta.get("genre") or ""
    cover_url = meta.get("cover_url") or None

    res = update_track_tags(
        track_id,
        title=final_title,
        artist=final_artist,
        album=final_album,
        cover_url=cover_url if (cover_url and (not existing.get("cover_path") or existing.get("album", "").lower() == "unknown album" or existing.get("title") != final_title)) else cover_url,
        proxy=proxy,
        db_path=db_path,
    )
    return {**res, "genre": final_genre, "matched": bool(meta)}


def auto_enrich_dirty_tracks(
    limit: int = 25,
    proxy: str | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    from database import get_all_tracks

    safe_limit = max(1, min(60, int(limit or 25)))
    noise_markers = ("prod.", "official", "lyrics", "visualizer", "|", "[", "topic", "vevo", "клип", "премьера")
    all_tracks = get_all_tracks(db_path=db_path)
    dirty: list[dict[str, Any]] = []
    for t in all_tracks:
        ti = str(t.get("title") or "").lower()
        ar = str(t.get("artist") or "").lower()
        al = str(t.get("album") or "").lower()
        needs_cover = not t.get("cover_path")
        needs_clean = (
            ar in ("", "unknown artist")
            or al in ("", "unknown album")
            or any(m in ti for m in noise_markers)
            or any(m in ar for m in ("- topic", "vevo"))
        )
        if needs_cover or needs_clean:
            dirty.append(t)

    updated_count = 0
    for t in dirty[:safe_limit]:
        try:
            r = auto_enrich_track(int(t["id"]), proxy=proxy, db_path=db_path)
            if r.get("track"):
                updated_count += 1
        except Exception:
            continue

    return {"scanned": len(all_tracks), "dirty_found": len(dirty), "updated": updated_count}
