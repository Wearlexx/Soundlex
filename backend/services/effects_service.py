from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from mutagen import File as MutagenFile

from config import load_settings
from database import get_track, upsert_track
from services.ffmpeg_utils import embed_id3_tags, find_ffmpeg, get_audio_duration
from services.loudness_service import measure_integrated_lufs
from services.text_utils import sanitize_filename
from services.waveform_service import extract_waveform_json
from ws_manager import broadcaster


def get_input_sample_rate(file_path: str) -> int:
    try:
        audio = MutagenFile(file_path)
        if audio is not None and audio.info is not None and getattr(audio.info, "sample_rate", None):
            sr = int(audio.info.sample_rate)
            if 8000 <= sr <= 192000:
                return sr
    except Exception:
        pass
    return 44100


def build_effect_filter(input_sample_rate: int, speed: float, reverb: float) -> str:
    safe_sr = input_sample_rate if 8000 <= input_sample_rate <= 192000 else 44100
    safe_speed = max(0.7, min(1.4, float(speed)))
    safe_reverb = max(0.0, min(80.0, float(reverb)))

    new_rate = max(8000, int(round(safe_sr * safe_speed)))
    filters = [f"asetrate={new_rate}", "aresample=44100"]

    if safe_reverb > 0.5:
        wet = min(0.80, safe_reverb / 100.0)
        in_gain = round(max(0.65, 1.0 - wet * 0.30), 3)
        out_gain = 0.85
        # Prime-spaced echo taps for smooth, non-metallic atmospheric reverb tail
        d1 = round(min(0.60, 0.48 * wet + 0.05), 3)
        d2 = round(min(0.48, 0.36 * wet + 0.03), 3)
        d3 = round(min(0.36, 0.25 * wet + 0.02), 3)
        d4 = round(min(0.24, 0.16 * wet + 0.01), 3)
        filters.append(
            f"aecho={in_gain}:{out_gain}:61|113|197|331:{d1}|{d2}|{d3}|{d4}"
        )

    filters.append("alimiter=limit=0.95:attack=5:release=50")
    return ",".join(filters)


def derive_effect_suffix(speed: float, reverb: float, preset: str | None = None) -> str:
    safe_speed = round(max(0.7, min(1.4, float(speed))), 2)
    safe_reverb = round(max(0.0, min(80.0, float(reverb))))

    if preset == "slowed" or (abs(safe_speed - 0.85) < 0.01 and abs(safe_reverb - 35) <= 1):
        return "Slowed + Reverb"
    if preset == "nightcore" or (abs(safe_speed - 1.22) < 0.01 and abs(safe_reverb - 5) <= 1):
        return "Nightcore"
    if preset == "normal" or (abs(safe_speed - 1.0) < 0.01 and safe_reverb == 0):
        return "Original"
    if safe_speed < 0.99 and safe_reverb >= 10:
        return f"Slowed {safe_speed:.2f}x + Reverb"
    if safe_speed < 0.99:
        return f"Slowed {safe_speed:.2f}x"
    if safe_speed > 1.01 and safe_reverb >= 15:
        return f"Nightcore {safe_speed:.2f}x + Reverb"
    if safe_speed > 1.01:
        return f"Nightcore {safe_speed:.2f}x"
    if safe_reverb > 0:
        return f"Reverb {safe_reverb}%"
    return f"Custom {safe_speed:.2f}x"


def _unique_output_path(directory: Path, base_name: str) -> Path:
    stem = sanitize_filename(base_name, max_len=140)
    candidate = directory / f"{stem}.mp3"
    idx = 2
    while candidate.exists():
        candidate = directory / f"{stem} ({idx}).mp3"
        idx += 1
    return candidate


def render_track_effect(
    track_id: int,
    speed: float,
    reverb: float,
    preset: str | None = None,
    db_path: Path | None = None,
    output_dir: str | None = None,
) -> dict[str, Any]:
    track = get_track(int(track_id), db_path=db_path)
    if not track:
        raise FileNotFoundError(f"Трек с id={track_id} не найден в базе")

    src_path_str = track.get("file_path")
    if not src_path_str or not Path(src_path_str).exists():
        raise FileNotFoundError("Исходный аудиофайл трека не найден на диске")

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg не найден. Установите зависимости в настройках.")

    music_dir = Path(output_dir or load_settings()["music_dir"])
    music_dir.mkdir(parents=True, exist_ok=True)

    suffix = derive_effect_suffix(speed, reverb, preset)
    new_title = f"{track['title']} ({suffix})"
    out_path = _unique_output_path(music_dir, new_title)

    input_sr = get_input_sample_rate(src_path_str)
    af_filter = build_effect_filter(input_sr, speed, reverb)

    cmd = [
        ffmpeg,
        "-y",
        "-i",
        src_path_str,
        "-vn",
        "-af",
        af_filter,
        "-ar",
        "44100",
        "-ac",
        "2",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "320k",
        str(out_path),
    ]
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if res.returncode != 0:
        err = res.stderr.decode("utf-8", errors="ignore")[-400:]
        raise RuntimeError(f"Ошибка рендеринга ffmpeg: {err}")

    embed_id3_tags(
        str(out_path),
        title=new_title,
        artist=track.get("artist") or "Unknown Artist",
        album=track.get("album") or "Soundlex",
        cover_path=track.get("cover_path"),
    )

    duration = get_audio_duration(str(out_path))
    measured_lufs = measure_integrated_lufs(str(out_path))
    waveform_json = extract_waveform_json(str(out_path))
    saved = upsert_track(
        title=new_title,
        artist=track.get("artist") or "Unknown Artist",
        album=track.get("album") or "Soundlex",
        duration=duration,
        file_path=str(out_path),
        cover_path=track.get("cover_path"),
        public_cover_url=track.get("public_cover_url"),
        source_url=track.get("source_url"),
        lufs=measured_lufs,
        waveform_json=waveform_json,
        db_path=db_path,
    )

    broadcaster.broadcast_threadsafe(
        {
            "type": "track_imported",
            "track_id": saved["id"],
            "playlist_id": None,
        }
    )

    return {
        "track": saved,
        "file_path": str(out_path),
        "title": new_title,
        "suffix": suffix,
    }
