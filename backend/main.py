from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from config import DB_PATH, DEFAULT_PORT, ensure_dirs, load_settings, save_settings
from database import init_db
from models import (
    HealthResponse,
    ImportRequest,
    ImportResponse,
    QueueItemModel,
    SettingsModel,
    SettingsUpdate,
)
from queue_manager import queue_manager
from services.ffmpeg_utils import find_ffmpeg
from ws_manager import broadcaster


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    ensure_dirs()
    init_db()
    broadcaster.attach_loop(asyncio.get_running_loop())
    try:
        yield
    finally:
        queue_manager.shutdown()


app = FastAPI(title="SoundWave Backend", version="0.1.0", lifespan=lifespan)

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
    return HealthResponse(
        status="ok",
        port=DEFAULT_PORT,
        db_path=str(DB_PATH),
        music_dir=settings["music_dir"],
        ffmpeg_available=ffmpeg is not None,
        ffmpeg_path=ffmpeg,
    )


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
        return await asyncio.to_thread(queue_manager.submit_import, payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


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
