from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import httpx
import mutagen
from bs4 import BeautifulSoup, Tag
from mutagen.flac import FLAC
from mutagen.id3 import ID3
from mutagen.mp4 import MP4

from services.ffmpeg_utils import get_audio_duration
from services.image_utils import save_cover_bytes
from services.text_utils import sanitize_filename
from services.youtube_service import download_youtube_track

ProgressCb = Callable[[str, float], None]

PRIVATE_CHANNEL_MSG = (
    "Этот канал закрытый. Скачивание доступно только для публичных Telegram-каналов"
)

_AUDIO_EXTENSIONS = (".mp3", ".flac", ".wav", ".m4a", ".ogg", ".opus", ".aac", ".wma")
_NON_AUDIO_EXTENSIONS = (
    ".pdf", ".zip", ".rar", ".7z", ".apk", ".exe", ".dmg", ".doc", ".docx",
    ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".json", ".csv", ".jpg", ".jpeg",
    ".png", ".webp", ".gif", ".mp4", ".mov", ".mkv", ".avi", ".webm",
)
_DURATION_RE = re.compile(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b")
_SIZE_RE = re.compile(r"\b\d+(?:[.,]\d+)?\s*(?:kb|mb|gb|кб|мб|гб|b)\b", re.IGNORECASE)
_DATA_POST_RE = re.compile(r"^([^/]+)/(\d+)$")

_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/126.0.0.0 Safari/537.36"
)


