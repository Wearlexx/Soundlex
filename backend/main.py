from __future__ import annotations

import asyncio
import json
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import httpx
from pydantic import BaseModel

from config import DB_PATH, DEFAULT_PORT, ensure_dirs, load_settings, save_settings
from database import init_db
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
    TelegramSendCodeRequest,
    TelegramStatusResponse,
    TelegramVerifyRequest,
)
from queue_manager import queue_manager
from services.deps_checker import check_dependencies, install_dependencies
from services.effects_service import render_track_effect
from services.ffmpeg_utils import find_ffmpeg
from services.loudness_service import loudness_analyzer
from services.lyrics_service import find_lyrics
from services.playlist_sync_service import playlist_sync_manager
from services.telegram_service import telegram_service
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
    broadcaster.attach_loop(asyncio.get_running_loop())
    loudness_analyzer.schedule_missing_scan()
    waveform_analyzer.schedule_missing_scan()
    playlist_sync_manager.start_scheduler()
    try:
        yield
    finally:
        playlist_sync_manager.stop_scheduler()
        loudness_analyzer.shutdown()
        waveform_analyzer.shutdown()
        telegram_service.shutdown()
        queue_manager.shutdown()


app = FastAPI(title="Soundlex Backend", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    settings = load_settings()
    ffmpeg = find_ffmpeg()
    deps_status = check_dependencies()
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
    return DependenciesStatus(**check_dependencies())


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


@app.get("/api/telegram/status", response_model=TelegramStatusResponse)
async def telegram_status() -> TelegramStatusResponse:
    data = await asyncio.to_thread(telegram_service.get_status)
    return TelegramStatusResponse(**data)


@app.post("/api/telegram/auth/send-code")
async def telegram_send_code(payload: TelegramSendCodeRequest) -> dict:
    try:
        return await asyncio.to_thread(
            telegram_service.send_code,
            payload.api_id,
            payload.api_hash,
            payload.phone,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/telegram/auth/verify")
async def telegram_verify(payload: TelegramVerifyRequest) -> dict:
    try:
        return await asyncio.to_thread(
            telegram_service.verify_code,
            payload.phone,
            payload.code,
            payload.phone_code_hash,
            payload.password,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=format_user_error(exc)) from exc


@app.post("/api/telegram/auth/logout", response_model=TelegramStatusResponse)
async def telegram_logout() -> TelegramStatusResponse:
    data = await asyncio.to_thread(telegram_service.logout)
    return TelegramStatusResponse(**data)


class FindMusicVideoRequest(BaseModel):
    track_id: int | None = None
    title: str
    artist: str = ""
    source_url: str | None = None
    exclude_ids: list[str] = []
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
            force_refresh=payload.force_refresh,
        )
        if result.get("found") and result.get("video_id"):
            result["stream_url"] = (
                f"http://127.0.0.1:{DEFAULT_PORT}/api/music-video/stream/{result['video_id']}"
            )
        return result
    except Exception as exc:
        return {"found": False, "message": format_user_error(exc)}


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

                sig = (
                    state.get("found"),
                    state.get("visible"),
                    stable_start_left,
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
