from __future__ import annotations

import os
import re
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from database import get_tracks_missing_lufs, update_track_lufs
from services.ffmpeg_utils import find_ffmpeg
from ws_manager import broadcaster

_INTEGRATED_LUFS_RE = re.compile(
    r"Integrated loudness:\s*[\r\n]+\s*I:\s*(-?\d+(?:\.\d+)?)\s*LUFS",
    re.IGNORECASE,
)
_FALLBACK_I_LUFS_RE = re.compile(r"\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS", re.IGNORECASE)


def measure_integrated_lufs(file_path: str | None) -> float | None:
    """
    Measures Integrated Loudness (LUFS) via ffmpeg's ebur128 filter.
    Returns rounded LUFS value in [-70.0, 5.0] or None on failure/missing file.
    """
    if not file_path:
        return None
    target = Path(file_path)
    if not target.is_file():
        return None

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        return None

    cmd = [
        ffmpeg,
        "-hide_banner",
        "-nostats",
        "-i",
        str(target),
        "-af",
        "ebur128=framelog=quiet",
        "-f",
        "null",
        "-",
    ]
    creation_flags = 0
    if os.name == "nt":
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(
            subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0
        )
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=creation_flags,
            timeout=120,
        )
    except Exception:
        return None

    text = res.stderr.decode("utf-8", errors="ignore")
    match = _INTEGRATED_LUFS_RE.search(text)
    raw_val: str | None = match.group(1) if match else None
    if raw_val is None:
        all_matches = _FALLBACK_I_LUFS_RE.findall(text)
        if all_matches:
            raw_val = all_matches[-1]

    if raw_val is None:
        return None

    try:
        val = float(raw_val)
    except ValueError:
        return None

    if -70.0 <= val <= 5.0:
        return round(val, 2)
    return None


class LoudnessAnalyzer:
    """
    Single-worker background analyzer that fills missing LUFS values in SQLite
    and notifies the frontend via WebSocket as each track finishes.
    """

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sw-lufs")
        self._pending_ids: set[int] = set()
        self._lock = threading.Lock()
        self._shutdown = False

    def analyze_track(
        self,
        track_id: int,
        file_path: str,
        db_path: Path | None = None,
    ) -> float | None:
        try:
            lufs = measure_integrated_lufs(file_path)
            if lufs is not None:
                update_track_lufs(track_id, lufs, db_path=db_path)
                broadcaster.broadcast_threadsafe(
                    {
                        "type": "track_lufs_updated",
                        "track_id": int(track_id),
                        "lufs": lufs,
                    }
                )
            return lufs
        finally:
            with self._lock:
                self._pending_ids.discard(int(track_id))

    def schedule_missing_scan(self, db_path: Path | None = None) -> int:
        if self._shutdown:
            return 0
        try:
            rows = get_tracks_missing_lufs(db_path=db_path)
        except Exception:
            return 0

        scheduled = 0
        for row in rows:
            tid = int(row["id"])
            fpath = row.get("file_path")
            if not fpath or not Path(fpath).is_file():
                continue
            with self._lock:
                if self._shutdown or tid in self._pending_ids:
                    continue
                self._pending_ids.add(tid)
            try:
                self._executor.submit(self.analyze_track, tid, str(fpath), db_path)
                scheduled += 1
            except Exception:
                with self._lock:
                    self._pending_ids.discard(tid)
        return scheduled

    def shutdown(self) -> None:
        with self._lock:
            self._shutdown = True
            self._pending_ids.clear()
        self._executor.shutdown(wait=False, cancel_futures=True)


loudness_analyzer = LoudnessAnalyzer()
