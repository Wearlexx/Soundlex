from __future__ import annotations

from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

from models import PlatformType

ImportKind = Literal["track", "playlist"]


@dataclass(frozen=True)
class DetectedUrl:
    platform: PlatformType
    kind: ImportKind
    normalized_url: str


def detect_url(raw_url: str) -> DetectedUrl:
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Пустая ссылка")

    lower = url.lower()
    if lower in ("vk://my-music", "vk://mymusic", "vk://me", "vk:my-music"):
        return DetectedUrl(platform="vk", kind="playlist", normalized_url="vk://my-music")

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    path = parsed.path.lower()
    query = parse_qs(parsed.query)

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
        "Неподдерживаемая платформа. Поддерживаются: YouTube, YouTube Music, SoundCloud, Spotify, Apple Music, VK."
    )
