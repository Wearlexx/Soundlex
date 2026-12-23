from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

import httpx

from config import DEFAULT_PORT, USER_DATA_DIR, load_settings

CLOUDFLARED_BIN_DIR: Path = USER_DATA_DIR / "bin"
CLOUDFLARED_BIN_NAME = "cloudflared.exe" if os.name == "nt" else "cloudflared"
CLOUDFLARED_WINDOWS_URL = (
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
)
_TRYCLOUDFLARE_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.IGNORECASE)


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except Exception:
        pass
    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except Exception:
        pass
    return "127.0.0.1"


def get_lan_base_url(port: int = DEFAULT_PORT) -> str:
    return f"http://{get_lan_ip()}:{port}"


class TunnelService:
    """Manages an on-demand Cloudflare Quick Tunnel (cloudflared) for zero-setup public links."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._reader_thread: threading.Thread | None = None
        self._status: str = "idle"  # idle | downloading | starting | ready | error
        self._download_progress: float = 0.0
        self._public_url: str | None = None
        self._error: str | None = None
        self._conn_registered: bool = False
        self._ready_event = threading.Event()
        self._stopping = False

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            alive = self._proc is not None and self._proc.poll() is None
            if self._status == "ready" and not alive:
                self._status = "idle"
                self._public_url = None
            return {
                "status": self._status,
                "download_progress": round(self._download_progress, 1),
                "public_url": self._public_url if alive else None,
                "lan_url": get_lan_base_url(DEFAULT_PORT),
                "error": self._error,
                "binary_available": self._find_binary() is not None,
            }

    def _find_binary(self) -> str | None:
        system_bin = shutil.which("cloudflared")
        if system_bin:
            return system_bin
        local_bin = CLOUDFLARED_BIN_DIR / CLOUDFLARED_BIN_NAME
        if local_bin.exists() and local_bin.stat().st_size > 1_000_000:
            return str(local_bin)
        return None

    def _download_binary(self) -> str:
        if os.name != "nt":
            raise RuntimeError("Автозагрузка cloudflared поддерживается только на Windows. Установите cloudflared вручную.")

        CLOUDFLARED_BIN_DIR.mkdir(parents=True, exist_ok=True)
        dest = CLOUDFLARED_BIN_DIR / CLOUDFLARED_BIN_NAME
        part = CLOUDFLARED_BIN_DIR / f"{CLOUDFLARED_BIN_NAME}.part"

        settings = load_settings()
        proxy = (settings.get("proxy") or "").strip() or None

        with self._lock:
            self._status = "downloading"
            self._download_progress = 0.0
            self._error = None

        try:
            client_kwargs: dict[str, Any] = {
                "follow_redirects": True,
                "timeout": httpx.Timeout(120.0, connect=15.0),
            }
            if proxy:
                client_kwargs["proxy"] = proxy

            with httpx.Client(**client_kwargs) as client:
                with client.stream("GET", CLOUDFLARED_WINDOWS_URL) as resp:
                    resp.raise_for_status()
                    total = int(resp.headers.get("content-length") or 0)
                    downloaded = 0
                    with part.open("wb") as fh:
                        for chunk in resp.iter_bytes(chunk_size=128 * 1024):
                            if self._stopping:
                                raise RuntimeError("Загрузка отменена")
                            fh.write(chunk)
                            downloaded += len(chunk)
                            if total > 0:
                                pct = min(100.0, (downloaded / total) * 100.0)
                                with self._lock:
                                    self._download_progress = pct

            if part.stat().st_size < 1_000_000:
                raise RuntimeError("Загруженный файл cloudflared повреждён")
            if dest.exists():
                dest.unlink()
            part.replace(dest)
            with self._lock:
                self._download_progress = 100.0
            return str(dest)
        except Exception as exc:
            try:
                if part.exists():
                    part.unlink()
            except OSError:
                pass
            with self._lock:
                self._status = "error"
                self._error = f"Не удалось скачать cloudflared: {exc}"
            raise

    def _read_stderr(self, proc: subprocess.Popen[str]) -> None:
        assert proc.stderr is not None
        last_lines: list[str] = []
        try:
            for raw_line in proc.stderr:
                line = raw_line.strip()
                if not line:
                    continue
                last_lines.append(line)
                if len(last_lines) > 12:
                    last_lines.pop(0)

                match = _TRYCLOUDFLARE_RE.search(line)
                if match:
                    url = match.group(0).rstrip("/")
                    should_signal = False
                    with self._lock:
                        if self._proc is proc:
                            self._public_url = url
                            if self._conn_registered:
                                self._status = "ready"
                                self._error = None
                                should_signal = True
                    if should_signal:
                        self._ready_event.set()

                if "registered tunnel connection" in line.lower():
                    has_url = False
                    with self._lock:
                        if self._proc is proc:
                            self._conn_registered = True
                            has_url = bool(self._public_url)
                    if has_url:
                        time.sleep(0.35)
                        with self._lock:
                            if self._proc is proc and self._public_url:
                                self._status = "ready"
                                self._error = None
                                self._ready_event.set()
        except Exception:
            pass
        finally:
            with self._lock:
                if self._proc is proc:
                    if not self._public_url and self._status == "starting":
                        self._status = "error"
                        self._error = (
                            last_lines[-1]
                            if last_lines
                            else "Туннель cloudflared завершился неожиданно"
                        )
                    elif self._status == "ready" and not self._stopping:
                        self._status = "idle"
                        self._public_url = None
                    self._proc = None
                    self._ready_event.set()

    def ensure_tunnel(self, port: int = DEFAULT_PORT, timeout_sec: float = 28.0) -> dict[str, Any]:
        with self._lock:
            self._stopping = False
            if self._proc is not None and self._proc.poll() is None and self._public_url:
                return {
                    "status": "ready",
                    "download_progress": 100.0,
                    "public_url": self._public_url,
                    "lan_url": get_lan_base_url(port),
                    "error": None,
                    "binary_available": True,
                }
            already_starting = self._proc is not None and self._proc.poll() is None
            ready_event = self._ready_event

        if already_starting:
            ready_event.wait(timeout=timeout_sec)
            return self.get_status()

        binary = self._find_binary()
        if not binary:
            try:
                binary = self._download_binary()
            except Exception:
                return self.get_status()

        with self._lock:
            if self._stopping:
                return self.get_status()
            self._status = "starting"
            self._public_url = None
            self._error = None
            self._conn_registered = False
            self._ready_event = threading.Event()
            ready_event = self._ready_event

            cmd = [
                binary,
                "tunnel",
                "--url",
                f"http://127.0.0.1:{port}",
                "--protocol",
                "http2",
                "--no-autoupdate",
            ]
            try:
                proc = subprocess.Popen(
                    cmd,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    errors="ignore",
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except Exception as exc:
                self._status = "error"
                self._error = f"Не удалось запустить cloudflared: {exc}"
                return self.get_status()

            self._proc = proc
            t = threading.Thread(target=self._read_stderr, args=(proc,), daemon=True)
            self._reader_thread = t
            t.start()

        signaled = ready_event.wait(timeout=timeout_sec)
        if not signaled:
            promoted = False
            with self._lock:
                alive = self._proc is not None and self._proc.poll() is None
                if self._status == "starting" and alive and self._public_url:
                    # Fallback in case cloudflared log format changes
                    self._status = "ready"
                    self._error = None
                    promoted = True
                elif self._status == "starting":
                    self._error = "Таймаут ожидания публичной ссылки Cloudflare (попробуйте снова или используйте LAN-ссылку)"
                    self._status = "error"
            if not promoted:
                self.stop_tunnel()
            return self.get_status()

        return self.get_status()

    def stop_tunnel(self) -> dict[str, Any]:
        with self._lock:
            self._stopping = True
            proc = self._proc
            self._proc = None
            self._public_url = None
            self._status = "idle"
            self._error = None
            self._conn_registered = False
            self._ready_event.set()

        if proc is not None and proc.poll() is None:
            if os.name == "nt":
                try:
                    subprocess.run(
                        ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                        timeout=5,
                    )
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
            else:
                try:
                    proc.terminate()
                    proc.wait(timeout=3)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass

        # Give OS a moment to release pipes
        time.sleep(0.05)
        return self.get_status()


tunnel_service = TunnelService()
