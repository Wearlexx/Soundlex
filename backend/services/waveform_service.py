from __future__ import annotations

import array
import json
import math
import os
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from database import get_tracks_missing_waveform, update_track_waveform
from services.ffmpeg_utils import find_ffmpeg
from ws_manager import broadcaster


def extract_waveform_peaks(
    file_path: str | None,
    num_bars: int = 100,
    timeout: int = 45,
) -> list[float] | None:
    """
    Extracts `num_bars` normalized amplitude peaks (0.1..1.0) from an audio file
    by decoding to mono 4kHz signed 16-bit PCM via ffmpeg.
    """
    if not file_path or num_bars <= 0:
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
        "-ac",
        "1",
        "-ar",
        "4000",
        "-f",
        "s16le",
        "pipe:1",
    ]
    creation_flags = 0
    if os.name == "nt":
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(
            subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0
        )
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=creation_flags,
            timeout=timeout,
        )
    except Exception:
        return None

    raw = res.stdout or b""
    usable_len = len(raw) - (len(raw) % 2)
    if usable_len < 2:
        return None

    samples = array.array("h")
    samples.frombytes(raw[:usable_len])
    if sys.byteorder == "big":
        samples.byteswap()

    total = len(samples)
    if total == 0:
        return None

    raw_energies: list[float] = []
    if total < num_bars:
        for i in range(num_bars):
            idx = min(total - 1, int(i * total / num_bars))
            val = abs(samples[idx]) / 32768.0
            raw_energies.append(val)
    else:
        for i in range(num_bars):
            start = (i * total) // num_bars
            end = ((i + 1) * total) // num_bars
            if end <= start:
                end = min(total, start + 1)
            bucket = samples[start:end]
            count = len(bucket)
            sum_sq = 0.0
            peak = 0
            for s in bucket:
                a = -s if s < 0 else s
                if a > peak:
                    peak = a
                sum_sq += a * a
            rms = math.sqrt(sum_sq / count) / 32768.0
            peak_norm = peak / 32768.0
            raw_energies.append(0.65 * rms + 0.35 * peak_norm)

    sorted_vals = sorted(raw_energies)
    p98_idx = min(len(sorted_vals) - 1, int(len(sorted_vals) * 0.98))
    ref = sorted_vals[p98_idx]
    if ref < 1e-4:
        ref = max(sorted_vals[-1], 1e-4)

    peaks: list[float] = []
    for e in raw_energies:
        norm = max(0.0, min(1.0, e / ref))
        curved = norm**0.78
        mapped = 0.10 + 0.90 * curved
        peaks.append(round(mapped, 3))
    return peaks


def extract_waveform_json(
    file_path: str | None,
    num_bars: int = 100,
    timeout: int = 45,
) -> str | None:
    peaks = extract_waveform_peaks(file_path, num_bars=num_bars, timeout=timeout)
    if not peaks:
        return None
    return json.dumps(peaks, separators=(",", ":"))


class WaveformAnalyzer:
    """
    Single-worker background analyzer that computes waveform peaks for tracks
    missing waveform_json in SQLite and pushes updates over WebSocket.
    """

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sw-wave")
        self._pending_ids: set[int] = set()
        self._lock = threading.Lock()
        self._shutdown = False

    def analyze_track(
        self,
        track_id: int,
        file_path: str,
        db_path: Path | None = None,
    ) -> str | None:
        try:
            wf_json = extract_waveform_json(file_path)
            if wf_json is not None:
                update_track_waveform(track_id, wf_json, db_path=db_path)
                broadcaster.broadcast_threadsafe(
                    {
                        "type": "track_waveform_updated",
                        "track_id": int(track_id),
                        "waveform_json": wf_json,
                    }
                )
            return wf_json
        finally:
            with self._lock:
                self._pending_ids.discard(int(track_id))

    def schedule_missing_scan(self, db_path: Path | None = None) -> int:
        if self._shutdown:
            return 0
        try:
            rows = get_tracks_missing_waveform(db_path=db_path)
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


waveform_analyzer = WaveformAnalyzer()
