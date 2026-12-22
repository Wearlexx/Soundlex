from __future__ import annotations

import asyncio
import importlib.util
import threading
from io import BytesIO
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import mutagen
from mutagen.flac import FLAC
from mutagen.id3 import ID3
from mutagen.mp4 import MP4

from config import COVERS_DIR, TELEGRAM_SESSION_PATH, load_settings, save_settings
from services.ffmpeg_utils import get_audio_duration
from services.image_utils import save_cover_bytes
from services.text_utils import sanitize_filename

ProgressCb = Callable[[str, float], None]

UNAUTHORIZED_CHANNEL_MSG = (
    "Для скачивания всех треков с канала подключите аккаунт Telegram в Настройках"
)

_TELETHON_AVAILABLE = importlib.util.find_spec("telethon") is not None


def _parse_proxy(proxy_url: str | None) -> tuple | None:
    raw = (proxy_url or "").strip()
    if not raw:
        return None
    try:
        import socks  # type: ignore

        parsed = urlparse(raw)
        scheme = (parsed.scheme or "").lower()
        host = parsed.hostname
        port = parsed.port
        if not host or not port:
            return None
        if scheme in ("socks5", "socks5h"):
            ptype = socks.SOCKS5
        elif scheme in ("socks4", "socks4a"):
            ptype = socks.SOCKS4
        elif scheme in ("http", "https"):
            ptype = socks.HTTP
        else:
            return None
        return (
            ptype,
            host,
            port,
            True,
            parsed.username or None,
            parsed.password or None,
        )
    except Exception:
        return None


def _user_to_dict(user: Any) -> dict[str, Any] | None:
    if not user:
        return None
    return {
        "id": int(getattr(user, "id", 0)),
        "first_name": str(getattr(user, "first_name", "") or ""),
        "last_name": str(getattr(user, "last_name", "") or ""),
        "username": getattr(user, "username", None),
        "phone": getattr(user, "phone", None),
    }


def _extract_doc_audio_meta(msg: Any) -> tuple[str, str, float, str]:
    title = ""
    artist = ""
    duration = 0.0
    file_name = ""

    doc = getattr(msg, "document", None)
    if doc:
        for attr in getattr(doc, "attributes", None) or []:
            cls_name = type(attr).__name__
            if cls_name == "DocumentAttributeAudio":
                title = (getattr(attr, "title", None) or "").strip()
                artist = (getattr(attr, "performer", None) or "").strip()
                dur = getattr(attr, "duration", 0) or 0
                if dur:
                    duration = float(dur)
            elif cls_name == "DocumentAttributeFilename":
                file_name = (getattr(attr, "file_name", None) or "").strip()

    if not title and file_name:
        stem = Path(file_name).stem.strip()
        if " - " in stem and not artist:
            left, right = stem.split(" - ", 1)
            artist = left.strip()
            title = right.strip()
        else:
            title = stem

    if not title:
        title = f"Telegram Audio #{getattr(msg, 'id', 0)}"
    if not artist:
        artist = "Unknown Artist"
    return title, artist, duration, file_name


