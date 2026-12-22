from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

from models import PlatformType

ImportKind = Literal["track", "playlist"]

_TG_HOSTS = ("t.me", "www.t.me", "telegram.me", "www.telegram.me", "telegram.dog")
_TG_SCHEME_LESS_RE = re.compile(r"^(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)/", re.IGNORECASE)
_YM_HOSTS = (
    "music.yandex.ru",
    "m.music.yandex.ru",
    "music.yandex.by",
    "m.music.yandex.by",
    "music.yandex.kz",
    "m.music.yandex.kz",
    "music.yandex.com",
    "m.music.yandex.com",
    "music.yandex.uz",
    "m.music.yandex.uz",
    "music.yandex.ua",
    "m.music.yandex.ua",
)
_YM_SCHEME_LESS_RE = re.compile(r"^(?:m\.)?music\.yandex\.(?:ru|by|kz|com|uz|ua)/", re.IGNORECASE)


@dataclass(frozen=True)
class DetectedUrl:
    platform: PlatformType
    kind: ImportKind
    normalized_url: str


PRIVATE_TG_MSG = "Этот канал закрытый. Скачивание доступно только для публичных Telegram-каналов"


def _detect_telegram_url(raw_url: str, parsed_path: str) -> DetectedUrl:
    parts = [p for p in parsed_path.strip("/").split("/") if p]
    if not parts:
        raise ValueError("Укажите ссылку на публичный Telegram-канал или пост с аудио")

    # Private invite links & private channel IDs are not accessible without login
    if parts[0].startswith("+") or parts[0].lower() in ("joinchat", "c"):
        raise ValueError(PRIVATE_TG_MSG)

    # Public web preview link: https://t.me/s/<username>[/<msg_id>]
    if parts[0].lower() == "s" and len(parts) >= 2:
        username = parts[1]
        if username.startswith("+"):
            raise ValueError(PRIVATE_TG_MSG)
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


def _detect_yandex_music_url(raw_url: str, parsed_path: str, parsed_fragment: str = "") -> DetectedUrl:
    parts = [p for p in parsed_path.strip("/").split("/") if p]
    if parts and parts[0].lower() == "iframe":
        parts = parts[1:]
    if not parts and parsed_fragment:
        parts = [p for p in parsed_fragment.strip("/").split("/") if p]

    if len(parts) >= 4 and parts[0].lower() == "album" and parts[2].lower() == "track" and parts[1].isdigit() and parts[3].isdigit():
        return DetectedUrl(
            platform="yandex_music",
            kind="track",
            normalized_url=f"https://music.yandex.ru/album/{parts[1]}/track/{parts[3]}",
        )
    if len(parts) >= 2 and parts[0].lower() == "track" and parts[1].isdigit():
        return DetectedUrl(
            platform="yandex_music",
            kind="track",
            normalized_url=f"https://music.yandex.ru/track/{parts[1]}",
        )
    if len(parts) >= 2 and parts[0].lower() == "album" and parts[1].isdigit():
        return DetectedUrl(
            platform="yandex_music",
            kind="playlist",
            normalized_url=f"https://music.yandex.ru/album/{parts[1]}",
        )
    if len(parts) >= 4 and parts[0].lower() == "users" and parts[2].lower() == "playlists" and parts[3].isdigit():
        return DetectedUrl(
            platform="yandex_music",
            kind="playlist",
            normalized_url=f"https://music.yandex.ru/users/{parts[1]}/playlists/{parts[3]}",
        )
    if len(parts) >= 2 and parts[0].lower() == "playlists":
        return DetectedUrl(
            platform="yandex_music",
            kind="playlist",
            normalized_url=f"https://music.yandex.ru/playlists/{parts[1]}",
        )
    if len(parts) >= 2 and parts[0].lower() == "artist" and parts[1].isdigit():
        return DetectedUrl(
            platform="yandex_music",
            kind="playlist",
            normalized_url=f"https://music.yandex.ru/artist/{parts[1]}",
        )
    raise ValueError("Поддерживаются ссылки Яндекс Музыки на трек, альбом, плейлист или исполнителя")


def detect_url(raw_url: str) -> DetectedUrl:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Пустая ссылка")

    lower = url.lower()
    if lower in ("vk://my-music", "vk://mymusic", "vk://me", "vk:my-music"):
        return DetectedUrl(platform="vk", kind="playlist", normalized_url="vk://my-music")
    if lower in ("yandex://likes", "ym://likes", "yandex://my-music", "yandex:likes"):
        return DetectedUrl(platform="yandex_music", kind="playlist", normalized_url="yandex://likes")

    # Auto-prepend https:// for bare Telegram or Yandex Music links
    if _TG_SCHEME_LESS_RE.match(url) or _YM_SCHEME_LESS_RE.match(url):
        url = f"https://{url}"

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path.lower()
    query = parse_qs(parsed.query)

    # Yandex Music
    if host in _YM_HOSTS:
        return _detect_yandex_music_url(url, parsed.path, parsed.fragment)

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
        "Неподдерживаемая платформа. Поддерживаются: YouTube, YouTube Music, SoundCloud, Spotify, Apple Music, VK, Яндекс Музыка, Telegram."
    )
