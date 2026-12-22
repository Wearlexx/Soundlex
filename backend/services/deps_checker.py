from __future__ import annotations

import importlib.metadata
import importlib.util
import subprocess
import sys
import threading
import time
from typing import Any, Callable

from services.ffmpeg_utils import find_ffmpeg

_install_lock = threading.Lock()
_cache_lock = threading.Lock()
_cached_deps: dict[str, Any] | None = None
_cached_deps_ts: float = 0.0
_CACHE_TTL_SEC = 60.0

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


def check_dependencies(force: bool = False) -> dict[str, Any]:
    global _cached_deps, _cached_deps_ts
    now = time.monotonic()
    if not force:
        with _cache_lock:
            if _cached_deps is not None and (now - _cached_deps_ts) < _CACHE_TTL_SEC:
                return {
                    "all_ok": _cached_deps["all_ok"],
                    "missing": list(_cached_deps["missing"]),
                    "dependencies": {
                        k: dict(v) for k, v in _cached_deps["dependencies"].items()
                    },
                }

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
    result = {
        "all_ok": len(missing) == 0,
        "missing": missing,
        "dependencies": deps,
    }
    with _cache_lock:
        _cached_deps = result
        _cached_deps_ts = now
    return {
        "all_ok": result["all_ok"],
        "missing": list(result["missing"]),
        "dependencies": {k: dict(v) for k, v in result["dependencies"].items()},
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
        with _cache_lock:
            _cached_deps = None
            _cached_deps_ts = 0.0
        updated = check_dependencies(force=True)
        if progress_cb:
            progress_cb("done" if updated["all_ok"] else "partial", "Зависимости проверены")
        return updated
    finally:
        _install_lock.release()
