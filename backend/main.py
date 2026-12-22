from __future__ import annotations

import asyncio
import json
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
import httpx
from pydantic import BaseModel

from pathlib import Path
from config import DB_PATH, DEFAULT_PORT, ensure_dirs, load_settings, save_settings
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
from services.tags_service import search_itunes_covers, update_track_tags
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
        queue_manager.shutdown()


app = FastAPI(title="Soundlex Backend", version="0.3.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