def _make_client(proxy: str | None = None, timeout: float = 15.0) -> httpx.Client:
    return httpx.Client(
        headers={
            "User-Agent": _USER_AGENT,
            "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        follow_redirects=True,
        timeout=httpx.Timeout(timeout, connect=8.0),
        proxy=(proxy or "").strip() or None,
    )


def _parse_duration_sec(text: str) -> float:
    m = _DURATION_RE.search(text or "")
    if not m:
        return 0.0
    a = int(m.group(1))
    b = int(m.group(2))
    c = m.group(3)
    if c is not None:
        return float(a * 3600 + b * 60 + int(c))
    return float(a * 60 + b)


def _strip_audio_ext(name: str) -> str:
    clean = (name or "").strip()
    lower = clean.lower()
    for ext in _AUDIO_EXTENSIONS:
        if lower.endswith(ext):
            return clean[: -len(ext)].strip()
    return clean


def _split_artist_title(raw_title: str, raw_extra: str = "") -> tuple[str, str]:
    title_clean = _strip_audio_ext(raw_title)
    # Remove file size / duration noise from extra metadata
    extra_clean = _SIZE_RE.sub(" ", raw_extra or "")
    extra_clean = _DURATION_RE.sub(" ", extra_clean)
    extra_clean = re.sub(r"[•·,|/]+", " ", extra_clean)
    extra_clean = re.sub(r"\s{2,}", " ", extra_clean).strip(" -–—")

    if " - " in title_clean:
        left, right = title_clean.split(" - ", 1)
        if left.strip() and right.strip():
            return right.strip(), left.strip()
    if " — " in title_clean:
        left, right = title_clean.split(" — ", 1)
        if left.strip() and right.strip():
            return right.strip(), left.strip()

    if extra_clean and len(extra_clean) <= 64 and not extra_clean.isdigit():
        return title_clean or "Telegram Audio", extra_clean
    return title_clean or "Telegram Audio", "Unknown Artist"


def _is_direct_media_url(url: str | None) -> bool:
    if not url or not url.startswith("http"):
        return False
    host = (urlparse(url).hostname or "").lower()
    if host in ("t.me", "www.t.me", "telegram.me", "www.telegram.me", "telegram.dog"):
        return False
    return True


def _extract_audios_from_message(
    msg_el: Tag,
    username: str,
    channel_title: str,
    fallback_msg_id: int | None = None,
) -> tuple[int | None, list[dict[str, Any]]]:
    data_post = str(msg_el.get("data-post") or "").strip()
    post_user = username
    msg_id = fallback_msg_id
    m_post = _DATA_POST_RE.match(data_post)
    if m_post:
        post_user = m_post.group(1)
        msg_id = int(m_post.group(2))

    if msg_id is None:
        return None, []

    base_url = f"https://t.me/{post_user}/{msg_id}"
    embed_url = f"https://t.me/{post_user}/{msg_id}?embed=1"
    found: list[dict[str, Any]] = []
    seen_audio_keys: set[str] = set()

    # 1. Audio/document blocks (.tgme_widget_message_document / _wrap)
    doc_blocks = msg_el.select(".tgme_widget_message_document")
    for idx, doc in enumerate(doc_blocks):
        title_el = doc.select_one(".tgme_widget_message_document_title")
        extra_el = doc.select_one(".tgme_widget_message_document_extra")
        raw_title = title_el.get_text(" ", strip=True) if title_el else ""
        raw_extra = extra_el.get_text(" ", strip=True) if extra_el else ""

        audio_tag = doc.select_one("audio")
        source_tag = audio_tag.select_one("source") if audio_tag else None
        audio_url = None
        if audio_tag and audio_tag.get("src"):
            cand = str(audio_tag["src"]).strip()
            if _is_direct_media_url(cand):
                audio_url = cand
        elif source_tag and source_tag.get("src"):
            cand = str(source_tag["src"]).strip()
            if _is_direct_media_url(cand):
                audio_url = cand

        # Also check direct href on document link/wrap if pointing to CDN media
        if not audio_url:
            for link in doc.select("a[href]"):
                href = str(link.get("href") or "").strip()
                href_lower = href.lower().split("?", 1)[0]
                if _is_direct_media_url(href) and any(href_lower.endswith(ext) for ext in _AUDIO_EXTENSIONS):
                    audio_url = href
                    break

        classes = " ".join(doc.get("class") or []).lower()
        lower_title = raw_title.lower()
        is_explicit_non_audio = any(lower_title.endswith(ext) for ext in _NON_AUDIO_EXTENSIONS)
        if is_explicit_non_audio and not audio_url:
            continue

        is_audio = (
            bool(audio_url)
            or "audio" in classes
            or "music" in classes
            or any(lower_title.endswith(ext) for ext in _AUDIO_EXTENSIONS)
            or (bool(_DURATION_RE.search(raw_extra)) and not is_explicit_non_audio)
        )
        if not is_audio:
            continue

        title, artist = _split_artist_title(raw_title, raw_extra)
        duration = _parse_duration_sec(raw_extra)
        key = audio_url or f"{msg_id}:{title.lower()}:{artist.lower()}"
        if key in seen_audio_keys:
            continue
        seen_audio_keys.add(key)

        found.append(
            {
                "url": base_url if len(found) == 0 else f"{base_url}#{idx + 1}",
                "embed_url": embed_url,
                "audio_url": audio_url,
                "message_id": msg_id,
                "title": title,
                "artist": artist,
                "album": channel_title,
                "duration": duration,
                "file_name": raw_title,
            }
        )

    # 2. Standalone <audio src="..."> tags outside .tgme_widget_message_document
    for audio_tag in msg_el.select("audio"):
        if audio_tag.find_parent(class_="tgme_widget_message_document"):
            continue
        src = str(audio_tag.get("src") or "").strip()
        if not src:
            source_el = audio_tag.select_one("source[src]")
            if source_el:
                src = str(source_el.get("src") or "").strip()
        if not _is_direct_media_url(src) or src in seen_audio_keys:
            continue
        seen_audio_keys.add(src)

        text_el = msg_el.select_one(".tgme_widget_message_text")
        caption = text_el.get_text("\n", strip=True).splitlines()[0] if text_el else ""
        title, artist = _split_artist_title(caption or f"Telegram Audio #{msg_id}")
        found.append(
            {
                "url": base_url if len(found) == 0 else f"{base_url}#a{len(found) + 1}",
                "embed_url": embed_url,
                "audio_url": src,
                "message_id": msg_id,
                "title": title,
                "artist": artist,
                "album": channel_title,
                "duration": 0.0,
                "file_name": "",
            }
        )

    return msg_id, found


def _parse_channel_page(html: str, username: str) -> dict[str, Any]:
    soup = BeautifulSoup(html, "html.parser")
    title_el = soup.select_one(".tgme_channel_info_header_title")
    photo_el = soup.select_one(".tgme_page_photo_image img")
    messages = soup.select(".tgme_widget_message")

    channel_title = title_el.get_text(" ", strip=True) if title_el else ""
    avatar_url = str(photo_el.get("src") or "").strip() if photo_el else None
    if avatar_url and avatar_url.startswith("//"):
        avatar_url = f"https:{avatar_url}"

    # Look for Telegram's "private/not found" indicators when there are no messages
    if not messages and not channel_title:
        return {
            "is_private_or_unavailable": True,
            "channel_title": "",
            "avatar_url": None,
            "min_msg_id": None,
            "tracks": [],
        }

    if not channel_title:
        channel_title = username

    min_msg_id: int | None = None
    tracks: list[dict[str, Any]] = []
    for msg_el in messages:
        msg_id, items = _extract_audios_from_message(msg_el, username, channel_title)
        if msg_id is not None and (min_msg_id is None or msg_id < min_msg_id):
            min_msg_id = msg_id
        tracks.extend(items)

    return {
        "is_private_or_unavailable": False,
        "channel_title": channel_title,
        "avatar_url": avatar_url,
        "min_msg_id": min_msg_id,
        "tracks": tracks,
        "message_count": len(messages),
    }


def _parse_telegram_target(normalized_url: str) -> tuple[str, int | None]:
    parsed = urlparse(normalized_url)
    parts = [p for p in parsed.path.strip("/").split("/") if p]
    if not parts or parts[0].startswith("+") or parts[0].lower() in ("joinchat", "c"):
        raise ValueError(PRIVATE_CHANNEL_MSG)
    if parts[0].lower() == "s" and len(parts) >= 2:
        username = parts[1]
        if username.startswith("+"):
            raise ValueError(PRIVATE_CHANNEL_MSG)
        msg_id = int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else None
        return username, msg_id
    username = parts[0]
    msg_id = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else None
    return username, msg_id


def inspect_telegram(
    normalized_url: str,
    proxy: str | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    username, msg_id = _parse_telegram_target(normalized_url)

    with _make_client(proxy=proxy) as client:
        # 1. Single post: https://t.me/<username>/<msg_id>
        if msg_id is not None:
            html = ""
            for candidate_url in (
                f"https://t.me/{username}/{msg_id}?embed=1",
                f"https://t.me/s/{username}/{msg_id}",
            ):
                resp = client.get(candidate_url)
                if resp.status_code == 200 and "tgme_widget_message" in resp.text:
                    html = resp.text
                    break
            if not html:
                raise ValueError(PRIVATE_CHANNEL_MSG)

            soup = BeautifulSoup(html, "html.parser")
            msg_el = soup.select_one(".tgme_widget_message")
            if not msg_el:
                raise ValueError(PRIVATE_CHANNEL_MSG)

            author_el = soup.select_one(".tgme_widget_message_author_name") or soup.select_one(
                ".tgme_channel_info_header_title"
            )
            channel_title = author_el.get_text(" ", strip=True) if author_el else username
            _, items = _extract_audios_from_message(msg_el, username, channel_title, fallback_msg_id=msg_id)
            if not items:
                raise ValueError("В указанном посте Telegram не найдено аудиофайлов")
            if len(items) == 1:
                single = dict(items[0])
                single["kind"] = "track"
                return single
            return {
                "kind": "playlist",
                "title": channel_title,
                "thumbnail": None,
                "tracks": items,
            }

        # 2. Whole public channel: https://t.me/s/<username>
        first_url = f"https://t.me/s/{username}"
        resp = client.get(first_url)
        final_path = urlparse(str(resp.url)).path.lower()
        # Telegram redirects private or preview-disabled channels away from /s/<username>
        if resp.status_code >= 400 or "/s/" not in final_path:
            raise ValueError(PRIVATE_CHANNEL_MSG)

        page = _parse_channel_page(resp.text, username)
        if page["is_private_or_unavailable"]:
            raise ValueError(PRIVATE_CHANNEL_MSG)

        channel_title = page["channel_title"] or username
        avatar_url = page["avatar_url"]
        all_tracks: list[dict[str, Any]] = []
        seen_urls: set[str] = set()

        def _append_page_tracks(page_tracks: list[dict[str, Any]]) -> None:
            for item in reversed(page_tracks):
                u = item["url"]
                if u in seen_urls:
                    continue
                seen_urls.add(u)
                all_tracks.append(item)

        _append_page_tracks(page["tracks"])
        before_id = page["min_msg_id"]
        max_pages = 60

        for _ in range(max_pages - 1):
            if limit is not None and len(all_tracks) >= limit:
                break
            if not before_id or before_id <= 1:
                break
            p_resp = client.get(f"https://t.me/s/{username}?before={before_id}")
            if p_resp.status_code != 200:
                break
            next_page = _parse_channel_page(p_resp.text, username)
            if not next_page["message_count"]:
                break
            _append_page_tracks(next_page["tracks"])
            next_before = next_page["min_msg_id"]
            if not next_before or next_before >= before_id:
                break
            before_id = next_before

        if limit is not None:
            all_tracks = all_tracks[:limit]

        if not all_tracks:
            raise ValueError(f"В публичном канале «{channel_title}» не найдено аудиофайлов")

        return {
            "kind": "playlist",
            "title": channel_title,
            "thumbnail": avatar_url,
            "tracks": all_tracks,
        }


def _extract_local_audio_tags(file_path: str, covers_dir: str, cache_key: str) -> dict[str, Any]:
    out: dict[str, Any] = {
        "title": None,
        "artist": None,
        "album": None,
        "duration": 0.0,
        "cover_path": None,
    }
    try:
        audio = mutagen.File(file_path, easy=False)
        if audio is None:
            return out
        info = getattr(audio, "info", None)
        if info and getattr(info, "length", None):
            out["duration"] = float(info.length)

        tags = getattr(audio, "tags", None)
        cover_bytes: bytes | None = None
        if isinstance(audio, MP4) and tags:
            if tags.get("\xa9nam"):
                out["title"] = str(tags["\xa9nam"][0]).strip()
            if tags.get("\xa9ART"):
                out["artist"] = str(tags["\xa9ART"][0]).strip()
            if tags.get("\xa9alb"):
                out["album"] = str(tags["\xa9alb"][0]).strip()
            if tags.get("covr"):
                cover_bytes = bytes(tags["covr"][0])
        elif isinstance(audio, FLAC):
            if audio.get("title"):
                out["title"] = str(audio["title"][0]).strip()
            if audio.get("artist"):
                out["artist"] = str(audio["artist"][0]).strip()
            if audio.get("album"):
                out["album"] = str(audio["album"][0]).strip()
            if audio.pictures:
                cover_bytes = audio.pictures[0].data
        elif isinstance(tags, ID3):
            if tags.get("TIT2"):
                out["title"] = str(tags["TIT2"].text[0]).strip()
            if tags.get("TPE1"):
                out["artist"] = str(tags["TPE1"].text[0]).strip()
            if tags.get("TALB"):
                out["album"] = str(tags["TALB"].text[0]).strip()
            for frame in tags.getall("APIC"):
                if frame.data:
                    cover_bytes = frame.data
                    break
        elif tags:
            for k_out, keys in (
                ("title", ("title", "TITLE", "TIT2")),
                ("artist", ("artist", "ARTIST", "TPE1")),
                ("album", ("album", "ALBUM", "TALB")),
            ):
                for k in keys:
                    v = tags.get(k)
                    if v:
                        val = v[0] if isinstance(v, (list, tuple)) else v
                        text = str(val).strip()
                        if text:
                            out[k_out] = text
                            break

        if cover_bytes:
            try:
                out["cover_path"] = save_cover_bytes(
                    cover_bytes,
                    cache_key=cache_key,
                    covers_dir=covers_dir,
                    crop_square=False,
                )
            except Exception:
                pass
    except Exception:
        pass
    return out


def _pick_download_ext(audio_url: str, file_name: str, content_type: str) -> str:
    for candidate in (file_name, urlparse(audio_url).path):
        ext = Path(candidate).suffix.lower()
        if ext in _AUDIO_EXTENSIONS:
            return ext
    ct = (content_type or "").lower()
    if "flac" in ct:
        return ".flac"
    if "mp4" in ct or "m4a" in ct:
        return ".m4a"
    if "ogg" in ct:
        return ".ogg"
    if "opus" in ct:
        return ".opus"
    if "wav" in ct:
        return ".wav"
    return ".mp3"


def download_telegram_track(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
) -> dict[str, Any]:
    cb = progress_cb if progress_cb else (lambda _s, _p: None)
    source_url = str(track_meta.get("url") or "").strip()
    title = str(track_meta.get("title") or "Telegram Audio").strip()
    artist = str(track_meta.get("artist") or "Unknown Artist").strip()
    album = str(track_meta.get("album") or "Telegram").strip()
    audio_url = str(track_meta.get("audio_url") or "").strip() or None

    # One quick embed probe if audio_url wasn't in the channel feed page
    if not audio_url and track_meta.get("embed_url"):
        try:
            with _make_client(proxy=proxy, timeout=10.0) as client:
                r = client.get(str(track_meta["embed_url"]))
                if r.status_code == 200:
                    soup = BeautifulSoup(r.text, "html.parser")
                    audio_tag = soup.select_one("audio[src]") or soup.select_one("audio source[src]")
                    if audio_tag and _is_direct_media_url(str(audio_tag.get("src") or "")):
                        audio_url = str(audio_tag["src"]).strip()
        except Exception:
            audio_url = None

    # Direct CDN audio download path
    if audio_url:
        out_dir = Path(music_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        safe_base = sanitize_filename(f"{artist} - {title}" if artist != "Unknown Artist" else title)
        msg_id = track_meta.get("message_id")
        suffix = f" [tg{msg_id}]" if msg_id else ""

        cb("Скачивание из Telegram...", 5.0)
        with _make_client(proxy=proxy, timeout=60.0) as client:
            with client.stream("GET", audio_url) as resp:
                resp.raise_for_status()
                ext = _pick_download_ext(
                    audio_url,
                    str(track_meta.get("file_name") or ""),
                    resp.headers.get("content-type", ""),
                )
                dst_path = out_dir / f"{safe_base}{suffix}{ext}"
                total = int(resp.headers.get("content-length") or 0)
                downloaded = 0
                with dst_path.open("wb") as fh:
                    for chunk in resp.iter_bytes(chunk_size=64 * 1024):
                        fh.write(chunk)
                        downloaded += len(chunk)
                        if total > 0:
                            cb("Скачивание из Telegram...", max(5.0, min(88.0, (downloaded / total) * 88.0)))

        cb("Чтение ID3-тегов и обложки...", 92.0)
        tags = _extract_local_audio_tags(str(dst_path), covers_dir, cache_key=source_url or audio_url)
        final_dur = float(tags["duration"] or track_meta.get("duration") or 0.0)
        if final_dur <= 0:
            final_dur = float(get_audio_duration(str(dst_path)) or 0.0)

        return {
            "title": tags["title"] or title,
            "artist": tags["artist"] or artist,
            "album": tags["album"] or album,
            "duration": final_dur,
            "file_path": str(dst_path.resolve()),
            "cover_path": tags["cover_path"],
            "public_cover_url": None,
            "source_url": source_url or audio_url,
        }

    # Smart fallback when Telegram web preview hides the direct CDN URL for a document
    query = f"{artist} {title}".strip() if artist != "Unknown Artist" else title
    cb("Поиск аудиопотока...", 10.0)
    result = download_youtube_track(
        url=f"ytsearch1:{query} audio",
        music_dir=music_dir,
        covers_dir=covers_dir,
        proxy=proxy,
        progress_cb=cb,
        override_title=title,
        override_artist=artist,
        override_album=album,
        crop_cover_square=True,
    )
    if source_url:
        result["source_url"] = source_url
    return result
