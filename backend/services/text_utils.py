from __future__ import annotations

import re

# Bracketed tags like (Official Video), [Official Music Video], [4K], (Lyrics), etc.
_BRACKET_NOISE_RE = re.compile(
    r"""
    [\(\[\{]\s*
    (?:
        official\s+(?:music\s+)?video|
        official\s+audio|
        official\s+lyric(?:s)?\s+video|
        official\s+visualizer|
        official\s+hd\s+video|
        official\s+clip|
        music\s+video|
        lyric(?:s)?\s+video|
        lyrics?|
        visualizer|
        audio\s+only|
        video\s+clip|
        hd\s*(?:video|audio|remaster(?:ed)?)?|
        hq\s*(?:audio|video)?|
        4k\s*(?:video|remaster(?:ed)?|uhd|hdr)?|
        uhd|
        hdr|
        8k|
        1080p(?:\s*60fps)?|
        720p|
        60fps|
        full\s*hd|
        m/?v|
        премьера(?:\s+клипа|\s+трека)?|
        клип|
        официальный\s+клип|
        официальное\s+аудио|
        текст\s+песни
    )
    \s*[\)\]\}]
    """,
    re.IGNORECASE | re.VERBOSE,
)

# Trailing pipe/slash descriptors e.g. " | Official Video"
_TRAILING_NOISE_RE = re.compile(
    r"""
    \s*[\|•/]\s*
    (?:
        official\s+(?:music\s+)?video|
        official\s+audio|
        official\s+lyric(?:s)?\s+video|
        music\s+video|
        lyric(?:s)?\s+video|
        visualizer|
        4k(?:\s+remaster(?:ed)?)?|
        hd|
        full\s*hd|
        премьера(?:\s+клипа|\s+трека)?|
        официальный\s+клип
    ).*$
    """,
    re.IGNORECASE | re.VERBOSE,
)

_WHITESPACE_RE = re.compile(r"\s{2,}")
_INVALID_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')
_ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def strip_ansi(text: str) -> str:
    return _ANSI_ESCAPE_RE.sub("", text or "")


def format_user_error(exc: Exception | str) -> str:
    raw = strip_ansi(str(exc)).strip()
    lower = raw.lower()

    if any(
        tok in lower
        for tok in (
            "connection",
            "timed out",
            "timeout",
            "name or service not known",
            "getaddrinfo failed",
            "network is unreachable",
            "proxy",
            "unable to connect",
            "failed to establish",
        )
    ):
        return "Нет подключения к сети или прокси недоступен"

    if any(
        tok in lower
        for tok in (
            "private video",
            "video unavailable",
            "not available",
            "unavailable",
            "removed",
            "deleted",
            "copyright",
            "404",
            "sign in to confirm",
            "age-restricted",
            "geo-restricted",
        )
    ):
        return "Трек недоступен, удалён или ограничен на площадке"

    if (
        "ffprobe and ffmpeg not found" in lower
        or "ffmpeg not found" in lower
        or "ffmpeg is not installed" in lower
        or "cannot find ffmpeg" in lower
        or "ffprobe not found" in lower
        or ("no such file" in lower and ("ffmpeg" in lower or "ffprobe" in lower))
    ):
        return "Не найден ffmpeg — установите зависимости в настройках"

    if any(
        tok in lower
        for tok in (
            "неподдерживаемая платформа",
            "некорректный url",
            "пустая ссылка",
            "этот канал закрытый",
            "публичных telegram-каналов",
            "telegram",
            "яндекс",
            "плейлист закрытый",
            "мне нравится",
        )
    ):
        return raw

    if "unsupported url" in lower or "is not a valid url" in lower:
        return "Некорректная или неподдерживаемая ссылка"

    if "403" in lower or "forbidden" in lower:
        return "YouTube отклонил загрузку (HTTP 403). Попробуйте повторить или указать прокси в настройках"

    if "vk токен" in lower or "token" in lower:
        return "Ошибка авторизации VK — проверьте VK Токен в настройках"

    cleaned = re.sub(r"\s+", " ", raw)
    return cleaned[:220] if cleaned else "Неизвестная ошибка загрузки"


def clean_artist_name(artist: str | None) -> str:
    if not artist:
        return "Unknown Artist"
    cleaned = re.sub(r"\s*-\s*Topic$", "", artist.strip(), flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+VEVO$", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip() or "Unknown Artist"


def clean_youtube_title(raw_title: str, uploader: str | None = None) -> tuple[str, str]:
    """
    Removes common YouTube noise tags from track titles and infers artist/title.
    Returns (clean_title, clean_artist).
    """
    title = (raw_title or "").strip()
    title = _BRACKET_NOISE_RE.sub("", title)
    title = _TRAILING_NOISE_RE.sub("", title)
    title = _WHITESPACE_RE.sub(" ", title)
    title = re.sub(r"\s*[-–—]+\s*$", "", title).strip(" -–—|")

    artist = clean_artist_name(uploader)

    # Split "Artist - Title" when present in YouTube video titles
    split_match = re.match(r"^([^–—\-]{1,64})\s+[-–—]\s+(.+)$", title)
    if split_match:
        left, right = split_match.group(1).strip(), split_match.group(2).strip()
        if left and right:
            artist = clean_artist_name(left)
            title = right

    return (title or (raw_title or "Untitled").strip(), artist)


def sanitize_filename(name: str, max_len: int = 120) -> str:
    cleaned = _INVALID_FILENAME_RE.sub("_", (name or "track").strip())
    cleaned = cleaned.strip(". ")
    if not cleaned:
        cleaned = "track"
    return cleaned[:max_len]
