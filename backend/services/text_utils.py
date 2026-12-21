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
