from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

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
    ".torrent", ".iso", ".msi", ".bat", ".sh", ".py", ".js", ".ts", ".html",
    ".xml", ".svg", ".psd", ".ai", ".bin", ".dat", ".db", ".sqlite", ".cfg",
    ".ini", ".lua", ".jar", ".deb", ".rpm", ".tar", ".gz", ".bz2", ".xz",
    ".epub", ".fb2", ".djvu", ".rtf", ".odt", ".ods", ".key", ".sketch",
    ".fig", ".blend", ".obj", ".fbx", ".stl", ".ttf", ".otf", ".woff", ".woff2",
    ".ico", ".bmp", ".tiff", ".heic", ".3gp", ".flv", ".wmv", ".m4v",
    ".srt", ".ass", ".vtt", ".lrc",
)
_DURATION_RE = re.compile(r"\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b")
_SIZE_RE = re.compile(r"\b\d+(?:[.,]\d+)?\s*(?:kb|mb|gb|кб|мб|гб|b)\b", re.IGNORECASE)
_TRAILING_EXT_RE = re.compile(r"\.([a-z0-9]{2,5})$", re.IGNORECASE)
_NOISE_HANDLE_RE = re.compile(r"(?<!\w)@[A-Za-z0-9_]{3,}\b")
_NOISE_TAG_RE = re.compile(r"(?<!\w)#[^\s#]+")
_NOISE_BITRATE_RE = re.compile(r"[\(\[]?\s*(?:128|192|256|320)\s*(?:kbps|кбит/с|кб/с)\s*[\)\]]?", re.IGNORECASE)
_DATA_POST_RE = re.compile(r"^([^/]+)/(\d+)$")
_RETRY_STATUS_CODES = {429, 500, 502, 503, 504}
_RETRY_BACKOFFS = (1.0, 2.0, 3.5)

_TG_CONNECT_ERR_MSG = (
    "Не удалось подключиться к Telegram (t.me). Проверьте интернет, VPN или укажите HTTP/SOCKS5 прокси в Настройках"
)

_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/126.0.0.0 Safari/537.36"
)


