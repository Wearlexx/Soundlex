from __future__ import annotations

import asyncio
import hashlib
import json
import secrets
import shutil
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from fastapi import WebSocket
from mutagen import File as MutagenFile

from config import COVERS_DIR, USER_DATA_DIR, load_settings
from database import get_track, upsert_track
from services.ffmpeg_utils import embed_id3_tags, get_audio_duration
from services.image_utils import download_and_process_cover, save_cover_bytes
from services.loudness_service import measure_integrated_lufs
from services.text_utils import sanitize_filename
from services.waveform_service import extract_waveform_json
from ws_manager import broadcaster

ROOM_UPLOADS_DIR: Path = USER_DATA_DIR / "room_uploads"
SHARES_PATH: Path = USER_DATA_DIR / "shares.json"
ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_CHAT_MESSAGES = 80
MAX_UPLOAD_BYTES = 35 * 1024 * 1024


def _now_ms() -> int:
    return int(time.time() * 1000)


def _generate_code(length: int = 6) -> str:
    return "".join(secrets.choice(ROOM_CODE_ALPHABET) for _ in range(length))


def _generate_token(length: int = 8) -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(length))


@dataclass
class RoomQueueItem:
    item_id: int
    title: str
    artist: str
    album: str
    duration: float
    added_by: str
    added_at: int
    track_id: int | None = None
    public_cover_url: str | None = None
    source_url: str | None = None
    _file_path: str | None = None
    _cover_path: str | None = None

    def to_public_dict(self, code: str) -> dict[str, Any]:
        cover_url: str | None = None
        if self._cover_path and Path(self._cover_path).exists():
            cover_url = f"/api/rooms/{code}/cover/{self.item_id}"
        elif self.public_cover_url:
            cover_url = self.public_cover_url
        return {
            "item_id": self.item_id,
            "track_id": self.track_id,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "duration": round(float(self.duration or 0.0), 3),
            "audio_url": f"/api/rooms/{code}/audio/{self.item_id}",
            "cover_url": cover_url,
            "public_cover_url": self.public_cover_url,
            "source_url": self.source_url,
            "added_by": self.added_by,
            "added_at": self.added_at,
        }


@dataclass
class RoomChatMessage:
    id: int
    sender: str
    text: str
    ts: int
    kind: str = "chat"  # chat | system

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "sender": self.sender,
            "text": self.text,
            "ts": self.ts,
            "kind": self.kind,
        }


@dataclass
class RoomParticipant:
    id: str
    name: str
    role: str  # host | guest
    joined_at: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "role": self.role,
            "joined_at": self.joined_at,
        }


@dataclass
class RoomSession:
    code: str
    name: str
    host_name: str
    created_at: int
    allow_guest_queue: bool = True
    allow_guest_control: bool = False
    queue: list[RoomQueueItem] = field(default_factory=list)
    next_item_id: int = 1
    next_msg_id: int = 1
    current_item_id: int | None = None
    is_playing: bool = False
    position: float = 0.0
    updated_at_ms: int = field(default_factory=_now_ms)
    speed: float = 1.0
    reverb: float = 0.0
    preset: str = "normal"
    participants: dict[str, RoomParticipant] = field(default_factory=dict)
    messages: list[RoomChatMessage] = field(default_factory=list)
    sockets: dict[WebSocket, str] = field(default_factory=dict)

    def snapshot(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "name": self.name,
            "host_name": self.host_name,
            "created_at": self.created_at,
            "allow_guest_queue": self.allow_guest_queue,
            "allow_guest_control": self.allow_guest_control,
            "queue": [item.to_public_dict(self.code) for item in self.queue],
            "playback": {
                "current_item_id": self.current_item_id,
                "is_playing": self.is_playing,
                "position": round(float(self.position), 3),
                "updated_at_ms": self.updated_at_ms,
                "speed": round(float(self.speed), 2),
                "reverb": round(float(self.reverb), 1),
                "preset": self.preset,
            },
            "participants": [p.to_dict() for p in self.participants.values()],
            "messages": [m.to_dict() for m in self.messages[-MAX_CHAT_MESSAGES:]],
            "server_ts": _now_ms(),
        }

    def find_item(self, item_id: int | None) -> RoomQueueItem | None:
        if item_id is None:
            return None
        for item in self.queue:
            if item.item_id == int(item_id):
                return item
        return None


