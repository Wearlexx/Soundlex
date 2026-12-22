from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

from models import PlatformType

ImportKind = Literal["track", "playlist"]

_TG_HOSTS = ("t.me", "www.t.me", "telegram.me", "www.telegram.me", "telegram.dog")
_TG_SCHEME_LESS_RE = re.compile(r"^(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)/", re.IGNORECASE)


@dataclass(frozen=True)
class DetectedUrl:
    platform: PlatformType
    kind: ImportKind
    normalized_url: str


def _detect_telegram_url(raw_url: str, parsed_path: str) -> DetectedUrl:
    parts = [p for p in parsed_path.strip("/").split("/") if p]
    if not parts:
        raise ValueError("Укажите ссылку на Telegram-канал, группу или пост с аудио")

    # Private invite link: https://t.me/+AbCd... or https://t.me/joinchat/AbCd...
    if parts[0].startswith("+") and len(parts[0]) > 1:
        return DetectedUrl(
            platform="telegram",
            kind="playlist",
            normalized_url=f"https://t.me/{parts[0]}",
        )
    if parts[0].lower() == "joinchat" and len(parts) >= 2:
        return DetectedUrl(
            platform="telegram",
            kind="playlist",
            normalized_url=f"https://t.me/+{parts[1]}",
        )

    # Private channel post link: https://t.me/c/<channel_id>/<msg_id>
    if parts[0].lower() == "c" and len(parts) >= 3 and parts[1].isdigit() and parts[2].isdigit():
        return DetectedUrl(
            platform="telegram",
            kind="track",
            normalized_url=f"https://t.me/c/{parts[1]}/{parts[2]}",
        )
    if parts[0].lower() == "c" and len(parts) == 2 and parts[1].isdigit():
        return DetectedUrl(
            platform="telegram",
            kind="playlist",
            normalized_url=f"https://t.me/c/{parts[1]}",
        )

    # Public web preview link: https://t.me/s/<username>[/<msg_id>]
    if parts[0].lower() == "s" and len(parts) >= 2:
        username = parts[1]
        if len(parts) >= 3 and parts[2].isdigit():
            return DetectedUrl(
                platform="telegram",
                kind="track",
                normalized_url=f"https://t.me/{username}/{parts[2]}",
            )
        return DetectedUrl(
            platform="telegram",
            kind="playlist",
            normalized_url=f"https://t.me/{username}",
        )

    # Public channel/group post: https://t.me/<username>/<msg_id>
    if len(parts) >= 2 and parts[1].isdigit():
        return DetectedUrl(
            platform="telegram",
            kind="track",
            normalized_url=f"https://t.me/{parts[0]}/{parts[1]}",
        )

    # Whole public channel/group: https://t.me/<username>
    return DetectedUrl(
        platform="telegram",
        kind="playlist",
        normalized_url=f"https://t.me/{parts[0]}",
    )


def detect_url(raw_url: str) -> DetectedUrl:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Пустая ссылка")

    lower = url.lower()
    if lower in ("vk://my-music", "vk://mymusic", "vk://me", "vk:my-music"):
        return DetectedUrl(platform="vk", kind="playlist", normalized_url="vk://my-music")

    # Auto-prepend https:// for bare Telegram links like t.me/s/username
    if _TG_SCHEME_LESS_RE.match(url):
        url = f"https://{url}"

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path.lower()
    query = parse_qs(parsed.query)

    # Telegram channel, group, invite link, or single audio post
    if host in _TG_HOSTS:
        return _detect_telegram_url(url, parsed.path)

    # YouTube Music
    if host == "music.youtube.com":
        if "/playlist" in path or "/browse/" in path or ("list" in query and "v" not in query):
            return DetectedUrl(platform="youtube_music", kind="playlist", normalized_url=url)
        return DetectedUrl(platform="youtube_music", kind="track", normalized_url=url)

    # YouTube (videos, clips, Shorts, playlists)
    if host in ("youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"):
        if "/playlist" in path or ("list" in query and "v" not in query and host != "youtu.be"):
            return DetectedUrl(platform="youtube", kind="playlist", normalized_url=url)
        return DetectedUrl(platform="youtube", kind="track", normalized_url=url)

    # SoundCloud
    if host in ("soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"):
        if "/sets/" in path:
            return DetectedUrl(platform="soundcloud", kind="playlist", normalized_url=url)
        return DetectedUrl(platform="soundcloud", kind="track", normalized_url=url)

    # Spotify
    if host in ("open.spotify.com", "play.spotify.com"):
        if "/playlist/" in path or "/album/" in path:
            return DetectedUrl(platform="spotify", kind="playlist", normalized_url=url)
        if "/track/" in path:
            return DetectedUrl(platform="spotify", kind="track", normalized_url=url)
        raise ValueError("Поддерживаются ссылки Spotify на трек, альбом или плейлист")

    # Apple Music
    if host in ("music.apple.com", "itunes.apple.com"):
        if "/song/" in path or ("/album/" in path and "i" in query):
            return DetectedUrl(platform="apple_music", kind="track", normalized_url=url)
        if "/playlist/" in path or "/album/" in path:
            return DetectedUrl(platform="apple_music", kind="playlist", normalized_url=url)
        raise ValueError("Поддерживаются ссылки Apple Music на трек, альбом или плейлист")

    # VK Music
    if host in ("vk.com", "www.vk.com", "m.vk.com", "vk.ru", "m.vk.ru"):
        if (
            "/music/playlist/" in path
            or "/music/album/" in path
            or "audio_playlist" in path
            or "audio_playlist" in lower
            or ("z" in query and any("audio_playlist" in v for v in query["z"]))
        ):
            return DetectedUrl(platform="vk", kind="playlist", normalized_url=url)
        if "/audio" in path or ("z" in query and any("audio" in v for v in query["z"])):
            return DetectedUrl(platform="vk", kind="track", normalized_url=url)
        # Default VK music page -> user's "Моя музыка"
        if "/audios" in path:
            return DetectedUrl(platform="vk", kind="playlist", normalized_url=url)
        raise ValueError("Поддерживаются ссылки VK на трек, плейлист, альбом или «Мою музыку»")

    raise ValueError(
        "Неподдерживаемая платформа. Поддерживаются: YouTube, YouTube Music, SoundCloud, Spotify, Apple Music, VK, Telegram."
    )