def _make_client(proxy: str | None = None, timeout: float = 25.0) -> httpx.Client:
    return httpx.Client(
        headers={
            "User-Agent": _USER_AGENT,
            "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        follow_redirects=True,
        timeout=httpx.Timeout(timeout, connect=12.0),
        proxy=(proxy or "").strip() or None,
    )


def _http_get_with_retry(
    client: httpx.Client,
    url: str,
    retries: int = 3,
) -> httpx.Response:
    last_exc: Exception | None = None
    last_resp: httpx.Response | None = None
    for attempt in range(max(1, retries)):
        try:
            resp = client.get(url)
            if resp.status_code not in _RETRY_STATUS_CODES or attempt >= retries - 1:
                return resp
            last_resp = resp
            retry_after = resp.headers.get("retry-after")
            delay = _RETRY_BACKOFFS[min(attempt, len(_RETRY_BACKOFFS) - 1)]
            if retry_after:
                try:
                    delay = min(10.0, max(0.5, float(retry_after)))
                except ValueError:
                    pass
            time.sleep(delay)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt >= retries - 1:
                raise
            time.sleep(_RETRY_BACKOFFS[min(attempt, len(_RETRY_BACKOFFS) - 1)])
    if last_resp is not None:
        return last_resp
    if last_exc is not None:
        raise last_exc
    raise RuntimeError(_TG_CONNECT_ERR_MSG)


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


def _clean_trailing_noise(text: str) -> str:
    cleaned = _NOISE_HANDLE_RE.sub(" ", text or "")
    cleaned = _NOISE_TAG_RE.sub(" ", cleaned)
    cleaned = _NOISE_BITRATE_RE.sub(" ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -–—•·,|/")
    return cleaned


def _clean_search_query(text: str) -> str:
    cleaned = _strip_audio_ext(text or "")
    cleaned = _clean_trailing_noise(cleaned)
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def _split_artist_title(raw_title: str, raw_extra: str = "") -> tuple[str, str]:
    title_clean = _clean_trailing_noise(_strip_audio_ext(raw_title))
    # Remove file size / duration noise from extra metadata
    extra_clean = _SIZE_RE.sub(" ", raw_extra or "")
    extra_clean = _DURATION_RE.sub(" ", extra_clean)
    extra_clean = re.sub(r"[•·,|/]+", " ", extra_clean)
    extra_clean = _clean_trailing_noise(extra_clean)

    for sep in (" - ", " — ", " – "):
        if sep in title_clean:
            left, right = title_clean.split(sep, 1)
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

    # 1. Audio/document blocks (.tgme_widget_message_document / _audio / _voice)
    raw_doc_blocks = msg_el.select(
        ".tgme_widget_message_document, .tgme_widget_message_audio, .tgme_widget_message_voice"
    )
    doc_blocks: list[Tag] = []
    seen_block_ids: set[int] = set()
    for block in raw_doc_blocks:
        # Skip nested matches inside an already-selected container
        parent_match = block.find_parent(
            class_=["tgme_widget_message_document", "tgme_widget_message_audio", "tgme_widget_message_voice"]
        )
        if parent_match is not None and parent_match in raw_doc_blocks:
            continue
        bid = id(block)
        if bid in seen_block_ids:
            continue
        seen_block_ids.add(bid)
        doc_blocks.append(block)

    for idx, doc in enumerate(doc_blocks):
        title_el = (
            doc.select_one(".tgme_widget_message_document_title")
            or doc.select_one(".tgme_widget_message_audio_title")
        )
        extra_el = (
            doc.select_one(".tgme_widget_message_document_extra")
            or doc.select_one(".tgme_widget_message_audio_extra")
            or doc.select_one(".tgme_widget_message_voice_duration")
        )
        raw_title = title_el.get_text(" ", strip=True) if title_el else ""
        raw_extra = extra_el.get_text(" ", strip=True) if extra_el else ""

        audio_tag = doc.select_one("audio")
        source_tag = audio_tag.select_one("source") if audio_tag else None
        audio_url = None
        for cand_raw in (
            audio_tag.get("src") if audio_tag else None,
            audio_tag.get("data-src") if audio_tag else None,
            source_tag.get("src") if source_tag else None,
            doc.get("data-src"),
        ):
            cand = str(cand_raw or "").strip()
            if _is_direct_media_url(cand):
                audio_url = cand
                break

        # Also check direct href on document link/wrap if pointing to CDN media
        if not audio_url:
            for link in doc.select("a[href]"):
                href = str(link.get("href") or "").strip()
                href_lower = href.lower().split("?", 1)[0]
                if _is_direct_media_url(href) and any(href_lower.endswith(ext) for ext in _AUDIO_EXTENSIONS):
                    audio_url = href
                    break

        class_parts: list[str] = list(doc.get("class") or [])
        wrap_parent = doc.find_parent(class_="tgme_widget_message_document_wrap")
        if wrap_parent:
            class_parts.extend(wrap_parent.get("class") or [])
        icon_el = doc.select_one(".tgme_widget_message_document_icon")
        if icon_el:
            class_parts.extend(icon_el.get("class") or [])
        classes = " ".join(class_parts).lower()

        lower_title = raw_title.lower().strip()
        ext_match = _TRAILING_EXT_RE.search(lower_title)
        trailing_ext = f".{ext_match.group(1).lower()}" if ext_match else ""
        is_explicit_non_audio = bool(trailing_ext and trailing_ext in _NON_AUDIO_EXTENSIONS)
        is_explicit_audio_ext = bool(trailing_ext and trailing_ext in _AUDIO_EXTENSIONS)

        if is_explicit_non_audio and not audio_url:
            continue

        # Telegram renders ID3-tagged music files on t.me/s/ without file extensions (often size-only in extra)
        has_no_extension_title = bool(raw_title.strip()) and not trailing_ext
        is_audio = (
            bool(audio_url)
            or "audio" in classes
            or "music" in classes
            or "voice" in classes
            or is_explicit_audio_ext
            or bool(_DURATION_RE.search(raw_extra))
            or has_no_extension_title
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

    # 2. Standalone <audio src="..."> tags outside selected doc/audio/voice blocks
    for audio_tag in msg_el.select("audio"):
        if audio_tag.find_parent(
            class_=["tgme_widget_message_document", "tgme_widget_message_audio", "tgme_widget_message_voice"]
        ):
            continue
        src = str(audio_tag.get("src") or audio_tag.get("data-src") or "").strip()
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
            "more_before_id": None,
            "tracks": [],
            "message_count": 0,
        }

    if not channel_title:
        channel_title = username

    more_before_id: int | None = None
    more_el = soup.select_one("a.tme_messages_more")
    if more_el:
        raw_before = str(more_el.get("data-before") or "").strip()
        if raw_before.isdigit():
            more_before_id = int(raw_before)
        else:
            href = str(more_el.get("href") or "").strip()
            if href:
                qs = parse_qs(urlparse(href).query)
                before_vals = qs.get("before") or []
                if before_vals and before_vals[0].isdigit():
                    more_before_id = int(before_vals[0])

    min_msg_id: int | None = None
    tracks: list[dict[str, Any]] = []
    username_lower = username.lower()
    for msg_el in messages:
        if msg_el.find_parent(class_="tgme_channel_info"):
            continue
        data_post = str(msg_el.get("data-post") or "").strip()
        m_post = _DATA_POST_RE.match(data_post)
        msg_id, items = _extract_audios_from_message(msg_el, username, channel_title)
        if (
            msg_id is not None
            and m_post
            and m_post.group(1).lower() == username_lower
            and (min_msg_id is None or msg_id < min_msg_id)
        ):
            min_msg_id = msg_id
        tracks.extend(items)

    return {
        "is_private_or_unavailable": False,
        "channel_title": channel_title,
        "avatar_url": avatar_url,
        "min_msg_id": min_msg_id,
        "more_before_id": more_before_id,
        "tracks": tracks,
        "message_count": len(messages),
    }


def _parse_telegram_target(normalized_url: str) -> tuple[str, int | None]:
    raw = (normalized_url or "").strip()
    if raw.startswith("@") and len(raw) >= 4:
        return raw[1:].split("/", 1)[0].split("?", 1)[0], None
    parsed = urlparse(raw)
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


def _inspect_telegram_via_cloud_de(normalized_url: str, limit: int | None = None) -> dict[str, Any]:
    payload = {"url": normalized_url, "limit": max(1, min(60, int(limit or 30)))}
    with httpx.Client(timeout=22.0, follow_redirects=True) as client:
        resp = client.post("https://2-26-80-220.sslip.io/api/cloud/import-url", json=payload)
    if resp.status_code != 200:
        detail = ""
        try:
            detail = str(resp.json().get("detail") or "")
        except Exception:
            pass
        if detail:
            raise ValueError(detail)
        raise ValueError(PRIVATE_CHANNEL_MSG)
    data = resp.json()
    raw_tracks = data.get("tracks") or []
    ch_title = str(data.get("playlist_name") or "Telegram")
    converted = [
        {
            "title": str(t.get("title") or "Telegram Audio"),
            "artist": str(t.get("artist") or ch_title),
            "album": str(t.get("album") or ch_title),
            "duration": float(t.get("duration") or 0.0),
            "thumbnail": t.get("cover_url"),
            "url": str(t.get("download_url") or normalized_url),
            "source": "telegram",
        }
        for t in raw_tracks
        if isinstance(t, dict)
    ]
    if not converted:
        raise ValueError(f"В канале «{ch_title}» не найдено аудиофайлов")
    if len(converted) == 1:
        single = dict(converted[0])
        single["kind"] = "track"
        return single
    return {
        "kind": "playlist",
        "title": ch_title,
        "thumbnail": None,
        "tracks": converted,
    }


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
                try:
                    resp = _http_get_with_retry(client, candidate_url)
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    raise ValueError(_TG_CONNECT_ERR_MSG) from exc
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
        try:
            resp = _http_get_with_retry(client, first_url)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            try:
                return _inspect_telegram_via_cloud_de(normalized_url, limit)
            except ValueError:
                raise
            except Exception:
                raise ValueError(_TG_CONNECT_ERR_MSG) from exc
        final_path = urlparse(str(resp.url)).path.lower()
        # Telegram redirects private or preview-disabled channels away from /s/<username>
        if resp.status_code >= 400 or "/s/" not in final_path:
            try:
                return _inspect_telegram_via_cloud_de(normalized_url, limit)
            except ValueError:
                raise
            except Exception:
                raise ValueError(PRIVATE_CHANNEL_MSG)

        page = _parse_channel_page(resp.text, username)
        if page["is_private_or_unavailable"]:
            try:
                return _inspect_telegram_via_cloud_de(normalized_url, limit)
            except ValueError:
                raise
            except Exception:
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
        before_id = page["more_before_id"] or page["min_msg_id"]
        max_pages = 120

        for _ in range(max_pages - 1):
            if limit is not None and len(all_tracks) >= limit:
                break
            if not before_id or before_id <= 1:
                break
            try:
                p_resp = _http_get_with_retry(client, f"https://t.me/s/{username}?before={before_id}")
            except (httpx.TimeoutException, httpx.TransportError):
                if all_tracks:
                    break
                raise ValueError(_TG_CONNECT_ERR_MSG)
            if p_resp.status_code != 200:
                break
            next_page = _parse_channel_page(p_resp.text, username)
            if not next_page["message_count"]:
                break
            _append_page_tracks(next_page["tracks"])
            next_before = next_page["more_before_id"] or next_page["min_msg_id"]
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
            with _make_client(proxy=proxy, timeout=15.0) as client:
                r = _http_get_with_retry(client, str(track_meta["embed_url"]), retries=2)
                if r.status_code == 200:
                    soup = BeautifulSoup(r.text, "html.parser")
                    audio_tag = soup.select_one("audio[src]") or soup.select_one("audio[data-src]") or soup.select_one("audio source[src]")
                    cand = str((audio_tag.get("src") or audio_tag.get("data-src") or "") if audio_tag else "").strip()
                    if cand and _is_direct_media_url(cand):
                        audio_url = cand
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

    # Smart multi-source fallback when Telegram web preview hides the direct CDN URL for a document
    clean_title = _clean_search_query(title) or title
    clean_artist = "" if artist.lower() == "unknown artist" else _clean_search_query(artist)

    raw_candidates: list[str] = []
    if clean_artist:
        raw_candidates.append(f"ytsearch1:{clean_artist} {clean_title}")
        raw_candidates.append(f"scsearch1:{clean_artist} {clean_title}")
        raw_candidates.append(f"ytsearch1:{clean_artist} {clean_title} audio")
    raw_candidates.append(f"ytsearch1:{clean_title}")
    raw_candidates.append(f"scsearch1:{clean_title}")

    search_targets: list[str] = []
    seen_targets: set[str] = set()
    for target in raw_candidates:
        norm = target.lower().strip()
        if norm and norm not in seen_targets:
            seen_targets.add(norm)
            search_targets.append(target)

    last_exc: Exception | None = None
    for idx, search_url in enumerate(search_targets):
        stage_label = (
            "Поиск аудиопотока..."
            if idx == 0
            else "Поиск на SoundCloud..."
            if search_url.startswith("scsearch")
            else "Повторный поиск аудио..."
        )
        cb(stage_label, min(20.0, 8.0 + idx * 3.0))
        try:
            result = download_youtube_track(
                url=search_url,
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
        except Exception as exc:
            last_exc = exc
            continue

    raise RuntimeError(f"Не удалось найти трек «{title}» на YouTube и SoundCloud") from last_exc
