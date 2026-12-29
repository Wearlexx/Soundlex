from __future__ import annotations

import asyncio
import json
import mimetypes
import re
import threading
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator
from urllib.parse import quote, urlparse

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
import httpx
from pydantic import BaseModel

from pathlib import Path
from config import DB_PATH, DEFAULT_PORT, USER_DATA_DIR, ensure_dirs, load_settings, save_settings
from database import get_track, init_db
from models import (
    DependenciesStatus,
    HealthResponse,
    ImportRequest,
    ImportResponse,
    InstallDepsRequest,
    QueueItemModel,
    RenderEffectRequest,
    RenderEffectResponse,
    SettingsModel,
    SettingsUpdate,
    SyncPlaylistResponse,
)
from queue_manager import queue_manager
from services.deps_checker import check_dependencies, install_dependencies
from services.effects_service import render_track_effect
from services.ffmpeg_utils import find_ffmpeg
from services.loudness_service import loudness_analyzer
from services.lyrics_service import find_lyrics
from services.playlist_sync_service import playlist_sync_manager
from services.room_service import (
    room_manager,
    save_remote_track_to_library,
    share_manager,
)
from services.room_web_pages import render_room_guest_html, render_share_track_html
from services.tags_service import (
    auto_enrich_dirty_tracks,
    auto_enrich_track,
    search_itunes_covers,
    update_track_tags,
)
from services.karaoke_ai_service import (
    get_cached_karaoke_path,
    is_model_downloaded,
    separate_instrumental,
)
from services.tunnel_service import tunnel_service
from services.taskbar_monitor import (
    get_taskbar_state,
    get_taskbar_trace,
    is_interpolating,
    register_widget_stream,
    sync_widget_transform,
    sync_widget_zorder,
    unregister_widget_stream,
    wait_for_taskbar_change,
)
from services.text_utils import format_user_error
from services.video_service import find_and_resolve_music_video, get_cached_or_extract_stream
from services.waveform_service import waveform_analyzer
from ws_manager import broadcaster


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    ensure_dirs()
    init_db()
    loop = asyncio.get_running_loop()
    broadcaster.attach_loop(loop)
    room_manager.attach_loop(loop)

    def _delayed_scans() -> None:
        try:
            loudness_analyzer.schedule_missing_scan()
        except Exception:
            pass
        try:
            waveform_analyzer.schedule_missing_scan()
        except Exception:
            pass

    delayed_scan_handle = loop.call_later(
        45, lambda: threading.Thread(target=_delayed_scans, daemon=True).start()
    )
    playlist_sync_manager.start_scheduler()
    try:
        yield
    finally:
        delayed_scan_handle.cancel()
        playlist_sync_manager.stop_scheduler()
        loudness_analyzer.shutdown()
        waveform_analyzer.shutdown()
        queue_manager.shutdown()
        room_manager.cleanup()
        tunnel_service.stop_tunnel()


app = FastAPI(title="Soundlex Backend", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_PUBLIC_TUNNEL_PATH_PATTERNS = (
    re.compile(r"^/room/[A-Za-z0-9]{4,12}$"),
    re.compile(r"^/share/[A-Za-z0-9_-]{4,24}$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/state$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/audio/\d+$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/cover/\d+$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/queue/upload$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/chat$"),
    re.compile(r"^/api/rooms/[A-Za-z0-9]{4,12}/control$"),
    re.compile(r"^/ws/room/[A-Za-z0-9]{4,12}$"),
    re.compile(r"^/api/share/[A-Za-z0-9_-]{4,24}$"),
    re.compile(r"^/api/share/[A-Za-z0-9_-]{4,24}/audio$"),
    re.compile(r"^/api/share/[A-Za-z0-9_-]{4,24}/cover$"),
)


def _is_remote_request(headers: dict[str, str]) -> bool:
    for h in ("cf-connecting-ip", "cf-ray", "x-forwarded-for"):
        if headers.get(h):
            return True
    host = (headers.get("host") or "").strip().lower()
    if host and not (host.startswith("127.0.0.1") or host.startswith("localhost") or host.startswith("[::1]")):
        return True
    return False


def _is_public_tunnel_path(path: str) -> bool:
    if path == "/api/tunnel/ping":
        return True
    return any(p.match(path) for p in _PUBLIC_TUNNEL_PATH_PATTERNS)


@app.middleware("http")
async def tunnel_security_middleware(request: Request, call_next):
    hdrs = {k.lower(): v for k, v in request.headers.items()}
    if _is_remote_request(hdrs):
        if request.url.path == "/favicon.ico":
            return Response(status_code=204)
        if not _is_public_tunnel_path(request.url.path):
            return JSONResponse(
                status_code=403,
                content={"detail": "Доступ запрещён через публичный туннель"},
            )
    return await call_next(request)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    settings, ffmpeg, deps_status = await asyncio.gather(
        asyncio.to_thread(load_settings),
        asyncio.to_thread(find_ffmpeg),
        asyncio.to_thread(check_dependencies),
    )
    return HealthResponse(
        status="ok",
        port=DEFAULT_PORT,
        db_path=str(DB_PATH),
        music_dir=settings["music_dir"],
        ffmpeg_available=ffmpeg is not None,
        ffmpeg_path=ffmpeg,
        missing_dependencies=deps_status["missing"],
        dependencies=deps_status["dependencies"],
    )


@app.get("/api/dependencies", response_model=DependenciesStatus)
async def get_dependencies() -> DependenciesStatus:
    status = await asyncio.to_thread(check_dependencies, True)
    return DependenciesStatus(**status)


@app.post("/api/dependencies/install", response_model=DependenciesStatus)
async def install_missing_dependencies(
    payload: InstallDepsRequest | None = None,
) -> DependenciesStatus:
    settings = load_settings()
    proxy = settings.get("proxy") or None
    packages = payload.packages if payload else None

    def _progress(status: str, message: str) -> None:
        broadcaster.broadcast_threadsafe(
            {"type": "deps_install_status", "status": status, "message": message}
        )

    try:
        updated = await asyncio.to_thread(
            install_dependencies,
            packages=packages,
            proxy=proxy,
            progress_cb=_progress,
        )
        return DependenciesStatus(**updated)
    except Exception as exc:
        msg = format_user_error(exc)
        broadcaster.broadcast_threadsafe(
            {"type": "deps_install_status", "status": "error", "message": msg}
        )
        raise HTTPException(status_code=500, detail=msg) from exc


@app.get("/api/settings", response_model=SettingsModel)
async def get_settings() -> SettingsModel:
    return SettingsModel(**load_settings())


@app.put("/api/settings", response_model=SettingsModel)
async def update_settings(payload: SettingsUpdate) -> SettingsModel:
    updated = save_settings(payload.model_dump(exclude_none=True))
    return SettingsModel(**updated)


@app.post("/api/import", response_model=ImportResponse)
async def import_media(payload: ImportRequest) -> ImportResponse:
    try:
        return await asyncio.to_thread(queue_manager.submit_import, payload.url, payload.limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class FindMusicVideoRequest(BaseModel):
    track_id: int | None = None
    title: str
    artist: str = ""
    source_url: str | None = None
    exclude_ids: list[str] = []
    preferred_video_id: str | None = None
    force_refresh: bool = False


@app.post("/api/music-video/find")
async def find_music_video(payload: FindMusicVideoRequest) -> dict:
    try:
        result = await asyncio.to_thread(
            find_and_resolve_music_video,
            track_id=payload.track_id,
            title=payload.title,
            artist=payload.artist,
            source_url=payload.source_url,
            exclude_ids=payload.exclude_ids,
            preferred_video_id=payload.preferred_video_id,
            force_refresh=payload.force_refresh,
        )
        if result.get("found") and result.get("video_id"):
            result["stream_url"] = (
                f"http://127.0.0.1:{DEFAULT_PORT}/api/music-video/stream/{result['video_id']}"
            )
        return result
    except Exception as exc:
        return {"found": False, "message": format_user_error(exc)}


@app.get("/api/music-video/thumb/{video_id}")
async def proxy_music_video_thumb(video_id: str) -> Response:
    if not re.match(r"^[A-Za-z0-9_-]{11}$", (video_id or "").strip()):
        raise HTTPException(status_code=400, detail="Некорректный ID видео")
    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    async with httpx.AsyncClient(follow_redirects=True, timeout=10.0, proxy=proxy) as client:
        for variant in ("mqdefault.jpg", "hqdefault.jpg"):
            try:
                r = await client.get(f"https://i.ytimg.com/vi/{video_id}/{variant}")
                if r.status_code == 200 and r.content:
                    return Response(
                        content=r.content,
                        media_type="image/jpeg",
                        headers={
                            "Cache-Control": "public, max-age=86400",
                            "Access-Control-Allow-Origin": "*",
                        },
                    )
            except Exception:
                continue
    raise HTTPException(status_code=404, detail="Превью недоступно")


@app.get("/api/music-video/stream/{video_id}")
async def stream_music_video(video_id: str, request: Request) -> StreamingResponse:
    try:
        stream_info = await asyncio.to_thread(get_cached_or_extract_stream, video_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc

    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    headers = dict(stream_info.get("headers") or {})
    range_header = request.headers.get("range")
    if range_header:
        headers["Range"] = range_header

    client = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(30.0, connect=12.0),
        proxy=proxy,
    )
    try:
        req = client.build_request("GET", stream_info["url"], headers=headers)
        upstream = await client.send(req, stream=True)
    except Exception as exc:
        await client.aclose()
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc

    if upstream.status_code >= 400:
        status_code = upstream.status_code
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(status_code=status_code, detail="Поток клипа временно недоступен")

    out_headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
    }
    content_type = upstream.headers.get("content-type") or stream_info.get("content_type") or "video/mp4"
    for h_name, out_name in (
        ("content-length", "Content-Length"),
        ("content-range", "Content-Range"),
    ):
        val = upstream.headers.get(h_name)
        if val:
            out_headers[out_name] = val

    async def _body_iter() -> AsyncGenerator[bytes, None]:
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=128 * 1024):
                if await request.is_disconnected():
                    break
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        _body_iter(),
        status_code=upstream.status_code,
        media_type=content_type,
        headers=out_headers,
    )


