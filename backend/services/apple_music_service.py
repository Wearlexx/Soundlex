from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
from bs4 import BeautifulSoup

from services.youtube_service import ProgressCb, download_youtube_track


def _format_artwork_url(url_template: str | None, size: int = 1000) -> str | None:
    if not url_template:
        return None
    url = url_template.replace("{w}", str(size)).replace("{h}", str(size))
    url = url.replace("{f}", "jpg").replace("{c}", "bb")
    return re.sub(r"/\d+x\d+bb\.(?:webp|jpg|png)$", f"/{size}x{size}bb.jpg", url)


def _walk_json_for_tracks(obj: Any, found: list[dict[str, Any]], default_album: str, default_cover: str | None) -> None:
    if isinstance(obj, dict):
        # Apple Music serialized-server-data track lockup shape
        if obj.get("itemKind") == "trackLockup" or obj.get("kind") == "song":
            title = obj.get("title") or obj.get("name")
            if isinstance(title, str) and title.strip():
                artist = ""
                if isinstance(obj.get("subtitleLinks"), list) and obj["subtitleLinks"]:
                    artist = ", ".join(
                        str(x.get("title", "")).strip()
                        for x in obj["subtitleLinks"]
                        if isinstance(x, dict) and x.get("title")
                    )
                elif isinstance(obj.get("artistName"), str):
                    artist = obj["artistName"].strip()
                artwork = obj.get("artwork") or {}
                cover = None
                if isinstance(artwork, dict):
                    cover = _format_artwork_url(artwork.get("dictionary", {}).get("url") or artwork.get("url"))
                dur_ms = obj.get("duration") or 0
                duration = float(dur_ms) / 1000.0 if dur_ms and dur_ms > 1000 else float(dur_ms or 0)
                found.append(
                    {
                        "title": title.strip(),
                        "artist": artist or "Unknown Artist",
                        "album": obj.get("albumName") or default_album,
                        "duration": duration,
                        "thumbnail": cover or default_cover,
                        "url": obj.get("contentDescriptor", {}).get("url") or "",
                    }
                )
        for v in obj.values():
            _walk_json_for_tracks(v, found, default_album, default_cover)
    elif isinstance(obj, list):
        for item in obj:
            _walk_json_for_tracks(item, found, default_album, default_cover)


def inspect_apple_music(url: str, proxy: str | None = None) -> dict[str, Any]:
    client_kwargs: dict[str, Any] = {
        "timeout": 20.0,
        "follow_redirects": True,
        "headers": {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
    }
    if proxy and proxy.strip():
        client_kwargs["proxy"] = proxy.strip()

    with httpx.Client(**client_kwargs) as client:
        resp = client.get(url)
        resp.raise_for_status()
        html = resp.text

    soup = BeautifulSoup(html, "html.parser")
    parsed_url = urlparse(url)
    song_id = parse_qs(parsed_url.query).get("i", [None])[0]
    is_single = "/song/" in parsed_url.path.lower() or bool(song_id)

    og_title = soup.find("meta", property="og:title")
    og_image = soup.find("meta", property="og:image")
    page_title = (og_title.get("content") if og_title else "") or (soup.title.string if soup.title else "Apple Music")
    page_cover = _format_artwork_url(og_image.get("content") if og_image else None)

    ld_title = page_title
    ld_artist = "Unknown Artist"
    ld_tracks: list[dict[str, Any]] = []

    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        if data.get("name"):
            ld_title = str(data["name"]).strip()
        if data.get("image"):
            img = data["image"][0] if isinstance(data["image"], list) else data["image"]
            if isinstance(img, str):
                page_cover = _format_artwork_url(img) or page_cover
        by_artist = data.get("byArtist")
        if isinstance(by_artist, dict) and by_artist.get("name"):
            ld_artist = str(by_artist["name"]).strip()
        elif isinstance(by_artist, list) and by_artist:
            ld_artist = ", ".join(str(a.get("name", "")) for a in by_artist if isinstance(a, dict) and a.get("name")) or ld_artist

        raw_tracks = data.get("track") or []
        if isinstance(raw_tracks, list):
            for t in raw_tracks:
                if not isinstance(t, dict) or not t.get("name"):
                    continue
                t_artist = ld_artist
                t_by = t.get("byArtist")
                if isinstance(t_by, dict) and t_by.get("name"):
                    t_artist = str(t_by["name"]).strip()
                ld_tracks.append(
                    {
                        "url": t.get("url") or url,
                        "title": str(t["name"]).strip(),
                        "artist": t_artist,
                        "album": ld_title,
                        "duration": 0.0,
                        "thumbnail": page_cover,
                    }
                )

    if not ld_tracks:
        ssr_script = soup.find("script", id="serialized-server-data")
        if ssr_script and ssr_script.string:
            try:
                ssr_data = json.loads(ssr_script.string)
                walked: list[dict[str, Any]] = []
                _walk_json_for_tracks(ssr_data, walked, ld_title, page_cover)
                seen_keys: set[tuple[str, str]] = set()
                for item in walked:
                    key = (item["title"].lower(), item["artist"].lower())
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    if not item.get("url"):
                        item["url"] = f"{url}#track-{len(ld_tracks)}"
                    ld_tracks.append(item)
            except Exception:
                pass

    if is_single:
        if ld_tracks:
            chosen = None
            if song_id:
                chosen = next((t for t in ld_tracks if song_id in str(t.get("url", ""))), None)
            chosen = chosen or ld_tracks[0]
            return {"kind": "track", **chosen, "thumbnail": chosen.get("thumbnail") or page_cover}
        return {
            "kind": "track",
            "url": url,
            "title": re.sub(r"\s*on Apple Music.*$", "", ld_title, flags=re.IGNORECASE).strip(),
            "artist": ld_artist,
            "album": "Apple Music",
            "duration": 0.0,
            "thumbnail": page_cover,
        }

    return {
        "kind": "playlist",
        "title": re.sub(r"\s*on Apple Music.*$", "", ld_title, flags=re.IGNORECASE).strip(),
        "thumbnail": page_cover,
        "tracks": ld_tracks,
    }


def download_apple_music_track(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
) -> dict[str, Any]:
    title = (track_meta.get("title") or "Untitled").strip()
    artist = (track_meta.get("artist") or "Unknown Artist").strip()
    album = (track_meta.get("album") or "Apple Music").strip()
    cover_url = track_meta.get("thumbnail")
    source_url = track_meta.get("url") or f"applemusic://{artist}/{title}"

    search_query = f"ytsearch1:{artist} - {title} audio" if artist.lower() != "unknown artist" else f"ytsearch1:{title} audio"

    result = download_youtube_track(
        url=search_query,
        music_dir=music_dir,
        covers_dir=covers_dir,
        proxy=proxy,
        progress_cb=progress_cb,
        override_title=title,
        override_artist=artist,
        override_album=album,
        override_cover_url=cover_url,
        crop_cover_square=False,
    )
    result["source_url"] = source_url
    return result
