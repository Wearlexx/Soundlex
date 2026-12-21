from __future__ import annotations

import asyncio
import json
import threading
from typing import Any

from fastapi import WebSocket


class ProgressBroadcaster:
    """Thread-safe event hub delivering live download updates over WebSocket and SSE."""

    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._ws_clients: set[WebSocket] = set()
        self._sse_queues: set[asyncio.Queue[str]] = set()
        self._lock = threading.Lock()

    def attach_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        with self._lock:
            self._ws_clients.add(ws)

    def disconnect_ws(self, ws: WebSocket) -> None:
        with self._lock:
            self._ws_clients.discard(ws)

    def subscribe_sse(self) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=200)
        with self._lock:
            self._sse_queues.add(q)
        return q

    def unsubscribe_sse(self, q: asyncio.Queue[str]) -> None:
        with self._lock:
            self._sse_queues.discard(q)

    async def _broadcast_async(self, payload: dict[str, Any]) -> None:
        encoded = json.dumps(payload, ensure_ascii=False)
        with self._lock:
            clients = list(self._ws_clients)
            queues = list(self._sse_queues)

        stale: list[WebSocket] = []
        for ws in clients:
            try:
                await ws.send_text(encoded)
            except Exception:
                stale.append(ws)
        if stale:
            with self._lock:
                for ws in stale:
                    self._ws_clients.discard(ws)

        for q in queues:
            try:
                if q.full():
                    q.get_nowait()
                q.put_nowait(encoded)
            except Exception:
                pass

    def broadcast_threadsafe(self, payload: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(self._broadcast_async(payload), loop)
        except Exception:
            pass


broadcaster = ProgressBroadcaster()