def _extract_audio_meta_and_cover(file_path: Path, cache_key: str) -> tuple[str, str, str, float, str | None]:
    title = file_path.stem.strip() or "Без названия"
    artist = "Unknown Artist"
    album = "Listen Together"
    duration = get_audio_duration(str(file_path))
    cover_path: str | None = None

    try:
        audio = MutagenFile(str(file_path), easy=False)
        if audio is not None and audio.tags is not None:
            tags = audio.tags
            # ID3 (MP3)
            if "TIT2" in tags and getattr(tags["TIT2"], "text", None):
                title = str(tags["TIT2"].text[0]).strip() or title
            elif "title" in tags and tags["title"]:
                title = str(tags["title"][0]).strip() or title
            elif "\xa9nam" in tags and tags["\xa9nam"]:
                title = str(tags["\xa9nam"][0]).strip() or title

            if "TPE1" in tags and getattr(tags["TPE1"], "text", None):
                artist = str(tags["TPE1"].text[0]).strip() or artist
            elif "artist" in tags and tags["artist"]:
                artist = str(tags["artist"][0]).strip() or artist
            elif "\xa9ART" in tags and tags["\xa9ART"]:
                artist = str(tags["\xa9ART"][0]).strip() or artist

            if "TALB" in tags and getattr(tags["TALB"], "text", None):
                album = str(tags["TALB"].text[0]).strip() or album
            elif "album" in tags and tags["album"]:
                album = str(tags["album"][0]).strip() or album
            elif "\xa9alb" in tags and tags["\xa9alb"]:
                album = str(tags["\xa9alb"][0]).strip() or album

            # Embedded cover
            raw_cover: bytes | None = None
            for k in list(tags.keys()):
                if str(k).startswith("APIC") and hasattr(tags[k], "data"):
                    raw_cover = bytes(tags[k].data)
                    break
            if raw_cover is None and "covr" in tags and tags["covr"]:
                raw_cover = bytes(tags["covr"][0])
            if raw_cover is None and hasattr(audio, "pictures") and audio.pictures:
                raw_cover = bytes(audio.pictures[0].data)

            if raw_cover:
                try:
                    cover_path = save_cover_bytes(
                        raw_cover,
                        cache_key=cache_key,
                        covers_dir=str(ROOM_UPLOADS_DIR),
                        crop_square=False,
                        max_size=800,
                    )
                except Exception:
                    cover_path = None
    except Exception:
        pass

    return title, artist, album, duration, cover_path


class RoomManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rooms: dict[str, RoomSession] = {}
        self._host_code: str | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    def attach_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def _broadcast_async_schedule(self, code: str, payload: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(self.broadcast(code, payload), loop)
        except Exception:
            pass

    async def broadcast(self, code: str, payload: dict[str, Any]) -> None:
        encoded = json.dumps(payload, ensure_ascii=False)
        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                return
            sockets = list(room.sockets.keys())

        stale: list[WebSocket] = []
        for ws in sockets:
            try:
                await ws.send_text(encoded)
            except Exception:
                stale.append(ws)
        if stale:
            for ws in stale:
                await self.disconnect_ws(code, ws)

    def create_room(
        self,
        *,
        name: str = "Комната Soundlex",
        host_name: str = "Host",
        allow_guest_queue: bool = True,
        allow_guest_control: bool = False,
    ) -> dict[str, Any]:
        # Close any previous host room first
        with self._lock:
            old_code = self._host_code
        if old_code:
            self.close_room(old_code)

        code = _generate_code(6)
        with self._lock:
            while code in self._rooms:
                code = _generate_code(6)
            now = _now_ms()
            clean_name = (name or "Комната Soundlex").strip()[:64] or "Комната Soundlex"
            clean_host = (host_name or "Host").strip()[:32] or "Host"
            room = RoomSession(
                code=code,
                name=clean_name,
                host_name=clean_host,
                created_at=now,
                allow_guest_queue=bool(allow_guest_queue),
                allow_guest_control=bool(allow_guest_control),
                updated_at_ms=now,
            )
            host_pid = f"host-{secrets.token_hex(4)}"
            room.participants[host_pid] = RoomParticipant(
                id=host_pid, name=clean_host, role="host", joined_at=now
            )
            room.messages.append(
                RoomChatMessage(
                    id=room.next_msg_id,
                    sender="Soundlex",
                    text=f"Комната «{clean_name}» создана. Поделитесь ссылкой с друзьями!",
                    ts=now,
                    kind="system",
                )
            )
            room.next_msg_id += 1
            self._rooms[code] = room
            self._host_code = code
            snap = room.snapshot()
        return snap

    def close_room(self, code: str | None = None) -> bool:
        with self._lock:
            target = (code or self._host_code or "").upper()
            room = self._rooms.pop(target, None)
            if self._host_code == target:
                self._host_code = None
            if not room:
                return False
            sockets = list(room.sockets.keys())

        # Notify connected clients asynchronously
        loop = self._loop
        if loop and not loop.is_closed() and sockets:
            encoded = json.dumps({"type": "room_closed"}, ensure_ascii=False)
            for ws in sockets:
                try:
                    asyncio.run_coroutine_threadsafe(ws.send_text(encoded), loop)
                    asyncio.run_coroutine_threadsafe(ws.close(code=1000), loop)
                except Exception:
                    pass

        # Cleanup room uploaded files
        room_dir = ROOM_UPLOADS_DIR / target
        if room_dir.exists():
            shutil.rmtree(room_dir, ignore_errors=True)
        return True

    def get_active_host_room(self) -> dict[str, Any] | None:
        with self._lock:
            if not self._host_code:
                return None
            room = self._rooms.get(self._host_code)
            return room.snapshot() if room else None

    def get_room_snapshot(self, code: str) -> dict[str, Any] | None:
        with self._lock:
            room = self._rooms.get(code.upper())
            return room.snapshot() if room else None

    def update_room_settings(
        self,
        code: str,
        *,
        name: str | None = None,
        allow_guest_queue: bool | None = None,
        allow_guest_control: bool | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                return None
            if name is not None and name.strip():
                room.name = name.strip()[:64]
            if allow_guest_queue is not None:
                room.allow_guest_queue = bool(allow_guest_queue)
            if allow_guest_control is not None:
                room.allow_guest_control = bool(allow_guest_control)
            snap = room.snapshot()
        self._broadcast_async_schedule(code.upper(), {"type": "room_state", "state": snap})
        return snap

    def add_local_track_to_room(
        self, code: str, track_id: int, added_by: str = "Host"
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        track = get_track(int(track_id))
        if not track:
            raise LookupError("Трек не найден в базе")
        file_path = track.get("file_path")
        if not file_path or not Path(str(file_path)).exists():
            raise FileNotFoundError("Аудиофайл трека не найден на диске")

        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                raise LookupError("Комната не найдена")

            # Avoid duplicating the exact same track if already in queue and requested by host on init
            item = RoomQueueItem(
                item_id=room.next_item_id,
                track_id=int(track["id"]),
                title=str(track.get("title") or "Untitled"),
                artist=str(track.get("artist") or "Unknown Artist"),
                album=str(track.get("album") or "Unknown Album"),
                duration=float(track.get("duration") or 0.0),
                added_by=(added_by or room.host_name).strip()[:32],
                added_at=_now_ms(),
                public_cover_url=track.get("public_cover_url"),
                source_url=track.get("source_url"),
                _file_path=str(file_path),
                _cover_path=track.get("cover_path"),
            )
            room.next_item_id += 1
            room.queue.append(item)
            if room.current_item_id is None:
                room.current_item_id = item.item_id
                room.position = 0.0
                room.updated_at_ms = _now_ms()
            pub_item = item.to_public_dict(room.code)
            snap = room.snapshot()

        self._broadcast_async_schedule(code.upper(), {"type": "room_state", "state": snap})
        return pub_item, snap

    def add_local_tracks_batch_to_room(
        self, code: str, track_ids: list[int], added_by: str = "Host"
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        resolved_tracks: list[tuple[dict[str, Any], str]] = []
        for raw_id in track_ids:
            try:
                tid = int(raw_id)
            except (TypeError, ValueError):
                continue
            track = get_track(tid)
            if not track:
                continue
            file_path = track.get("file_path")
            if not file_path or not Path(str(file_path)).exists():
                continue
            resolved_tracks.append((track, str(file_path)))

        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                raise LookupError("Комната не найдена")

            added_items: list[dict[str, Any]] = []
            safe_added_by = (added_by or room.host_name).strip()[:32]
            now = _now_ms()
            for track, file_path in resolved_tracks:
                item = RoomQueueItem(
                    item_id=room.next_item_id,
                    track_id=int(track["id"]),
                    title=str(track.get("title") or "Untitled"),
                    artist=str(track.get("artist") or "Unknown Artist"),
                    album=str(track.get("album") or "Unknown Album"),
                    duration=float(track.get("duration") or 0.0),
                    added_by=safe_added_by,
                    added_at=now,
                    public_cover_url=track.get("public_cover_url"),
                    source_url=track.get("source_url"),
                    _file_path=file_path,
                    _cover_path=track.get("cover_path"),
                )
                room.next_item_id += 1
                room.queue.append(item)
                if room.current_item_id is None:
                    room.current_item_id = item.item_id
                    room.position = 0.0
                    room.updated_at_ms = now
                added_items.append(item.to_public_dict(room.code))

            snap = room.snapshot()

        if added_items:
            self._broadcast_async_schedule(code.upper(), {"type": "room_state", "state": snap})
        return added_items, snap

    def add_uploaded_track_to_room(
        self,
        code: str,
        filename: str,
        data: bytes,
        added_by: str = "Гость",
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        if not data:
            raise ValueError("Пустой файл")
        if len(data) > MAX_UPLOAD_BYTES:
            raise ValueError("Файл слишком большой (макс. 35 МБ)")

        ext = Path(filename or "track.mp3").suffix.lower()
        if ext not in (".mp3", ".m4a", ".flac", ".wav", ".ogg", ".opus", ".aac"):
            raise ValueError("Поддерживаются только аудиофайлы (MP3, M4A, FLAC, WAV, OGG, OPUS)")

        upper_code = code.upper()
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                raise LookupError("Комната не найдена")
            if not room.allow_guest_queue:
                raise PermissionError("Хост запретил гостям добавлять треки")

        room_dir = ROOM_UPLOADS_DIR / upper_code
        room_dir.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(data[:65536] + str(len(data)).encode()).hexdigest()[:12]
        safe_stem = sanitize_filename(Path(filename).stem, max_len=80) or "guest_track"
        out_path = room_dir / f"{digest}_{safe_stem}{ext}"
        out_path.write_bytes(data)

        title, artist, album, duration, cover_path = _extract_audio_meta_and_cover(
            out_path, cache_key=f"room:{upper_code}:{digest}"
        )
        clean_sender = (added_by or "Гость").strip()[:32] or "Гость"

        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                raise LookupError("Комната не найдена")
            item = RoomQueueItem(
                item_id=room.next_item_id,
                track_id=None,
                title=title,
                artist=artist,
                album=album,
                duration=duration,
                added_by=clean_sender,
                added_at=_now_ms(),
                _file_path=str(out_path),
                _cover_path=cover_path,
            )
            room.next_item_id += 1
            room.queue.append(item)
            if room.current_item_id is None:
                room.current_item_id = item.item_id
                room.position = 0.0
                room.updated_at_ms = _now_ms()
            room.messages.append(
                RoomChatMessage(
                    id=room.next_msg_id,
                    sender="Soundlex",
                    text=f"{clean_sender} добавил(а) трек: {artist} — {title}",
                    ts=_now_ms(),
                    kind="system",
                )
            )
            room.next_msg_id += 1
            pub_item = item.to_public_dict(room.code)
            snap = room.snapshot()

        self._broadcast_async_schedule(upper_code, {"type": "room_state", "state": snap})
        return pub_item, snap

    def remove_queue_item(self, code: str, item_id: int) -> dict[str, Any] | None:
        upper_code = code.upper()
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return None
            idx = next((i for i, x in enumerate(room.queue) if x.item_id == int(item_id)), -1)
            if idx == -1:
                return room.snapshot()
            room.queue.pop(idx)
            if room.current_item_id == int(item_id):
                if room.queue:
                    next_idx = min(idx, len(room.queue) - 1)
                    room.current_item_id = room.queue[next_idx].item_id
                else:
                    room.current_item_id = None
                    room.is_playing = False
                room.position = 0.0
                room.updated_at_ms = _now_ms()
            snap = room.snapshot()
        self._broadcast_async_schedule(upper_code, {"type": "room_state", "state": snap})
        return snap

    def update_playback(self, code: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        upper_code = code.upper()
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return None
            if "current_item_id" in patch:
                cid = patch["current_item_id"]
                if cid is None or room.find_item(int(cid)) is not None:
                    room.current_item_id = int(cid) if cid is not None else None
            if "is_playing" in patch and patch["is_playing"] is not None:
                room.is_playing = bool(patch["is_playing"])
            if "position" in patch and patch["position"] is not None:
                room.position = max(0.0, float(patch["position"]))
            if "speed" in patch and patch["speed"] is not None:
                room.speed = max(0.7, min(1.4, float(patch["speed"])))
            if "reverb" in patch and patch["reverb"] is not None:
                room.reverb = max(0.0, min(80.0, float(patch["reverb"])))
            if "preset" in patch and patch["preset"] is not None:
                room.preset = str(patch["preset"])
            room.updated_at_ms = _now_ms()
            playback = {
                "current_item_id": room.current_item_id,
                "is_playing": room.is_playing,
                "position": round(float(room.position), 3),
                "updated_at_ms": room.updated_at_ms,
                "speed": round(float(room.speed), 2),
                "reverb": round(float(room.reverb), 1),
                "preset": room.preset,
            }
        self._broadcast_async_schedule(
            upper_code,
            {"type": "playback", "playback": playback, "server_ts": _now_ms()},
        )
        return playback

    def add_chat(self, code: str, sender: str, text: str) -> dict[str, Any] | None:
        clean_text = (text or "").strip()[:400]
        if not clean_text:
            return None
        clean_sender = (sender or "Гость").strip()[:32] or "Гость"
        upper_code = code.upper()
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return None
            msg = RoomChatMessage(
                id=room.next_msg_id,
                sender=clean_sender,
                text=clean_text,
                ts=_now_ms(),
                kind="chat",
            )
            room.next_msg_id += 1
            room.messages.append(msg)
            if len(room.messages) > MAX_CHAT_MESSAGES:
                room.messages = room.messages[-MAX_CHAT_MESSAGES:]
            msg_dict = msg.to_dict()
        self._broadcast_async_schedule(upper_code, {"type": "chat", "message": msg_dict})
        return msg_dict

    def emit_reaction(self, code: str, sender: str, emoji: str) -> None:
        clean_emoji = (emoji or "").strip()[:8]
        if not clean_emoji:
            return
        self._broadcast_async_schedule(
            code.upper(),
            {
                "type": "reaction",
                "sender": (sender or "Гость").strip()[:32] or "Гость",
                "emoji": clean_emoji,
                "ts": _now_ms(),
            },
        )

    def apply_guest_control(
        self, code: str, sender: str, action: str, payload: dict[str, Any] | None = None, is_host: bool = False
    ) -> dict[str, Any]:
        upper_code = code.upper()
        data = payload or {}
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                raise LookupError("Комната не найдена")
            if not is_host and not room.allow_guest_control:
                raise PermissionError("Только хост может управлять воспроизведением")

        if action == "play_item" and data.get("item_id") is not None:
            self.update_playback(
                upper_code,
                {"current_item_id": int(data["item_id"]), "position": 0.0, "is_playing": True},
            )
        elif action == "toggle_play":
            with self._lock:
                room = self._rooms.get(upper_code)
                cur_playing = bool(room.is_playing) if room else False
            self.update_playback(upper_code, {"is_playing": not cur_playing})
        elif action == "seek" and data.get("position") is not None:
            self.update_playback(upper_code, {"position": float(data["position"])})
        elif action == "next":
            with self._lock:
                room = self._rooms.get(upper_code)
                if not room or not room.queue:
                    return {}
                idx = next(
                    (i for i, x in enumerate(room.queue) if x.item_id == room.current_item_id),
                    -1,
                )
                nxt = room.queue[(idx + 1) % len(room.queue)]
            self.update_playback(
                upper_code,
                {"current_item_id": nxt.item_id, "position": 0.0, "is_playing": True},
            )
        elif action == "prev":
            with self._lock:
                room = self._rooms.get(upper_code)
                if not room or not room.queue:
                    return {}
                idx = next(
                    (i for i, x in enumerate(room.queue) if x.item_id == room.current_item_id),
                    0,
                )
                prv = room.queue[(idx - 1) % len(room.queue)]
            self.update_playback(
                upper_code,
                {"current_item_id": prv.item_id, "position": 0.0, "is_playing": True},
            )
        elif action == "effect":
            self.update_playback(
                upper_code,
                {
                    "preset": data.get("preset", "normal"),
                    "speed": data.get("speed", 1.0),
                    "reverb": data.get("reverb", 0.0),
                },
            )

        # Also notify host Electron client so host's real audioEngine mirrors guest control
        self._broadcast_async_schedule(
            upper_code,
            {"type": "control_request", "sender": sender, "action": action, "payload": data},
        )
        return self.get_room_snapshot(upper_code) or {}

    def get_item_file_path(self, code: str, item_id: int) -> Path | None:
        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                return None
            item = room.find_item(item_id)
            if not item or not item._file_path:
                return None
            p = Path(item._file_path)
            return p if p.exists() and p.is_file() else None

    def get_item_cover_path(self, code: str, item_id: int) -> Path | None:
        with self._lock:
            room = self._rooms.get(code.upper())
            if not room:
                return None
            item = room.find_item(item_id)
            if not item or not item._cover_path:
                return None
            p = Path(item._cover_path)
            return p if p.exists() and p.is_file() else None

    async def connect_ws(
        self, code: str, ws: WebSocket, name: str, role: str = "guest"
    ) -> tuple[str, dict[str, Any]] | None:
        upper_code = code.upper()
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return None
        await ws.accept()
        clean_name = (name or ("Host" if role == "host" else "Гость")).strip()[:32] or "Гость"
        pid = f"{role}-{secrets.token_hex(4)}"
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return None
            room.sockets[ws] = pid
            if role != "host":
                room.participants[pid] = RoomParticipant(
                    id=pid, name=clean_name, role="guest", joined_at=_now_ms()
                )
            else:
                # Keep single host entry fresh
                for k in list(room.participants.keys()):
                    if room.participants[k].role == "host":
                        room.participants[k].name = clean_name
                        pid = k
                        room.sockets[ws] = pid
                        break
            snap = room.snapshot()

        await ws.send_text(json.dumps({"type": "room_state", "state": snap}, ensure_ascii=False))
        await self.broadcast(upper_code, {"type": "participants", "participants": snap["participants"]})
        return pid, snap

    async def disconnect_ws(self, code: str, ws: WebSocket) -> None:
        upper_code = code.upper()
        participants: list[dict[str, Any]] | None = None
        with self._lock:
            room = self._rooms.get(upper_code)
            if not room:
                return
            pid = room.sockets.pop(ws, None)
            if pid and pid in room.participants and room.participants[pid].role != "host":
                # Only remove if no other socket holds this participant id
                if pid not in room.sockets.values():
                    room.participants.pop(pid, None)
            participants = [p.to_dict() for p in room.participants.values()]
        if participants is not None:
            await self.broadcast(upper_code, {"type": "participants", "participants": participants})

    def cleanup(self) -> None:
        with self._lock:
            codes = list(self._rooms.keys())
        for code in codes:
            self.close_room(code)


class ShareManager:
    """Persists temporary public share tokens for individual tracks (24h default TTL)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._shares: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        if not SHARES_PATH.exists():
            return
        try:
            raw = json.loads(SHARES_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self._shares = raw
        except Exception:
            self._shares = {}

    def _save(self) -> None:
        try:
            SHARES_PATH.parent.mkdir(parents=True, exist_ok=True)
            SHARES_PATH.write_text(
                json.dumps(self._shares, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _prune_unlocked(self) -> None:
        now = _now_ms()
        expired = [k for k, v in self._shares.items() if int(v.get("expires_at") or 0) <= now]
        for k in expired:
            self._shares.pop(k, None)
        if expired:
            self._save()

    def create_share(self, track_id: int, ttl_hours: int = 24) -> dict[str, Any]:
        track = get_track(int(track_id))
        if not track:
            raise LookupError("Трек не найден")
        file_path = track.get("file_path")
        if not file_path or not Path(str(file_path)).exists():
            raise FileNotFoundError("Аудиофайл трека не найден на диске")

        with self._lock:
            self._prune_unlocked()
            token = _generate_token(8)
            while token in self._shares:
                token = _generate_token(8)
            now = _now_ms()
            expires_at = now + max(1, int(ttl_hours)) * 3600 * 1000
            entry = {
                "token": token,
                "track_id": int(track["id"]),
                "title": str(track.get("title") or "Untitled"),
                "artist": str(track.get("artist") or "Unknown Artist"),
                "album": str(track.get("album") or "Unknown Album"),
                "duration": float(track.get("duration") or 0.0),
                "public_cover_url": track.get("public_cover_url"),
                "source_url": track.get("source_url"),
                "created_at": now,
                "expires_at": expires_at,
                "_file_path": str(file_path),
                "_cover_path": track.get("cover_path"),
            }
            self._shares[token] = entry
            self._save()
            return self._to_public(entry)

    def _to_public(self, entry: dict[str, Any]) -> dict[str, Any]:
        token = entry["token"]
        cover_url: str | None = None
        cpath = entry.get("_cover_path")
        if cpath and Path(str(cpath)).exists():
            cover_url = f"/api/share/{token}/cover"
        elif entry.get("public_cover_url"):
            cover_url = entry["public_cover_url"]
        return {
            "token": token,
            "track_id": entry.get("track_id"),
            "title": entry.get("title") or "Untitled",
            "artist": entry.get("artist") or "Unknown Artist",
            "album": entry.get("album") or "Unknown Album",
            "duration": float(entry.get("duration") or 0.0),
            "audio_url": f"/api/share/{token}/audio",
            "cover_url": cover_url,
            "source_url": entry.get("source_url"),
            "created_at": entry.get("created_at"),
            "expires_at": entry.get("expires_at"),
        }

    def get_public_share(self, token: str) -> dict[str, Any] | None:
        with self._lock:
            self._prune_unlocked()
            entry = self._shares.get(token)
            if not entry:
                return None
            return self._to_public(entry)

    def get_audio_path(self, token: str) -> tuple[Path, str] | None:
        with self._lock:
            self._prune_unlocked()
            entry = self._shares.get(token)
            if not entry:
                return None
            fp = entry.get("_file_path")
            if not fp:
                return None
            p = Path(str(fp))
            if not p.exists() or not p.is_file():
                return None
            title = sanitize_filename(f"{entry.get('artist', '')} - {entry.get('title', 'track')}".strip(" -"), 120)
            return p, f"{title or 'track'}{p.suffix or '.mp3'}"

    def get_cover_path(self, token: str) -> Path | None:
        with self._lock:
            self._prune_unlocked()
            entry = self._shares.get(token)
            if not entry:
                return None
            cp = entry.get("_cover_path")
            if not cp:
                return None
            p = Path(str(cp))
            return p if p.exists() and p.is_file() else None

    def list_shares(self) -> list[dict[str, Any]]:
        with self._lock:
            self._prune_unlocked()
            return [self._to_public(v) for v in self._shares.values()]

    def delete_share(self, token: str) -> bool:
        with self._lock:
            existed = self._shares.pop(token, None) is not None
            if existed:
                self._save()
            return existed


def save_remote_track_to_library(
    *,
    audio_url: str,
    title: str | None = None,
    artist: str | None = None,
    album: str | None = None,
    cover_url: str | None = None,
    source_url: str | None = None,
) -> dict[str, Any]:
    if not audio_url or not (audio_url.startswith("http://") or audio_url.startswith("https://")):
        raise ValueError("Некорректный URL аудиофайла")

    settings = load_settings()
    music_dir = Path(settings["music_dir"])
    music_dir.mkdir(parents=True, exist_ok=True)
    proxy = (settings.get("proxy") or "").strip() or None

    client_kwargs: dict[str, Any] = {
        "follow_redirects": True,
        "timeout": httpx.Timeout(60.0, connect=15.0),
        "headers": {"User-Agent": "Soundlex/0.4.0"},
    }
    if proxy:
        client_kwargs["proxy"] = proxy

    with httpx.Client(**client_kwargs) as client:
        resp = client.get(audio_url)
        resp.raise_for_status()
        audio_bytes = resp.content
        if len(audio_bytes) < 1024:
            raise RuntimeError("Скачанный файл пустой или повреждён")
        content_type = (resp.headers.get("content-type") or "").lower()

    ext = ".mp3"
    if "flac" in content_type:
        ext = ".flac"
    elif "mp4" in content_type or "m4a" in content_type:
        ext = ".m4a"
    elif "ogg" in content_type:
        ext = ".ogg"
    elif "wav" in content_type:
        ext = ".wav"

    base_name = sanitize_filename(f"{artist or ''} - {title or 'track'}".strip(" -"), max_len=140) or "shared_track"
    out_path = music_dir / f"{base_name}{ext}"
    idx = 2
    while out_path.exists():
        out_path = music_dir / f"{base_name} ({idx}){ext}"
        idx += 1
    out_path.write_bytes(audio_bytes)

    det_title, det_artist, det_album, duration, emb_cover = _extract_audio_meta_and_cover(
        out_path, cache_key=f"saved:{out_path.name}"
    )
    final_title = (title or "").strip() or det_title
    final_artist = (artist or "").strip() or det_artist
    final_album = (album or "").strip() or det_album

    saved_cover: str | None = emb_cover
    if cover_url and (cover_url.startswith("http://") or cover_url.startswith("https://")):
        downloaded_cover = download_and_process_cover(
            cover_url,
            cache_key=f"share_save:{final_artist}:{final_title}:{cover_url}",
            covers_dir=str(COVERS_DIR),
            crop_square=False,
            proxy=proxy,
        )
        if downloaded_cover:
            saved_cover = downloaded_cover

    if ext == ".mp3":
        try:
            embed_id3_tags(
                str(out_path),
                title=final_title,
                artist=final_artist,
                album=final_album,
                cover_path=saved_cover,
            )
        except Exception:
            pass

    lufs = measure_integrated_lufs(str(out_path))
    waveform_json = extract_waveform_json(str(out_path))
    pub_cover = cover_url if cover_url and cover_url.startswith("https://") and "trycloudflare.com" not in cover_url else None

    saved = upsert_track(
        title=final_title,
        artist=final_artist,
        album=final_album,
        duration=duration,
        file_path=str(out_path),
        cover_path=saved_cover,
        public_cover_url=pub_cover,
        source_url=source_url,
        lufs=lufs,
        waveform_json=waveform_json,
    )
    broadcaster.broadcast_threadsafe({"type": "track_imported", "track": saved})
    return saved


room_manager = RoomManager()
share_manager = ShareManager()