def _extract_local_audio_tags(file_path: str, covers_dir: str, cache_key: str) -> dict[str, Any]:
    out: dict[str, Any] = {
        "title": None,
        "artist": None,
        "album": None,
        "duration": 0.0,
        "cover_path": None,
    }
    try:
        audio = mutagen.File(file_path, easy=False)
        if audio is None:
            return out

        info = getattr(audio, "info", None)
        if info and getattr(info, "length", None):
            out["duration"] = float(info.length)

        tags = getattr(audio, "tags", None)
        cover_bytes: bytes | None = None

        if isinstance(audio, MP4) and tags:
            t_val = tags.get("\xa9nam")
            a_val = tags.get("\xa9ART")
            al_val = tags.get("\xa9alb")
            if t_val:
                out["title"] = str(t_val[0]).strip()
            if a_val:
                out["artist"] = str(a_val[0]).strip()
            if al_val:
                out["album"] = str(al_val[0]).strip()
            covr = tags.get("covr")
            if covr:
                cover_bytes = bytes(covr[0])
        elif isinstance(audio, FLAC):
            if audio.get("title"):
                out["title"] = str(audio["title"][0]).strip()
            if audio.get("artist"):
                out["artist"] = str(audio["artist"][0]).strip()
            if audio.get("album"):
                out["album"] = str(audio["album"][0]).strip()
            if audio.pictures:
                cover_bytes = audio.pictures[0].data
        elif isinstance(tags, ID3):
            if tags.get("TIT2"):
                out["title"] = str(tags["TIT2"].text[0]).strip()
            if tags.get("TPE1"):
                out["artist"] = str(tags["TPE1"].text[0]).strip()
            if tags.get("TALB"):
                out["album"] = str(tags["TALB"].text[0]).strip()
            for frame in tags.getall("APIC"):
                if frame.data:
                    cover_bytes = frame.data
                    break
        elif tags:
            for k_out, keys in (
                ("title", ("title", "TITLE", "TIT2")),
                ("artist", ("artist", "ARTIST", "TPE1")),
                ("album", ("album", "ALBUM", "TALB")),
            ):
                for k in keys:
                    v = tags.get(k)
                    if v:
                        val = v[0] if isinstance(v, (list, tuple)) else v
                        text = str(val).strip()
                        if text:
                            out[k_out] = text
                            break

        if cover_bytes:
            try:
                out["cover_path"] = save_cover_bytes(
                    cover_bytes,
                    cache_key=cache_key,
                    covers_dir=covers_dir,
                    crop_square=False,
                )
            except Exception:
                pass
    except Exception:
        pass
    return out


def _pick_extension(msg: Any, file_name: str) -> str:
    if file_name:
        ext = Path(file_name).suffix.lower()
        if ext in (".mp3", ".flac", ".m4a", ".wav", ".ogg", ".opus", ".aac", ".webm"):
            return ext
    doc = getattr(msg, "document", None)
    mime = (getattr(doc, "mime_type", "") or "").lower()
    mapping = {
        "audio/mpeg": ".mp3",
        "audio/mp3": ".mp3",
        "audio/flac": ".flac",
        "audio/mp4": ".m4a",
        "audio/x-m4a": ".m4a",
        "audio/aac": ".aac",
        "audio/ogg": ".ogg",
        "audio/opus": ".opus",
        "audio/wav": ".wav",
        "audio/x-wav": ".wav",
    }
    return mapping.get(mime, ".mp3")


def _parse_telegram_target(normalized_url: str) -> dict[str, Any]:
    parsed = urlparse(normalized_url)
    parts = [p for p in parsed.path.strip("/").split("/") if p]
    if not parts:
        raise ValueError("Некорректная ссылка Telegram")

    if parts[0].startswith("+") and len(parts[0]) > 1:
        return {"type": "invite", "hash": parts[0][1:], "msg_id": None}
    if parts[0].lower() == "joinchat" and len(parts) >= 2:
        return {"type": "invite", "hash": parts[1], "msg_id": None}
    if parts[0].lower() == "c" and len(parts) >= 2 and parts[1].isdigit():
        return {
            "type": "channel_id",
            "channel_id": int(parts[1]),
            "msg_id": int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else None,
        }
    if parts[0].lower() == "s" and len(parts) >= 2:
        return {
            "type": "username",
            "username": parts[1],
            "msg_id": int(parts[2]) if len(parts) >= 3 and parts[2].isdigit() else None,
        }
    return {
        "type": "username",
        "username": parts[0],
        "msg_id": int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else None,
    }


def _canonical_channel_url(entity: Any, fallback_url: str) -> str:
    username = getattr(entity, "username", None)
    if username:
        return f"https://t.me/{username}"
    return fallback_url


def _canonical_msg_url(entity: Any, msg_id: int, fallback_channel_url: str) -> str:
    username = getattr(entity, "username", None)
    if username:
        return f"https://t.me/{username}/{msg_id}"
    entity_id = getattr(entity, "id", None)
    if entity_id:
        return f"https://t.me/c/{entity_id}/{msg_id}"
    return f"{fallback_channel_url.rstrip('/')}/{msg_id}"