class FindLyricsRequest(BaseModel):
    track_id: int | None = None
    title: str
    artist: str = ""
    album: str = ""
    duration: float = 0.0
    file_path: str | None = None
    exclude_ids: list[int] = []
    force_refresh: bool = False


@app.post("/api/lyrics/find")
async def find_track_lyrics(payload: FindLyricsRequest) -> dict:
    try:
        return await asyncio.to_thread(
            find_lyrics,
            track_id=payload.track_id,
            title=payload.title,
            artist=payload.artist,
            album=payload.album,
            duration=payload.duration,
            file_path=payload.file_path,
            exclude_ids=payload.exclude_ids,
            force_refresh=payload.force_refresh,
        )
    except Exception as exc:
        return {
            "found": False,
            "synced": False,
            "lines": [],
            "message": format_user_error(exc),
        }


@app.post("/api/render-effect", response_model=RenderEffectResponse)
async def render_effect(payload: RenderEffectRequest) -> RenderEffectResponse:
    try:
        result = await asyncio.to_thread(
            render_track_effect,
            payload.track_id,
            payload.speed,
            payload.reverb,
            payload.preset,
        )
        return RenderEffectResponse(**result)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/loudness/analyze")
async def analyze_missing_loudness() -> dict[str, int]:
    scheduled = await asyncio.to_thread(loudness_analyzer.schedule_missing_scan)
    return {"scheduled": scheduled}


@app.post("/api/waveform/analyze")
async def analyze_missing_waveforms() -> dict[str, int]:
    scheduled = await asyncio.to_thread(waveform_analyzer.schedule_missing_scan)
    return {"scheduled": scheduled}


class UpdateTrackTagsRequest(BaseModel):
    title: str
    artist: str = "Unknown Artist"
    album: str = "Unknown Album"
    cover_file_path: str | None = None
    cover_url: str | None = None


@app.get("/api/covers/search")
async def search_covers(q: str, limit: int = 6) -> dict:
    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    items = await asyncio.to_thread(search_itunes_covers, q, proxy=proxy, limit=limit)
    return {"items": items}


@app.post("/api/tracks/{track_id}/tags")
async def update_track_tags_endpoint(track_id: int, payload: UpdateTrackTagsRequest) -> dict:
    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    try:
        result = await asyncio.to_thread(
            update_track_tags,
            track_id,
            title=payload.title,
            artist=payload.artist,
            album=payload.album,
            cover_file_path=payload.cover_file_path,
            cover_url=payload.cover_url,
            proxy=proxy,
        )
        broadcaster.broadcast_threadsafe(
            {"type": "track_imported", "track": result["track"]}
        )
        return result
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/tracks/{track_id}/ai-tags")
async def ai_enrich_track_endpoint(track_id: int) -> dict:
    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    try:
        result = await asyncio.to_thread(auto_enrich_track, track_id, proxy=proxy)
        broadcaster.broadcast_threadsafe(
            {"type": "track_imported", "track": result["track"]}
        )
        return result
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/tracks/ai-tags-batch")
async def ai_enrich_batch_endpoint(limit: int = 25) -> dict:
    settings = load_settings()
    proxy = (settings.get("proxy") or "").strip() or None
    try:
        result = await asyncio.to_thread(auto_enrich_dirty_tracks, limit=limit, proxy=proxy)
        broadcaster.broadcast_threadsafe({"type": "library_updated"})
        return result
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


class KaraokeSeparateRequest(BaseModel):
    track_id: int | None = None
    audio_url: str | None = None
    title: str = ""
    artist: str = ""


@app.get("/api/karaoke/status")
async def api_karaoke_status() -> dict:
    return {"model_ready": is_model_downloaded()}


