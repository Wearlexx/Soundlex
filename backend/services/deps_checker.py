from __future__ import annotations

import importlib.metadata
import importlib.util
import subprocess
import sys
import threading
from typing import Any, Callable

from services.ffmpeg_utils import find_ffmpeg

_install_lock = threading.Lock()

_PACKAGE_MAP: dict[str, str] = {
    "ffmpeg": "imageio-ffmpeg",
    "imageio-ffmpeg": "imageio-ffmpeg",
    "yt-dlp": "yt-dlp",
    "yt_dlp": "yt-dlp",
    "spotdl": "spotdl",
}


def _pkg_version(dist_name: str) -> str | None:
    try:
        return importlib.metadata.version(dist_name)
    except Exception:
        return None


def check_dependencies() -> dict[str, Any]:
    ffmpeg_path = find_ffmpeg()
    ffmpeg_info = {
        "name": "ffmpeg",
        "available": ffmpeg_path is not None,
        "version": _pkg_version("imageio-ffmpeg") if ffmpeg_path else None,
        "path": ffmpeg_path,
    }

    yt_spec = importlib.util.find_spec("yt_dlp")
    yt_info = {
        "name": "yt_dlp",
        "available": yt_spec is not None,
        "version": _pkg_version("yt-dlp") if yt_spec else None,
        "path": yt_spec.origin if yt_spec else None,
    }

    spotdl_spec = importlib.util.find_spec("spotdl")
    spotdl_info = {
        "name": "spotdl",
        "available": spotdl_spec is not None,
        "version": _pkg_version("spotdl") if spotdl_spec else None,
        "path": spotdl_spec.origin if spotdl_spec else None,
    }

    deps = {
        "ffmpeg": ffmpeg_info,
        "yt_dlp": yt_info,
        "spotdl": spotdl_info,
    }
    missing = [key for key, info in deps.items() if not info["available"]]
    return {
        "all_ok": len(missing) == 0,
        "missing": missing,
        "dependencies": deps,
    }


def install_dependencies(
    packages: list[str] | None = None,
    proxy: str | None = None,
    progress_cb: Callable[[str, str], None] | None = None,
) -> dict[str, Any]:
    """
    Installs missing (or requested) media dependencies into the active Python venv.
    Thread-safe via a lock to prevent concurrent pip invocations.
    """
    if not _install_lock.acquire(blocking=False):
        raise RuntimeError("Установка зависимостей уже выполняется")

    try:
        status = check_dependencies()
        requested = packages if packages else status["missing"] or ["ffmpeg", "yt_dlp", "spotdl"]

        pip_targets: list[str] = []
        for raw_name in requested:
            key = raw_name.strip().lower()
            mapped = _PACKAGE_MAP.get(key)
            if mapped and mapped not in pip_targets:
                pip_targets.append(mapped)

        if not pip_targets:
            return status

        if progress_cb:
            progress_cb("installing", f"Установка: {', '.join(pip_targets)}...")

        cmd = [sys.executable, "-m", "pip", "install", "--upgrade", *pip_targets]
        if proxy and proxy.strip():
            cmd.extend(["--proxy", proxy.strip()])

        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=300,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

        if res.returncode != 0:
            err = res.stderr.decode("utf-8", errors="ignore")[-400:].strip()
            raise RuntimeError(f"Ошибка установки зависимостей: {err or 'неизвестная ошибка pip'}")

        importlib.invalidate_caches()
        updated = check_dependencies()
        if progress_cb:
            progress_cb("done" if updated["all_ok"] else "partial", "Зависимости проверены")
        return updated
    finally:
        _install_lock.release()