class TelegramService:
    """
    Thread-safe wrapper around a single Telethon TelegramClient running on a
    dedicated daemon asyncio event loop with FloodWaitError backoff and a
    semaphore limiting concurrent downloads to 3 streams.
    """

    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._init_lock = threading.Lock()
        self._client: Any = None
        self._client_key: tuple[int, str, tuple | None] | None = None
        self._dl_sem: asyncio.Semaphore | None = None

    def _ensure_loop(self) -> asyncio.AbstractEventLoop:
        with self._init_lock:
            if self._loop is not None and not self._loop.is_closed():
                return self._loop
            ready = threading.Event()

            def _runner() -> None:
                loop = asyncio.new_event_loop()
                asyncio.set_event_loop(loop)
                self._loop = loop
                self._dl_sem = asyncio.Semaphore(3)
                ready.set()
                loop.run_forever()

            self._thread = threading.Thread(target=_runner, name="sw-telethon", daemon=True)
            self._thread.start()
            ready.wait(timeout=5.0)
            if self._loop is None:
                raise RuntimeError("Не удалось запустить фоновый цикл Telegram")
            return self._loop

    def _run(self, coro: Any, timeout: float = 180.0) -> Any:
        loop = self._ensure_loop()
        future = asyncio.run_coroutine_threadsafe(coro, loop)
        return future.result(timeout=timeout)

    def _get_credentials(self) -> tuple[int, str] | None:
        settings = load_settings()
        raw_id = (settings.get("telegram_api_id") or "").strip()
        raw_hash = (settings.get("telegram_api_hash") or "").strip()
        if not raw_id or not raw_hash:
            return None
        try:
            api_id = int(raw_id)
        except ValueError:
            return None
        return api_id, raw_hash

    async def _ensure_client(
        self,
        *,
        api_id: int | None = None,
        api_hash: str | None = None,
        proxy: str | None = None,
    ) -> Any:
        if not _TELETHON_AVAILABLE:
            raise ValueError("Библиотека telethon не установлена в Python-бэкенде")
        from telethon import TelegramClient  # type: ignore

        if api_id is None or not api_hash:
            creds = self._get_credentials()
            if not creds:
                raise ValueError(UNAUTHORIZED_CHANNEL_MSG)
            api_id, api_hash = creds

        if proxy is None:
            proxy = load_settings().get("proxy") or ""
        proxy_tuple = _parse_proxy(proxy)
        key = (int(api_id), str(api_hash), proxy_tuple)

        if self._client is not None and self._client_key != key:
            try:
                await self._client.disconnect()
            except Exception:
                pass
            self._client = None
            self._client_key = None

        if self._client is None:
            TELEGRAM_SESSION_PATH.parent.mkdir(parents=True, exist_ok=True)
            self._client = TelegramClient(
                str(TELEGRAM_SESSION_PATH),
                int(api_id),
                str(api_hash),
                proxy=proxy_tuple,
            )
            self._client_key = key

        if not self._client.is_connected():
            await self._client.connect()
        return self._client

    async def _require_authorized_client(self, proxy: str | None = None) -> Any:
        creds = self._get_credentials()
        if not creds:
            raise ValueError(UNAUTHORIZED_CHANNEL_MSG)
        try:
            client = await self._ensure_client(api_id=creds[0], api_hash=creds[1], proxy=proxy)
            if not await client.is_user_authorized():
                raise ValueError(UNAUTHORIZED_CHANNEL_MSG)
            return client
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"{UNAUTHORIZED_CHANNEL_MSG} ({exc})") from exc

    async def _resolve_entity(self, client: Any, normalized_url: str) -> tuple[Any, int | None]:
        from telethon.tl.functions.messages import (  # type: ignore
            CheckChatInviteRequest,
            ImportChatInviteRequest,
        )
        from telethon.tl.types import ChatInviteAlready, PeerChannel  # type: ignore

        target = _parse_telegram_target(normalized_url)
        t_type = target["type"]

        if t_type == "invite":
            invite_hash = target["hash"]
            checked = await client(CheckChatInviteRequest(invite_hash))
            if isinstance(checked, ChatInviteAlready):
                return checked.chat, None
            updates = await client(ImportChatInviteRequest(invite_hash))
            chats = getattr(updates, "chats", None) or []
            if not chats:
                raise RuntimeError("Не удалось войти в приватный канал по инвайт-ссылке")
            return chats[0], None

        if t_type == "channel_id":
            entity = await client.get_entity(PeerChannel(target["channel_id"]))
            return entity, target["msg_id"]

        entity = await client.get_entity(target["username"])
        return entity, target["msg_id"]

    async def _status_async(self) -> dict[str, Any]:
        if not _TELETHON_AVAILABLE:
            return {
                "telethon_available": False,
                "has_credentials": False,
                "authorized": False,
                "user": None,
            }
        creds = self._get_credentials()
        if not creds:
            return {
                "telethon_available": True,
                "has_credentials": False,
                "authorized": False,
                "user": None,
            }
        try:
            client = await self._ensure_client(api_id=creds[0], api_hash=creds[1])
            authorized = await client.is_user_authorized()
            user = await client.get_me() if authorized else None
            return {
                "telethon_available": True,
                "has_credentials": True,
                "authorized": bool(authorized),
                "user": _user_to_dict(user),
            }
        except Exception:
            return {
                "telethon_available": True,
                "has_credentials": True,
                "authorized": False,
                "user": None,
            }

    def get_status(self) -> dict[str, Any]:
        if not _TELETHON_AVAILABLE:
            return {
                "telethon_available": False,
                "has_credentials": False,
                "authorized": False,
                "user": None,
            }
        return self._run(self._status_async(), timeout=20.0)

    def send_code(self, api_id_raw: str, api_hash: str, phone: str) -> dict[str, Any]:
        clean_id = (api_id_raw or "").strip()
        clean_hash = (api_hash or "").strip()
        clean_phone = (phone or "").strip()
        try:
            api_id = int(clean_id)
        except ValueError as exc:
            raise ValueError("API ID должен быть числом") from exc
        if not clean_hash:
            raise ValueError("Укажите API Hash из my.telegram.org")
        if not clean_phone:
            raise ValueError("Укажите номер телефона в международном формате (+7...)")

        save_settings({"telegram_api_id": str(api_id), "telegram_api_hash": clean_hash})

        async def _op() -> dict[str, Any]:
            client = await self._ensure_client(api_id=api_id, api_hash=clean_hash)
            if await client.is_user_authorized():
                me = await client.get_me()
                return {
                    "status": "already_authorized",
                    "authorized": True,
                    "user": _user_to_dict(me),
                }
            sent = await client.send_code_request(clean_phone)
            return {
                "status": "code_sent",
                "authorized": False,
                "phone_code_hash": sent.phone_code_hash,
            }

        return self._run(_op(), timeout=30.0)

    def verify_code(
        self,
        phone: str,
        code: str,
        phone_code_hash: str,
        password: str | None = None,
    ) -> dict[str, Any]:
        from telethon.errors import SessionPasswordNeededError  # type: ignore

        async def _op() -> dict[str, Any]:
            client = await self._ensure_client()
            try:
                await client.sign_in(
                    phone=(phone or "").strip(),
                    code=(code or "").strip(),
                    phone_code_hash=(phone_code_hash or "").strip(),
                )
            except SessionPasswordNeededError:
                if password and password.strip():
                    await client.sign_in(password=password.strip())
                else:
                    return {"status": "2fa_required", "authorized": False}
            me = await client.get_me()
            return {
                "status": "authorized",
                "authorized": True,
                "user": _user_to_dict(me),
            }

        return self._run(_op(), timeout=30.0)

    def logout(self) -> dict[str, Any]:
        async def _op() -> dict[str, Any]:
            if self._client is not None:
                try:
                    if self._client.is_connected() and await self._client.is_user_authorized():
                        await self._client.log_out()
                except Exception:
                    pass
                try:
                    await self._client.disconnect()
                except Exception:
                    pass
                self._client = None
                self._client_key = None

            for suffix in (".session", ".session-journal"):
                candidate = Path(str(TELEGRAM_SESSION_PATH) + suffix)
                if candidate.exists():
                    try:
                        candidate.unlink()
                    except OSError:
                        pass
            return {
                "telethon_available": _TELETHON_AVAILABLE,
                "has_credentials": bool(self._get_credentials()),
                "authorized": False,
                "user": None,
            }

        return self._run(_op(), timeout=20.0)

    async def _inspect_async(
        self,
        normalized_url: str,
        proxy: str | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        from telethon.errors import FloodWaitError  # type: ignore
        from telethon.tl.types import InputMessagesFilterMusic  # type: ignore

        client = await self._require_authorized_client(proxy=proxy)
        entity, msg_id = await self._resolve_entity(client, normalized_url)
        chat_title = (
            str(getattr(entity, "title", None) or "").strip()
            or str(getattr(entity, "username", None) or "").strip()
            or "Telegram Канал"
        )
        chat_id = int(getattr(entity, "id", 0))
        channel_url = _canonical_channel_url(entity, normalized_url)

        # Single audio post
        if msg_id is not None:
            msg = await client.get_messages(entity, ids=msg_id)
            if not msg or not getattr(msg, "media", None):
                raise ValueError("В указанном сообщении Telegram нет аудиофайла")
            t_title, t_artist, t_dur, t_fname = _extract_doc_audio_meta(msg)
            return {
                "kind": "track",
                "title": t_title,
                "artist": t_artist,
                "album": chat_title,
                "duration": t_dur,
                "url": _canonical_msg_url(entity, int(msg.id), channel_url),
                "chat_ref": channel_url,
                "chat_id": chat_id,
                "message_id": int(msg.id),
                "file_name": t_fname,
            }

        # Download channel avatar photo locally
        local_cover_path: str | None = None
        try:
            buf = BytesIO()
            photo_res = await client.download_profile_photo(entity, file=buf)
            raw_bytes = buf.getvalue()
            if photo_res and raw_bytes:
                local_cover_path = save_cover_bytes(
                    raw_bytes,
                    cache_key=f"tg-channel:{channel_url}",
                    covers_dir=str(COVERS_DIR),
                    crop_square=True,
                )
        except Exception:
            local_cover_path = None

        # Collect all music messages via InputMessagesFilterMusic with FloodWait protection
        tracks: list[dict[str, Any]] = []
        offset_id = 0
        for _attempt in range(4):
            try:
                remaining = (limit - len(tracks)) if limit is not None else None
                if remaining is not None and remaining <= 0:
                    break
                async for msg in client.iter_messages(
                    entity,
                    filter=InputMessagesFilterMusic,
                    limit=remaining,
                    offset_id=offset_id,
                ):
                    offset_id = int(msg.id)
                    if not getattr(msg, "document", None):
                        continue
                    t_title, t_artist, t_dur, t_fname = _extract_doc_audio_meta(msg)
                    tracks.append(
                        {
                            "url": _canonical_msg_url(entity, int(msg.id), channel_url),
                            "chat_ref": channel_url,
                            "chat_id": chat_id,
                            "message_id": int(msg.id),
                            "title": t_title,
                            "artist": t_artist,
                            "album": chat_title,
                            "duration": t_dur,
                            "file_name": t_fname,
                        }
                    )
                break
            except FloodWaitError as fw:
                wait_sec = min(60, max(1, int(getattr(fw, "seconds", 5)) + 1))
                await asyncio.sleep(wait_sec)

        if not tracks:
            raise ValueError(f"В канале «{chat_title}» не найдено аудиофайлов")

        return {
            "kind": "playlist",
            "title": chat_title,
            "local_cover_path": local_cover_path,
            "thumbnail": None,
            "tracks": tracks,
        }

    def inspect_telegram(
        self,
        normalized_url: str,
        proxy: str | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        return self._run(
            self._inspect_async(normalized_url, proxy=proxy, limit=limit),
            timeout=240.0,
        )

    async def _download_async(
        self,
        track_meta: dict[str, Any],
        music_dir: str,
        covers_dir: str,
        proxy: str | None = None,
        progress_cb: ProgressCb | None = None,
    ) -> dict[str, Any]:
        from telethon.errors import FloodWaitError  # type: ignore

        cb = progress_cb if progress_cb else (lambda _s, _p: None)
        client = await self._require_authorized_client(proxy=proxy)
        sem = self._dl_sem or asyncio.Semaphore(3)

        chat_ref = str(track_meta.get("chat_ref") or track_meta.get("url") or "").strip()
        msg_id = int(track_meta.get("message_id") or 0)
        if not msg_id:
            raise ValueError("Отсутствует ID сообщения Telegram")

        async with sem:
            entity, _ = await self._resolve_entity(client, chat_ref)
            msg = await client.get_messages(entity, ids=msg_id)
            if not msg or not getattr(msg, "document", None):
                raise ValueError("Аудиофайл в сообщении Telegram удалён или недоступен")

            doc_title, doc_artist, doc_dur, doc_fname = _extract_doc_audio_meta(msg)
            ext = _pick_extension(msg, doc_fname)
            safe_base = sanitize_filename(
                f"{doc_artist} - {doc_title}" if doc_artist != "Unknown Artist" else doc_title
            )
            out_dir = Path(music_dir)
            out_dir.mkdir(parents=True, exist_ok=True)
            dst_path = out_dir / f"{safe_base} [tg{msg_id}]{ext}"

            def _dl_progress(received: int, total: int) -> None:
                if total > 0:
                    pct = max(5.0, min(88.0, (received / total) * 88.0))
                    cb("Скачивание из Telegram...", pct)

            downloaded_path: str | None = None
            for attempt in range(4):
                try:
                    cb("Скачивание из Telegram...", 5.0)
                    downloaded_path = await client.download_media(
                        msg,
                        file=str(dst_path),
                        progress_callback=_dl_progress,
                    )
                    break
                except FloodWaitError as fw:
                    if attempt >= 3:
                        raise
                    wait_sec = min(120, max(1, int(getattr(fw, "seconds", 5)) + 1))
                    cb(f"Пауза Telegram (FloodWait {wait_sec} сек)...", 5.0)
                    await asyncio.sleep(wait_sec)

            if not downloaded_path or not Path(downloaded_path).is_file():
                raise RuntimeError("Не удалось сохранить аудиофайл из Telegram")

            cb("Чтение ID3-тегов и обложки...", 92.0)
            source_url = str(track_meta.get("url") or f"{chat_ref.rstrip('/')}/{msg_id}")
            tags = _extract_local_audio_tags(downloaded_path, covers_dir, cache_key=source_url)

            cover_path = tags["cover_path"]
            if not cover_path:
                try:
                    t_buf = BytesIO()
                    thumb_res = await client.download_media(msg, thumb=-1, file=t_buf)
                    t_bytes = t_buf.getvalue()
                    if thumb_res and t_bytes:
                        cover_path = save_cover_bytes(
                            t_bytes,
                            cache_key=source_url,
                            covers_dir=covers_dir,
                            crop_square=False,
                        )
                except Exception:
                    cover_path = None

            final_title = tags["title"] or doc_title
            final_artist = tags["artist"] or doc_artist
            final_album = tags["album"] or str(track_meta.get("album") or "Telegram")
            final_dur = float(tags["duration"] or doc_dur or 0.0)
            if final_dur <= 0:
                final_dur = float(get_audio_duration(downloaded_path) or 0.0)

            return {
                "title": final_title,
                "artist": final_artist,
                "album": final_album,
                "duration": final_dur,
                "file_path": str(Path(downloaded_path).resolve()),
                "cover_path": cover_path,
                "public_cover_url": None,
                "source_url": source_url,
            }

    def download_telegram_track(
        self,
        track_meta: dict[str, Any],
        music_dir: str,
        covers_dir: str,
        proxy: str | None = None,
        progress_cb: ProgressCb | None = None,
    ) -> dict[str, Any]:
        return self._run(
            self._download_async(
                track_meta=track_meta,
                music_dir=music_dir,
                covers_dir=covers_dir,
                proxy=proxy,
                progress_cb=progress_cb,
            ),
            timeout=600.0,
        )

    def shutdown(self) -> None:
        if self._loop is None or self._loop.is_closed():
            return
        try:
            async def _close() -> None:
                if self._client is not None:
                    try:
                        await self._client.disconnect()
                    except Exception:
                        pass
                    self._client = None

            fut = asyncio.run_coroutine_threadsafe(_close(), self._loop)
            fut.result(timeout=3.0)
        except Exception:
            pass
        try:
            self._loop.call_soon_threadsafe(self._loop.stop)
        except Exception:
            pass


telegram_service = TelegramService()


def inspect_telegram(
    normalized_url: str,
    proxy: str | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    return telegram_service.inspect_telegram(normalized_url, proxy=proxy, limit=limit)


def download_telegram_track(
    track_meta: dict[str, Any],
    music_dir: str,
    covers_dir: str,
    proxy: str | None = None,
    progress_cb: ProgressCb | None = None,
) -> dict[str, Any]:
    return telegram_service.download_telegram_track(
        track_meta=track_meta,
        music_dir=music_dir,
        covers_dir=covers_dir,
        proxy=proxy,
        progress_cb=progress_cb,
    )