@app.post("/api/karaoke/separate")
async def api_karaoke_separate(payload: KaraokeSeparateRequest) -> dict:
    try:
        result = await asyncio.to_thread(
            separate_instrumental,
            track_id=payload.track_id,
            audio_url=payload.audio_url,
            title=payload.title,
            artist=payload.artist,
        )
        return {
            "found": True,
            "cache_key": result["cache_key"],
            "stream_url": f"/api/karaoke/stream/{result['cache_key']}",
            "cached": bool(result.get("cached", False)),
            "elapsed_sec": result.get("elapsed_sec"),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.get("/api/karaoke/stream/{cache_key}")
async def api_karaoke_stream(cache_key: str) -> FileResponse:
    fp = get_cached_karaoke_path(cache_key)
    if not fp:
        raise HTTPException(status_code=404, detail="Караоке-файл не найден")
    return FileResponse(str(fp), media_type="audio/mpeg", headers={"Access-Control-Allow-Origin": "*"})


_overlay_state: dict = {
    "track_id": None,
    "title": "",
    "artist": "",
    "album": "",
    "cover_path": None,
    "public_cover_url": None,
    "cover_url": None,
    "is_playing": False,
    "current_time": 0.0,
    "duration": 0.0,
    "speed": 1.0,
    "effect_preset": "normal",
    "accent_rgb": {"r": 29, "g": 185, "b": 84},
    "updated_at": 0,
}


class OverlayStateRequest(BaseModel):
    track_id: int | None = None
    title: str = ""
    artist: str = ""
    album: str = ""
    cover_path: str | None = None
    public_cover_url: str | None = None
    is_playing: bool = False
    current_time: float = 0.0
    duration: float = 0.0
    speed: float = 1.0
    effect_preset: str = "normal"
    accent_rgb: dict[str, int] = {"r": 29, "g": 185, "b": 84}
    updated_at: int = 0


def _build_overlay_public_state() -> dict:
    data = dict(_overlay_state)
    tid = data.get("track_id")
    if tid and data.get("cover_path"):
        ver = int(data.get("updated_at") or 0)
        data["cover_url"] = f"/api/overlay/cover/{tid}?v={ver}"
    elif data.get("public_cover_url"):
        data["cover_url"] = data["public_cover_url"]
    else:
        data["cover_url"] = None
    return data


@app.post("/api/overlay/state")
async def post_overlay_state(payload: OverlayStateRequest) -> dict:
    global _overlay_state
    _overlay_state = payload.model_dump()
    public_state = _build_overlay_public_state()
    broadcaster.broadcast_threadsafe({"type": "overlay_state", "state": public_state})
    return {"ok": True}


@app.get("/api/overlay/state")
async def get_overlay_state() -> dict:
    return _build_overlay_public_state()


@app.get("/api/overlay/cover/{track_id}")
async def get_overlay_cover(track_id: int) -> FileResponse:
    track = get_track(int(track_id))
    cover_path = (track or {}).get("cover_path")
    if not cover_path:
        raise HTTPException(status_code=404, detail="Cover not found")
    p = Path(str(cover_path))
    if not p.exists() or not p.is_file():
        raise HTTPException(status_code=404, detail="Cover file missing")
    media_type = "image/png" if p.suffix.lower() == ".png" else "image/jpeg"
    return FileResponse(str(p), media_type=media_type, headers={"Cache-Control": "no-cache"})


_OVERLAY_HTML = """<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Soundlex OBS Overlay</title>
<style>
  :root {
    --accent-r: 29;
    --accent-g: 185;
    --accent-b: 84;
    --accent: rgb(var(--accent-r), var(--accent-g), var(--accent-b));
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    background: transparent !important;
    overflow: hidden;
    font-family: 'Segoe UI', Inter, system-ui, -apple-system, sans-serif;
    color: #ffffff;
    -webkit-font-smoothing: antialiased;
  }
  .stage {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    padding: 12px;
  }
  .card {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    width: 420px;
    max-width: 100%;
    padding: 12px 16px 14px 12px;
    border-radius: 18px;
    overflow: hidden;
    opacity: 1;
    transform: translateY(0);
    transition: opacity 320ms ease, transform 320ms cubic-bezier(.22,1,.36,1);
  }
  .card.hidden {
    opacity: 0;
    transform: translateY(10px);
    pointer-events: none;
  }
  /* Glass theme (default) */
  body.theme-glass .card {
    background: linear-gradient(135deg, rgba(16, 18, 26, 0.84), rgba(10, 12, 18, 0.78));
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45), 0 0 28px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.22);
    backdrop-filter: blur(18px) saturate(140%);
  }
  body.theme-glass .glow {
    position: absolute;
    inset: -40px;
    background: radial-gradient(circle at 18% 50%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.34), transparent 58%);
    pointer-events: none;
    z-index: 0;
  }
  /* Minimal theme */
  body.theme-minimal .card {
    background: transparent;
    border: none;
    box-shadow: none;
    text-shadow: 0 2px 12px rgba(0, 0, 0, 0.85);
    padding: 6px;
  }
  body.theme-minimal .glow { display: none; }
  /* Compact theme */
  body.theme-compact .card {
    width: auto;
    min-width: 260px;
    max-width: 360px;
    border-radius: 999px;
    padding: 7px 14px 7px 7px;
    background: rgba(14, 16, 24, 0.86);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(16px);
  }
  body.theme-compact .cover { width: 42px; height: 42px; border-radius: 999px; }
  body.theme-compact .progress-wrap, body.theme-compact .times, body.theme-compact .glow { display: none; }
  .cover {
    position: relative;
    z-index: 1;
    width: 64px;
    height: 64px;
    border-radius: 12px;
    overflow: hidden;
    flex-shrink: 0;
    background: rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.38);
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: none;
  }
  .cover img.loaded { display: block; }
  .cover-fallback {
    font-size: 24px;
    color: var(--accent);
    font-weight: 700;
  }
  .meta {
    position: relative;
    z-index: 1;
    min-width: 0;
    flex: 1;
  }
  .top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .title {
    font-size: 16px;
    font-weight: 700;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .artist {
    margin-top: 2px;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.72);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge {
    display: none;
    flex-shrink: 0;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.03em;
    background: rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.22);
    color: #fff;
    border: 1px solid rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.48);
  }
  .badge.show { display: inline-flex; }
  .progress-wrap {
    margin-top: 9px;
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent), #ffffff);
    transition: width 150ms linear;
  }
  .times {
    margin-top: 4px;
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    color: rgba(255, 255, 255, 0.56);
    font-variant-numeric: tabular-nums;
  }
  .eq {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 18px;
    flex-shrink: 0;
  }
  .eq span {
    width: 3px;
    border-radius: 999px;
    background: var(--accent);
    height: 5px;
    transition: height 180ms ease;
  }
  .playing .eq span:nth-child(1) { animation: bounce 0.9s ease-in-out infinite; }
  .playing .eq span:nth-child(2) { animation: bounce 0.72s ease-in-out 0.18s infinite; }
  .playing .eq span:nth-child(3) { animation: bounce 1.05s ease-in-out 0.34s infinite; }
  @keyframes bounce {
    0%, 100% { height: 5px; }
    50% { height: 18px; }
  }
</style>
</head>
<body class="theme-glass">
  <div class="stage">
    <div id="card" class="card hidden">
      <div class="glow"></div>
      <div class="cover">
        <img id="coverImg" alt="" />
        <div id="coverFallback" class="cover-fallback">♪</div>
      </div>
      <div class="meta">
        <div class="top-row">
          <div id="title" class="title">Soundlex</div>
          <span id="badge" class="badge"></span>
        </div>
        <div id="artist" class="artist">Нет активного трека</div>
        <div class="progress-wrap"><div id="progressFill" class="progress-fill"></div></div>
        <div class="times"><span id="curTime">0:00</span><span id="durTime">0:00</span></div>
      </div>
      <div class="eq"><span></span><span></span><span></span></div>
    </div>
  </div>
<script>
(() => {
  const params = new URLSearchParams(location.search);
  const rawTheme = (params.get('theme') || 'glass').toLowerCase();
  const theme = ['glass', 'minimal', 'compact'].includes(rawTheme) ? rawTheme : 'glass';
  const hideWhenPaused = params.get('hideWhenPaused') === '1' || params.get('hideWhenPaused') === 'true';
  document.body.className = 'theme-' + theme;

  const card = document.getElementById('card');
  const titleEl = document.getElementById('title');
  const artistEl = document.getElementById('artist');
  const badgeEl = document.getElementById('badge');
  const coverImg = document.getElementById('coverImg');
  const coverFallback = document.getElementById('coverFallback');
  const fillEl = document.getElementById('progressFill');
  const curEl = document.getElementById('curTime');
  const durEl = document.getElementById('durTime');

  let state = null;
  let lastSyncTs = Date.now();
  let currentCover = '';

  function fmt(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ':' + String(r).padStart(2, '0');
  }

  function applyState(next) {
    if (!next) return;
    state = next;
    lastSyncTs = Date.now();

    const rgb = next.accent_rgb || { r: 29, g: 185, b: 84 };
    document.documentElement.style.setProperty('--accent-r', String(rgb.r ?? 29));
    document.documentElement.style.setProperty('--accent-g', String(rgb.g ?? 185));
    document.documentElement.style.setProperty('--accent-b', String(rgb.b ?? 84));

    const hasTrack = Boolean(next.title);
    const shouldHide = !hasTrack || (hideWhenPaused && !next.is_playing);
    card.classList.toggle('hidden', shouldHide);
    card.classList.toggle('playing', Boolean(next.is_playing));

    titleEl.textContent = next.title || 'Soundlex';
    artistEl.textContent = next.artist || 'Unknown Artist';

    const preset = next.effect_preset || 'normal';
    if (preset === 'slowed') {
      badgeEl.textContent = 'Slowed';
      badgeEl.classList.add('show');
    } else if (preset === 'nightcore') {
      badgeEl.textContent = 'Nightcore';
      badgeEl.classList.add('show');
    } else {
      badgeEl.classList.remove('show');
    }

    const coverUrl = next.cover_url || '';
    if (coverUrl !== currentCover) {
      currentCover = coverUrl;
      if (coverUrl) {
        coverImg.onload = () => { coverImg.classList.add('loaded'); coverFallback.style.display = 'none'; };
        coverImg.onerror = () => { coverImg.classList.remove('loaded'); coverFallback.style.display = 'block'; };
        coverImg.src = coverUrl;
      } else {
        coverImg.classList.remove('loaded');
        coverFallback.style.display = 'block';
        coverImg.removeAttribute('src');
      }
    }
    tick();
  }

  function tick() {
    if (!state) return;
    const speed = Number(state.speed) > 0 ? Number(state.speed) : 1;
    const rawDur = Number(state.duration) || 0;
    const elapsed = state.is_playing ? ((Date.now() - lastSyncTs) / 1000) * speed : 0;
    const rawCur = Math.min(rawDur || Infinity, Math.max(0, (Number(state.current_time) || 0) + elapsed));
    const pct = rawDur > 0 ? Math.min(100, (rawCur / rawDur) * 100) : 0;
    fillEl.style.width = pct.toFixed(2) + '%';
    curEl.textContent = fmt(rawCur / speed);
    durEl.textContent = fmt(rawDur / speed);
  }

  async function fetchState() {
    try {
      const res = await fetch('/api/overlay/state', { cache: 'no-store' });
      if (res.ok) applyState(await res.json());
    } catch {}
  }

  let ws = null;
  function connectWs() {
    try {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(proto + '//' + location.host + '/ws/progress');
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'overlay_state' && msg.state) {
            applyState(msg.state);
          }
        } catch {}
      };
      ws.onclose = () => { setTimeout(connectWs, 3000); };
      ws.onerror = () => { try { ws.close(); } catch {} };
    } catch {
      setTimeout(connectWs, 3000);
    }
  }

  fetchState();
  connectWs();
  setInterval(tick, 250);
  setInterval(fetchState, 2000);
})();
</script>
</body>
</html>
"""


@app.get("/overlay", response_class=HTMLResponse)
async def obs_overlay() -> HTMLResponse:
    return HTMLResponse(
        content=_OVERLAY_HTML,
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/sync-playlist/{playlist_id}", response_model=SyncPlaylistResponse)
async def sync_playlist(playlist_id: int) -> SyncPlaylistResponse:
    try:
        result = await asyncio.to_thread(
            playlist_sync_manager.sync_playlist,
            playlist_id,
            is_scheduled=False,
        )
        return SyncPlaylistResponse(**result)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        msg = str(exc)
        status = 409 if "уже синхронизируется" in msg.lower() else 500
        raise HTTPException(status_code=status, detail=format_user_error(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.get("/api/queue", response_model=list[QueueItemModel])
async def get_queue() -> list[QueueItemModel]:
    return queue_manager.get_items()


@app.post("/api/queue/clear")
async def clear_queue() -> dict[str, int]:
    removed = queue_manager.clear_completed()
    return {"removed": removed}


@app.websocket("/ws/progress")
async def ws_progress(websocket: WebSocket) -> None:
    await broadcaster.connect_ws(websocket)
    try:
        snapshot = {
            "type": "queue_snapshot",
            "items": [item.model_dump() for item in queue_manager.get_items()],
        }
        await websocket.send_text(json.dumps(snapshot, ensure_ascii=False))
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        broadcaster.disconnect_ws(websocket)


@app.get("/api/events")
async def sse_events() -> StreamingResponse:
    queue = broadcaster.subscribe_sse()

    async def event_stream() -> AsyncGenerator[str, None]:
        snapshot = {
            "type": "queue_snapshot",
            "items": [item.model_dump() for item in queue_manager.get_items()],
        }
        yield f"data: {json.dumps(snapshot, ensure_ascii=False)}\n\n"
        try:
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {msg}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            broadcaster.unsubscribe_sse(queue)

    return StreamingResponse(event_stream(), media_type="text/event-stream")




class ZOrderRequest(BaseModel):
    widget_hwnd: int
    expanded: bool = False


@app.get("/api/system/taskbar")
async def taskbar_state(exclude_pid: int | None = None) -> dict:
    excluded = {exclude_pid} if exclude_pid and exclude_pid > 0 else set()
    return await asyncio.to_thread(get_taskbar_state, excluded)


@app.post("/api/system/taskbar/zorder")
async def taskbar_zorder(payload: ZOrderRequest) -> dict[str, bool]:
    await asyncio.to_thread(sync_widget_zorder, payload.widget_hwnd, payload.expanded)
    return {"ok": True}


@app.get("/api/system/taskbar/trace")
async def taskbar_trace() -> dict[str, list[dict]]:
    return {"events": get_taskbar_trace()}


@app.get("/api/system/taskbar/stream")
async def taskbar_stream(
    exclude_pid: int | None = None,
    widget_hwnd: int | None = None,
) -> StreamingResponse:
    excluded = {exclude_pid} if exclude_pid and exclude_pid > 0 else set()

    async def event_stream() -> AsyncGenerator[str, None]:
        last_sig: tuple | None = None
        last_visible: bool | None = None
        stable_start_left: int | None = None
        prev_top_px: int | None = None
        anim_hold_ticks = 0
        last_emit_at = time.monotonic()

        register_widget_stream(widget_hwnd)
        try:
            while True:
                is_animating = anim_hold_ticks > 0 or is_interpolating(widget_hwnd)
                state = await asyncio.to_thread(
                    get_taskbar_state, excluded, last_visible, is_animating
                )
                last_visible = bool(state.get("visible", True))

                top_px = int(state.get("top_px", 0))
                height_px = int(state.get("height_px", 48))
                visible_px = int(state.get("visible_px", 0))
                moved = prev_top_px is not None and top_px != prev_top_px
                mid_slide = 0 < visible_px < height_px
                prev_top_px = top_px

                if moved or mid_slide:
                    anim_hold_ticks = 12
                elif anim_hold_ticks > 0:
                    anim_hold_ticks -= 1
                active_anim = (
                    moved
                    or mid_slide
                    or anim_hold_ticks > 0
                    or is_interpolating(widget_hwnd)
                )

                # Sync via separated SWP_NOZORDER move (skipped during smooth interpolation)
                if (
                    widget_hwnd
                    and state.get("found")
                    and (state.get("visible") or active_anim)
                    and not is_interpolating(widget_hwnd)
                ):
                    await asyncio.to_thread(
                        sync_widget_transform, widget_hwnd, state, False, not active_anim
                    )

                raw_start = state.get("start_left_dip")
                if raw_start is None:
                    stable_start_left = None
                elif stable_start_left is None or abs(raw_start - stable_start_left) >= 2:
                    stable_start_left = int(raw_start)

                tray_notify_left_dip = state.get("tray_notify_left_dip")
                taskbar_style = state.get("taskbar_style", "win11")
                pill_height_dip = state.get("pill_height_dip", 40)

                sig = (
                    state.get("found"),
                    state.get("visible"),
                    stable_start_left,
                    tray_notify_left_dip,
                    taskbar_style,
                    pill_height_dip,
                    state.get("mon_bottom_dip"),
                    state.get("height_dip"),
                    state.get("fullscreen"),
                )
                now = time.monotonic()
                if sig != last_sig:
                    last_sig = sig
                    last_emit_at = now
                    emit_state = {
                        "supported": state.get("supported", True),
                        "found": state.get("found", False),
                        "visible": state.get("visible", True),
                        "auto_hide": state.get("auto_hide", False),
                        "fullscreen": state.get("fullscreen", False),
                        "top_dip": state.get("top_dip", 0),
                        "bottom_dip": state.get("bottom_dip", 0),
                        "mon_bottom_dip": state.get("mon_bottom_dip", 0),
                        "height_dip": state.get("height_dip", 48),
                        "visible_height_dip": state.get("visible_height_dip", 48),
                        "start_left_dip": stable_start_left,
                        "tray_notify_left_dip": tray_notify_left_dip,
                        "taskbar_style": taskbar_style,
                        "pill_height_dip": pill_height_dip,
                        "scale": state.get("scale", 1.0),
                    }
                    yield f"data: {json.dumps(emit_state, ensure_ascii=False)}\n\n"
                elif now - last_emit_at >= 15.0:
                    last_emit_at = now
                    yield ": keepalive\n\n"

                await asyncio.to_thread(
                    wait_for_taskbar_change, 0.008 if active_anim else 0.04
                )
        finally:
            unregister_widget_stream(widget_hwnd)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


# ---------------------------------------------------------------------------
# Listen Together (Rooms) + Cloudflare Quick Tunnel + Track Sharing
# ---------------------------------------------------------------------------

def _serve_file_with_range(
    file_path: Path,
    request: Request,
    media_type: str | None = None,
    download_filename: str | None = None,
) -> StreamingResponse:
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    file_size = file_path.stat().st_size
    resolved_mime = media_type or mimetypes.guess_type(str(file_path))[0] or "audio/mpeg"
    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
        "Cache-Control": "no-store",
    }
    if download_filename:
        safe_ascii = download_filename.encode("ascii", "ignore").decode("ascii").strip() or "track.mp3"
        headers["Content-Disposition"] = (
            f"attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{quote(download_filename)}"
        )

    range_header = request.headers.get("range")
    start = 0
    end = max(0, file_size - 1)
    status_code = 200

    if range_header and file_size > 0:
        m = re.match(r"^bytes=(\d*)-(\d*)$", range_header.strip(), re.IGNORECASE)
        if not m:
            raise HTTPException(status_code=416, detail="Invalid Range header")
        s_str, e_str = m.group(1), m.group(2)
        if not s_str and not e_str:
            raise HTTPException(status_code=416, detail="Invalid Range header")
        if not s_str:
            suffix = int(e_str)
            start = max(0, file_size - suffix)
            end = file_size - 1
        else:
            start = int(s_str)
            end = int(e_str) if e_str else file_size - 1
        if start < 0 or start >= file_size or end < start:
            raise HTTPException(status_code=416, detail="Range Not Satisfiable")
        end = min(end, file_size - 1)
        status_code = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    chunk_total = (end - start + 1) if file_size > 0 else 0
    headers["Content-Length"] = str(chunk_total)

    def _iter_file():
        if chunk_total <= 0:
            return
        with file_path.open("rb") as fh:
            fh.seek(start)
            remaining = chunk_total
            while remaining > 0:
                buf = fh.read(min(64 * 1024, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    return StreamingResponse(_iter_file(), status_code=status_code, media_type=resolved_mime, headers=headers)


# --- Tunnel endpoints (local only) ---
@app.get("/api/tunnel/ping")
async def tunnel_ping() -> dict:
    return {"ok": True}


@app.get("/api/tunnel/status")
async def get_tunnel_status() -> dict:
    return await asyncio.to_thread(tunnel_service.get_status)


@app.post("/api/tunnel/start")
async def start_tunnel() -> dict:
    return await asyncio.to_thread(tunnel_service.ensure_tunnel, DEFAULT_PORT)


@app.post("/api/tunnel/stop")
async def stop_tunnel() -> dict:
    return await asyncio.to_thread(tunnel_service.stop_tunnel)


# --- Room Host endpoints (local only) ---
class CreateRoomRequest(BaseModel):
    name: str = "Комната Soundlex"
    host_name: str = "Host"
    allow_guest_queue: bool = True
    allow_guest_control: bool = False


class UpdateRoomSettingsRequest(BaseModel):
    name: str | None = None
    allow_guest_queue: bool | None = None
    allow_guest_control: bool | None = None


class AddLocalTrackRequest(BaseModel):
    track_id: int
    added_by: str = "Host"


class AddLocalTracksBatchRequest(BaseModel):
    track_ids: list[int]
    added_by: str = "Host"


class UpdatePlaybackRequest(BaseModel):
    current_item_id: int | None = None
    is_playing: bool | None = None
    position: float | None = None
    speed: float | None = None
    reverb: float | None = None
    preset: str | None = None


class RoomChatRequest(BaseModel):
    sender: str = "Гость"
    text: str


class RoomControlRequest(BaseModel):
    sender: str = "Гость"
    action: str
    payload: dict = {}
    is_host: bool = False


class PushTrackToCloudRoomRequest(BaseModel):
    cloud_url: str
    code: str
    track_id: int
    added_by: str = "Host"


class PushShareToCloudRequest(BaseModel):
    cloud_url: str
    track_id: int
    ttl_hours: int = 24


@app.post("/api/rooms/push-to-cloud")
async def push_track_to_cloud_room(payload: PushTrackToCloudRoomRequest) -> dict:
    track = get_track(payload.track_id)
    if not track or not track.get("file_path"):
        raise HTTPException(status_code=404, detail="Локальный аудиофайл не найден")
    fp = Path(str(track["file_path"]))
    if not fp.is_file():
        raise HTTPException(status_code=404, detail="Аудиофайл отсутствует на диске")
    cloud_base = payload.cloud_url.rstrip("/")

    def _upload() -> dict:
        mime = mimetypes.guess_type(str(fp))[0] or "audio/mpeg"
        with fp.open("rb") as fh:
            files = {"file": (fp.name, fh, mime)}
            data = {
                "added_by": payload.added_by,
                "title": str(track.get("title") or fp.stem),
                "artist": str(track.get("artist") or "Unknown Artist"),
                "album": str(track.get("album") or "Unknown Album"),
                "duration": str(track.get("duration") or 0),
                "track_id": str(track["id"]),
                "is_host": "1",
            }
            with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0)) as client:
                resp = client.post(
                    f"{cloud_base}/api/rooms/{payload.code}/queue/upload",
                    files=files,
                    data=data,
                )
        if resp.status_code >= 400:
            raise RuntimeError(f"Ошибка загрузки в облачную комнату ({resp.status_code})")
        return resp.json()

    try:
        return await asyncio.to_thread(_upload)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/share/push-to-cloud")
async def push_share_to_cloud(payload: PushShareToCloudRequest) -> dict:
    track = get_track(payload.track_id)
    if not track or not track.get("file_path"):
        raise HTTPException(status_code=404, detail="Локальный аудиофайл не найден")
    fp = Path(str(track["file_path"]))
    if not fp.is_file():
        raise HTTPException(status_code=404, detail="Аудиофайл отсутствует на диске")
    cloud_base = payload.cloud_url.rstrip("/")

    def _upload() -> dict:
        mime = mimetypes.guess_type(str(fp))[0] or "audio/mpeg"
        with fp.open("rb") as fh:
            files = {"file": (fp.name, fh, mime)}
            data = {
                "title": str(track.get("title") or fp.stem),
                "artist": str(track.get("artist") or "Unknown Artist"),
                "album": str(track.get("album") or "Unknown Album"),
                "duration": str(track.get("duration") or 0),
                "ttl_hours": str(payload.ttl_hours),
            }
            with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0)) as client:
                resp = client.post(f"{cloud_base}/api/share/upload", files=files, data=data)
        if resp.status_code >= 400:
            raise RuntimeError(f"Ошибка создания облачной ссылки ({resp.status_code})")
        return resp.json()

    try:
        return await asyncio.to_thread(_upload)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/rooms/create")
async def create_room(payload: CreateRoomRequest) -> dict:
    return room_manager.create_room(
        name=payload.name,
        host_name=payload.host_name,
        allow_guest_queue=payload.allow_guest_queue,
        allow_guest_control=payload.allow_guest_control,
    )


@app.post("/api/rooms/close")
async def close_room(code: str | None = None) -> dict:
    closed = room_manager.close_room(code)
    return {"ok": closed}


@app.get("/api/rooms/host")
async def get_host_room() -> dict:
    snap = room_manager.get_active_host_room()
    return {"room": snap}


@app.patch("/api/rooms/{code}/settings")
async def update_room_settings(code: str, payload: UpdateRoomSettingsRequest) -> dict:
    snap = room_manager.update_room_settings(
        code,
        name=payload.name,
        allow_guest_queue=payload.allow_guest_queue,
        allow_guest_control=payload.allow_guest_control,
    )
    if not snap:
        raise HTTPException(status_code=404, detail="Комната не найдена")
    return snap


@app.post("/api/rooms/{code}/queue/local")
async def add_local_track_to_room(code: str, payload: AddLocalTrackRequest) -> dict:
    try:
        item, snap = room_manager.add_local_track_to_room(code, payload.track_id, payload.added_by)
        return {"item": item, "state": snap}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/rooms/{code}/queue/local-batch")
async def add_local_tracks_batch_to_room(
    code: str, payload: AddLocalTracksBatchRequest
) -> dict:
    try:
        items, snap = room_manager.add_local_tracks_batch_to_room(
            code, payload.track_ids, payload.added_by
        )
        return {"items": items, "added_count": len(items), "state": snap}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/rooms/{code}/queue/{item_id}")
async def remove_room_queue_item(code: str, item_id: int) -> dict:
    snap = room_manager.remove_queue_item(code, item_id)
    if not snap:
        raise HTTPException(status_code=404, detail="Комната не найдена")
    return snap


@app.post("/api/rooms/{code}/playback")
async def update_room_playback(code: str, payload: UpdatePlaybackRequest) -> dict:
    pb = room_manager.update_playback(code, payload.model_dump(exclude_unset=True))
    if pb is None:
        raise HTTPException(status_code=404, detail="Комната не найдена")
    return {"playback": pb}


# --- Room Public / Guest endpoints ---
@app.get("/room/{code}", response_class=HTMLResponse)
async def room_guest_page(code: str) -> HTMLResponse:
    snap = room_manager.get_room_snapshot(code)
    if not snap:
        return HTMLResponse(
            content="<html><body style='background:#08090f;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh'><div><h2>Комната не найдена или закрыта</h2></div></body></html>",
            status_code=404,
        )
    return HTMLResponse(content=render_room_guest_html(code), headers={"Cache-Control": "no-store"})


@app.get("/api/rooms/{code}/state")
async def get_room_state(code: str) -> dict:
    snap = room_manager.get_room_snapshot(code)
    if not snap:
        raise HTTPException(status_code=404, detail="Комната не найдена")
    return snap


@app.get("/api/rooms/{code}/audio/{item_id}")
async def stream_room_audio(
    code: str, item_id: int, request: Request, download: int = 0
) -> StreamingResponse:
    fp = room_manager.get_item_file_path(code, item_id)
    if not fp:
        raise HTTPException(status_code=404, detail="Аудиофайл не найден")
    snap = room_manager.get_room_snapshot(code)
    item = next((i for i in (snap or {}).get("queue", []) if i["item_id"] == item_id), None)
    dl_name = None
    if download and item:
        dl_name = f"{item.get('artist', 'Unknown')} - {item.get('title', 'track')}{fp.suffix or '.mp3'}"
    return _serve_file_with_range(fp, request, download_filename=dl_name)


@app.get("/api/rooms/{code}/cover/{item_id}")
async def get_room_cover(code: str, item_id: int) -> FileResponse:
    cp = room_manager.get_item_cover_path(code, item_id)
    if not cp:
        raise HTTPException(status_code=404, detail="Обложка не найдена")
    media_type = "image/png" if cp.suffix.lower() == ".png" else "image/jpeg"
    return FileResponse(str(cp), media_type=media_type, headers={"Access-Control-Allow-Origin": "*"})


@app.post("/api/rooms/{code}/queue/upload")
async def upload_track_to_room(
    code: str,
    file: UploadFile = File(...),
    added_by: str = Form("Гость"),
) -> dict:
    try:
        raw = await file.read()
        item, snap = await asyncio.to_thread(
            room_manager.add_uploaded_track_to_room,
            code,
            file.filename or "track.mp3",
            raw,
            added_by,
        )
        return {"item": item, "state": snap}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/rooms/{code}/chat")
async def post_room_chat(code: str, payload: RoomChatRequest) -> dict:
    msg = room_manager.add_chat(code, payload.sender, payload.text)
    if not msg:
        raise HTTPException(status_code=400, detail="Пустое сообщение или комната не найдена")
    return {"message": msg}


@app.post("/api/rooms/{code}/control")
async def post_room_control(code: str, payload: RoomControlRequest) -> dict:
    try:
        snap = room_manager.apply_guest_control(
            code, payload.sender, payload.action, payload.payload, is_host=payload.is_host
        )
        return {"state": snap}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.websocket("/ws/room/{code}")
async def ws_room(
    websocket: WebSocket,
    code: str,
    name: str = "Гость",
    role: str = "guest",
) -> None:
    safe_role = "host" if role == "host" and not _is_remote_request({k.lower(): v for k, v in websocket.headers.items()}) else "guest"
    res = await room_manager.connect_ws(code, websocket, name=name, role=safe_role)
    if not res:
        await websocket.close(code=4404)
        return
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue
            mtype = msg.get("type")
            if mtype == "ping":
                await websocket.send_text(
                    json.dumps(
                        {
                            "type": "pong",
                            "client_ts": msg.get("client_ts", 0),
                            "server_ts": int(time.time() * 1000),
                        }
                    )
                )
            elif mtype == "chat":
                room_manager.add_chat(code, name, str(msg.get("text") or ""))
            elif mtype == "reaction":
                room_manager.emit_reaction(code, name, str(msg.get("emoji") or ""))
            elif mtype == "control":
                try:
                    room_manager.apply_guest_control(
                        code,
                        name,
                        str(msg.get("action") or ""),
                        msg.get("payload") if isinstance(msg.get("payload"), dict) else {},
                        is_host=(safe_role == "host"),
                    )
                except (PermissionError, LookupError):
                    pass
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await room_manager.disconnect_ws(code, websocket)


# --- Track Sharing endpoints ---
class CreateShareRequest(BaseModel):
    track_id: int
    ttl_hours: int = 24


@app.post("/api/share/create")
async def create_track_share(payload: CreateShareRequest) -> dict:
    try:
        return share_manager.create_share(payload.track_id, ttl_hours=payload.ttl_hours)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/share/list")
async def list_track_shares() -> dict:
    return {"items": share_manager.list_shares()}


@app.delete("/api/share/{token}")
async def delete_track_share(token: str) -> dict:
    return {"ok": share_manager.delete_share(token)}


@app.get("/share/{token}", response_class=HTMLResponse)
async def share_track_page(token: str) -> HTMLResponse:
    meta = share_manager.get_public_share(token)
    if not meta:
        return HTMLResponse(
            content="<html><body style='background:#08090f;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh'><div><h2>Ссылка истекла или трек не найден</h2></div></body></html>",
            status_code=404,
        )
    return HTMLResponse(
        content=render_share_track_html(meta, token),
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/share/{token}")
async def get_share_metadata(token: str) -> dict:
    meta = share_manager.get_public_share(token)
    if not meta:
        raise HTTPException(status_code=404, detail="Ссылка не найдена или истекла")
    return meta


@app.get("/api/share/{token}/audio")
async def stream_shared_audio(
    token: str, request: Request, download: int = 0
) -> StreamingResponse:
    res = share_manager.get_audio_path(token)
    if not res:
        raise HTTPException(status_code=404, detail="Аудиофайл не найден")
    fp, dl_name = res
    return _serve_file_with_range(fp, request, download_filename=dl_name if download else None)


@app.get("/api/share/{token}/cover")
async def get_shared_cover(token: str) -> FileResponse:
    cp = share_manager.get_cover_path(token)
    if not cp:
        raise HTTPException(status_code=404, detail="Обложка не найдена")
    media_type = "image/png" if cp.suffix.lower() == ".png" else "image/jpeg"
    return FileResponse(str(cp), media_type=media_type, headers={"Access-Control-Allow-Origin": "*"})


# --- Save friend's room track or share URL to local library (local only) ---
class SaveRemoteTrackRequest(BaseModel):
    audio_url: str | None = None
    cover_url: str | None = None
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    source_url: str | None = None
    share_url: str | None = None


@app.post("/api/rooms/save-track")
async def save_remote_track(payload: SaveRemoteTrackRequest) -> dict:
    try:
        audio_url = payload.audio_url
        cover_url = payload.cover_url
        title = payload.title
        artist = payload.artist
        album = payload.album
        source_url = payload.source_url

        if payload.share_url and payload.share_url.strip():
            raw = payload.share_url.strip()
            parsed = urlparse(raw)
            m = re.search(r"/share/([A-Za-z0-9_-]+)", parsed.path)
            if not m:
                raise ValueError("Некорректная ссылка Soundlex Share")
            token = m.group(1)
            origin = f"{parsed.scheme}://{parsed.netloc}"
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                meta_resp = await client.get(f"{origin}/api/share/{token}")
                meta_resp.raise_for_status()
                meta = meta_resp.json()
            audio_url = f"{origin}{meta['audio_url']}" if str(meta.get("audio_url", "")).startswith("/") else meta.get("audio_url")
            raw_cov = meta.get("cover_url")
            cover_url = f"{origin}{raw_cov}" if isinstance(raw_cov, str) and raw_cov.startswith("/") else raw_cov
            title = title or meta.get("title")
            artist = artist or meta.get("artist")
            album = album or meta.get("album")
            source_url = source_url or meta.get("source_url") or raw

        if not audio_url:
            raise ValueError("Не указан audio_url или share_url")

        saved = await asyncio.to_thread(
            save_remote_track_to_library,
            audio_url=audio_url,
            title=title,
            artist=artist,
            album=album,
            cover_url=cover_url,
            source_url=source_url,
        )
        return {"track": saved}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


# --- Discover, Charts, My Wave & Streaming Proxy (local only) ---
from services.discover_service import (
    get_charts as discover_get_charts,
    get_discover_playlist_tracks as discover_get_playlist_tracks,
    get_recommendations as discover_get_recommendations,
    get_recommended_playlists as discover_get_mixes,
    get_stream_entry as discover_get_stream_entry,
    get_taste_profile as discover_get_taste_profile,
    invalidate_stream as discover_invalidate_stream,
    refresh_single_mix as discover_refresh_mix,
    resolve_stream as discover_resolve_stream,
    search_discover as discover_search_tracks,
    search_discover_playlists as discover_search_playlists,
)


class DiscoverRecommendRequest(BaseModel):
    mood: str | None = None
    limit: int = 24
    force_refresh: bool = False
    seeds: list[list[str]] = []
    disliked_keys: list[str] = []
    disliked_artists: list[str] = []


class DiscoverMixesRequest(BaseModel):
    force: bool = False
    top_artists: list[list[str]] = []
    seeds: list[list[str]] = []
    dominant_mode: str | None = None
    time_bucket: str | None = None
    disliked_keys: list[str] = []
    disliked_artists: list[str] = []


class DiscoverRefreshMixRequest(BaseModel):
    mix_id: str
    title: str = ""
    tag: str = "Микс"
    kind: str = "mood"
    exclude_keys: list[str] = []
    disliked_keys: list[str] = []
    disliked_artists: list[str] = []


class SaveDiscoverPlaylistRequest(BaseModel):
    name: str
    cover_url: str | None = None
    source_url: str | None = None
    tracks: list[dict]


class DownloadDiscoverTrackRequest(BaseModel):
    title: str
    artist: str = "Unknown Artist"
    album: str = "Single"
    duration: float = 0.0
    cover_url: str | None = None
    download_url: str | None = None
    ym_id: str | None = None


class DiscoverStreamRequest(BaseModel):
    title: str
    artist: str = ""
    source_url: str | None = None
    ym_id: str | None = None
    force_refresh: bool = False


@app.get("/api/discover/search")
async def api_discover_search(
    q: str = "", source: str = "yandex", limit: int = 20
) -> dict:
    if not q.strip():
        return {"tracks": []}
    settings = load_settings()
    try:
        items = await asyncio.to_thread(
            discover_search_tracks,
            q,
            source=source,
            limit=limit,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
        )
        return {"tracks": items}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.get("/api/discover/charts")
async def api_discover_charts(region: str = "ru", limit: int = 30) -> dict:
    settings = load_settings()
    try:
        items = await asyncio.to_thread(
            discover_get_charts,
            region=region,
            limit=limit,
            proxy=settings.get("proxy") or None,
        )
        return {"tracks": items}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.get("/api/discover/taste-profile")
async def api_discover_taste_profile() -> dict:
    return await asyncio.to_thread(discover_get_taste_profile)


@app.post("/api/discover/recommendations")
async def api_discover_recommendations(payload: DiscoverRecommendRequest) -> dict:
    settings = load_settings()
    try:
        data = await asyncio.to_thread(
            discover_get_recommendations,
            mood=payload.mood,
            limit=payload.limit,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
            force_refresh=payload.force_refresh,
            seeds=payload.seeds,
            disliked_keys=payload.disliked_keys,
            disliked_artists=payload.disliked_artists,
        )
        return data
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.get("/api/discover/mixes")
async def api_discover_mixes(force: int = 0) -> dict:
    settings = load_settings()
    try:
        playlists = await asyncio.to_thread(
            discover_get_mixes,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
            force_refresh=bool(force),
        )
        return {"playlists": playlists}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/discover/mixes")
async def api_discover_mixes_post(payload: DiscoverMixesRequest) -> dict:
    settings = load_settings()
    try:
        playlists = await asyncio.to_thread(
            discover_get_mixes,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
            force_refresh=payload.force,
            top_artists=payload.top_artists,
            seeds=payload.seeds,
            dominant_mode=payload.dominant_mode,
            time_bucket=payload.time_bucket,
            disliked_keys=payload.disliked_keys,
            disliked_artists=payload.disliked_artists,
        )
        return {"playlists": playlists}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/discover/refresh-mix")
async def api_discover_refresh_mix(payload: DiscoverRefreshMixRequest) -> dict:
    settings = load_settings()
    try:
        playlist = await asyncio.to_thread(
            discover_refresh_mix,
            mix_id=payload.mix_id,
            title=payload.title,
            tag=payload.tag,
            kind=payload.kind,
            exclude_keys=payload.exclude_keys,
            disliked_keys=payload.disliked_keys,
            disliked_artists=payload.disliked_artists,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
        )
        return {"playlist": playlist}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.get("/api/discover/search-playlists")
async def api_discover_search_playlists(q: str = "", limit: int = 12) -> dict:
    if not q.strip():
        return {"playlists": []}
    settings = load_settings()
    try:
        playlists = await asyncio.to_thread(
            discover_search_playlists,
            q,
            limit=limit,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
        )
        return {"playlists": playlists}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.get("/api/discover/playlist-tracks")
async def api_discover_playlist_tracks(owner: str = "", kind: str = "") -> dict:
    if not owner.strip() or not kind.strip():
        raise HTTPException(status_code=400, detail="Не указаны owner/kind плейлиста")
    settings = load_settings()
    try:
        return await asyncio.to_thread(
            discover_get_playlist_tracks,
            owner,
            kind,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/discover/save-playlist")
async def api_discover_save_playlist(payload: SaveDiscoverPlaylistRequest) -> dict:
    try:
        return await asyncio.to_thread(
            queue_manager.submit_discover_playlist,
            name=payload.name,
            tracks=payload.tracks,
            cover_url=payload.cover_url,
            source_url=payload.source_url,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/discover/download-track")
async def api_discover_download_track(payload: DownloadDiscoverTrackRequest) -> dict:
    try:
        return await asyncio.to_thread(
            queue_manager.submit_discover_track,
            payload.model_dump(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/discover/resolve-stream")
async def api_discover_resolve_stream(payload: DiscoverStreamRequest) -> dict:
    settings = load_settings()
    try:
        data = await asyncio.to_thread(
            discover_resolve_stream,
            title=payload.title,
            artist=payload.artist,
            source_url=payload.source_url,
            ym_id=payload.ym_id,
            proxy=settings.get("proxy") or None,
            yandex_token=settings.get("yandex_token") or None,
            force_refresh=payload.force_refresh,
        )
        return data
    except Exception as exc:
        raise HTTPException(status_code=502, detail=format_user_error(exc)) from exc


@app.post("/api/discover/prefetch")
async def api_discover_prefetch(payload: DiscoverStreamRequest) -> dict:
    settings = load_settings()

    async def _bg() -> None:
        try:
            await asyncio.to_thread(
                discover_resolve_stream,
                title=payload.title,
                artist=payload.artist,
                source_url=payload.source_url,
                ym_id=payload.ym_id,
                proxy=settings.get("proxy") or None,
                yandex_token=settings.get("yandex_token") or None,
            )
        except Exception:
            pass

    asyncio.create_task(_bg())
    return {"queued": True}


@app.get("/api/discover/stream/{stream_id}")
async def api_discover_stream_proxy(stream_id: str, request: Request) -> StreamingResponse:
    entry = discover_get_stream_entry(stream_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Поток устарел или не найден")

    upstream_headers: dict[str, str] = {}
    for k, v in (entry.get("headers") or {}).items():
        if k.lower() in ("host", "content-length", "connection"):
            continue
        upstream_headers[k] = v
    range_hdr = request.headers.get("range")
    if range_hdr:
        upstream_headers["Range"] = range_hdr

    client = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(30.0, connect=10.0),
        proxy=entry.get("proxy") or None,
    )
    req = client.build_request("GET", entry["url"], headers=upstream_headers)
    try:
        upstream_resp = await client.send(req, stream=True)
    except Exception as exc:
        await client.aclose()
        discover_invalidate_stream(stream_id)
        raise HTTPException(status_code=502, detail=f"Ошибка прокси потока: {exc}") from exc

    if upstream_resp.status_code >= 400:
        await upstream_resp.aclose()
        await client.aclose()
        discover_invalidate_stream(stream_id)
        raise HTTPException(status_code=502, detail="Поток недоступен")

    resp_headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
    }
    for h_name in ("content-type", "content-length", "content-range"):
        val = upstream_resp.headers.get(h_name)
        if val:
            resp_headers[h_name.title()] = val
    if "Content-Type" not in resp_headers:
        resp_headers["Content-Type"] = entry.get("content_type") or "audio/mpeg"

    async def _iter_bytes():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        _iter_bytes(),
        status_code=upstream_resp.status_code,
        headers=resp_headers,
    )


# --- Local Disk Stream Cache (LRU <= 500 MB) ---
_STREAM_DISK_CACHE_DIR = USER_DATA_DIR / "stream_cache"
_STREAM_DISK_CACHE_MAX_BYTES = 500 * 1024 * 1024
_STREAM_DISK_LOCK = threading.Lock()
_STREAM_BG_INFLIGHT: set[str] = set()


def _safe_cache_key(raw_key: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "", str(raw_key or ""))[:48]
    return cleaned or "track"


def _prune_stream_cache() -> None:
    try:
        _STREAM_DISK_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        files = [p for p in _STREAM_DISK_CACHE_DIR.glob("*.audio") if p.is_file()]
        total = sum(p.stat().st_size for p in files)
        if total <= _STREAM_DISK_CACHE_MAX_BYTES:
            return
        files.sort(key=lambda p: p.stat().st_mtime)
        for f in files:
            if total <= _STREAM_DISK_CACHE_MAX_BYTES:
                break
            try:
                sz = f.stat().st_size
                f.unlink()
                meta_f = f.with_suffix(".meta")
                if meta_f.exists():
                    meta_f.unlink()
                total -= sz
            except OSError:
                pass
    except Exception:
        pass


def _bg_cache_stream(key: str, url: str) -> None:
    safe_key = _safe_cache_key(key)
    target = _STREAM_DISK_CACHE_DIR / f"{safe_key}.audio"
    tmp_path = _STREAM_DISK_CACHE_DIR / f"{safe_key}.tmp"
    meta_path = _STREAM_DISK_CACHE_DIR / f"{safe_key}.meta"
    try:
        _STREAM_DISK_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        if target.exists() and target.stat().st_size > 16 * 1024:
            return
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(45.0, connect=10.0),
        ) as client:
            with client.stream("GET", url) as resp:
                if resp.status_code >= 400:
                    return
                ctype = (resp.headers.get("content-type") or "audio/mpeg").split(";")[0].strip()
                written = 0
                max_single = 40 * 1024 * 1024
                with tmp_path.open("wb") as fh:
                    for chunk in resp.iter_bytes(chunk_size=65536):
                        if not chunk:
                            continue
                        written += len(chunk)
                        if written > max_single:
                            fh.close()
                            tmp_path.unlink(missing_ok=True)
                            return
                        fh.write(chunk)
                if written < 16 * 1024:
                    tmp_path.unlink(missing_ok=True)
                    return
                tmp_path.replace(target)
                meta_path.write_text(ctype, encoding="utf-8")
                _prune_stream_cache()
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
    finally:
        with _STREAM_DISK_LOCK:
            _STREAM_BG_INFLIGHT.discard(safe_key)


@app.get("/api/discover/cached-stream")
async def api_discover_cached_stream(key: str, url: str, request: Request) -> StreamingResponse:
    safe_key = _safe_cache_key(key)
    target = _STREAM_DISK_CACHE_DIR / f"{safe_key}.audio"
    meta_path = _STREAM_DISK_CACHE_DIR / f"{safe_key}.meta"

    if target.exists() and target.stat().st_size > 16 * 1024:
        try:
            now = time.time()
            import os as _os
            _os.utime(target, (now, now))
        except OSError:
            pass
        media_type = "audio/mpeg"
        if meta_path.exists():
            try:
                saved_ct = meta_path.read_text(encoding="utf-8").strip()
                if saved_ct:
                    media_type = saved_ct
            except OSError:
                pass
        resp = _serve_file_with_range(target, request, media_type=media_type)
        resp.headers["X-Soundlex-Cache"] = "HIT"
        return resp

    clean_url = (url or "").strip()
    if not clean_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Некорректный URL потока")

    # Kick off background full-track disk caching
    with _STREAM_DISK_LOCK:
        if safe_key not in _STREAM_BG_INFLIGHT:
            _STREAM_BG_INFLIGHT.add(safe_key)
            threading.Thread(
                target=_bg_cache_stream,
                args=(safe_key, clean_url),
                daemon=True,
            ).start()

    upstream_headers: dict[str, str] = {}
    range_hdr = request.headers.get("range")
    if range_hdr:
        upstream_headers["Range"] = range_hdr

    client = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(30.0, connect=10.0),
    )
    req = client.build_request("GET", clean_url, headers=upstream_headers)
    try:
        upstream_resp = await client.send(req, stream=True)
    except Exception as exc:
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"Ошибка кеш-прокси потока: {exc}") from exc

    if upstream_resp.status_code >= 400:
        status_code = upstream_resp.status_code
        await upstream_resp.aclose()
        await client.aclose()
        raise HTTPException(status_code=status_code, detail="Поток недоступен")

    resp_headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
        "X-Soundlex-Cache": "MISS",
    }
    for h_name in ("content-type", "content-length", "content-range"):
        val = upstream_resp.headers.get(h_name)
        if val:
            resp_headers[h_name.title()] = val
    if "Content-Type" not in resp_headers:
        resp_headers["Content-Type"] = "audio/mpeg"

    async def _iter_proxy():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        _iter_proxy(),
        status_code=upstream_resp.status_code,
        headers=resp_headers,
    )
