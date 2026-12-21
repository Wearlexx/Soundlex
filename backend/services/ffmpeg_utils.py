from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from mutagen import File as MutagenFile
from mutagen.id3 import APIC, ID3, ID3NoHeaderError, TALB, TIT2, TPE1
from mutagen.mp3 import MP3


def find_ffmpeg() -> str | None:
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return None


def convert_to_mp3_320(input_path: str, output_path: str) -> str:
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg не найден. Установите ffmpeg или пакет imageio-ffmpeg.")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        ffmpeg,
        "-y",
        "-i",
        input_path,
        "-vn",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "320k",
        str(out),
    ]
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if res.returncode != 0:
        err = res.stderr.decode("utf-8", errors="ignore")[-400:]
        raise RuntimeError(f"Ошибка конвертации ffmpeg: {err}")
    return str(out)


def get_audio_duration(file_path: str) -> float:
    try:
        mp3 = MP3(file_path)
        if mp3.info and mp3.info.length:
            return float(mp3.info.length)
    except Exception:
        pass
    try:
        audio = MutagenFile(file_path)
        if audio and audio.info and getattr(audio.info, "length", None):
            return float(audio.info.length)
    except Exception:
        pass
    return 0.0


def embed_id3_tags(
    mp3_path: str,
    title: str,
    artist: str,
    album: str = "LocalWave",
    cover_path: str | None = None,
) -> None:
    try:
        tags = ID3(mp3_path)
    except ID3NoHeaderError:
        tags = ID3()

    tags.delall("TIT2")
    tags.delall("TPE1")
    tags.delall("TALB")
    tags.add(TIT2(encoding=3, text=[title or "Untitled"]))
    tags.add(TPE1(encoding=3, text=[artist or "Unknown Artist"]))
    tags.add(TALB(encoding=3, text=[album or "LocalWave"]))

    if cover_path and Path(cover_path).exists():
        raw = Path(cover_path).read_bytes()
        mime = "image/png" if cover_path.lower().endswith(".png") else "image/jpeg"
        tags.delall("APIC")
        tags.add(
            APIC(
                encoding=3,
                mime=mime,
                type=3,  # Front Cover
                desc="Cover",
                data=raw,
            )
        )

    tags.save(mp3_path, v2_version=3)
