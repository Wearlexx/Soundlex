from __future__ import annotations

import hashlib
import os
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

import httpx

from config import USER_DATA_DIR
from database import get_track
from services.ffmpeg_utils import find_ffmpeg

MODEL_FILENAME = "UVR-MDX-NET-Inst_HQ_3.onnx"
MODEL_URLS = (
    "https://2-26-80-220.sslip.io/api/models/uvr-inst-hq3",
    "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_3.onnx",
)
MODELS_DIR = USER_DATA_DIR / "models"
KARAOKE_CACHE_DIR = USER_DATA_DIR / "karaoke_cache"
MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB

_SAMPLE_RATE = 44100
_N_FFT = 6144
_HOP_LENGTH = 1024
_DIM_F = 3072
_DIM_T = 256
_COMPENSATE = 1.035

_SESSION_LOCK = threading.Lock()
_SEPARATE_LOCK = threading.Lock()
_MODEL_DOWNLOAD_LOCK = threading.Lock()
_ORT_SESSION: Any = None


def _ensure_dirs() -> None:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    KARAOKE_CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _prune_cache() -> None:
    try:
        if not KARAOKE_CACHE_DIR.exists():
            return
        files = [p for p in KARAOKE_CACHE_DIR.glob("*.mp3") if p.is_file()]
        total = sum(p.stat().st_size for p in files)
        if total <= MAX_CACHE_BYTES:
            return
        files.sort(key=lambda p: p.stat().st_atime)
        for p in files:
            if total <= MAX_CACHE_BYTES * 0.8:
                break
            try:
                sz = p.stat().st_size
                p.unlink(missing_ok=True)
                total -= sz
            except Exception:
                pass
    except Exception:
        pass


def get_model_path() -> Path:
    _ensure_dirs()
    return MODELS_DIR / MODEL_FILENAME


def is_model_downloaded() -> bool:
    p = get_model_path()
    return p.exists() and p.stat().st_size > 20_000_000


def ensure_model_downloaded() -> Path:
    target = get_model_path()
    if is_model_downloaded():
        return target
    with _MODEL_DOWNLOAD_LOCK:
        if is_model_downloaded():
            return target
        tmp_path = target.with_suffix(".onnx.part")
        last_err: Exception | None = None
        for url in MODEL_URLS:
            try:
                with httpx.Client(
                    follow_redirects=True,
                    timeout=httpx.Timeout(180.0, connect=20.0),
                ) as client:
                    with client.stream("GET", url) as resp:
                        resp.raise_for_status()
                        with open(tmp_path, "wb") as f:
                            for chunk in resp.iter_bytes(chunk_size=262144):
                                if chunk:
                                    f.write(chunk)
                if tmp_path.exists() and tmp_path.stat().st_size > 20_000_000:
                    tmp_path.replace(target)
                    return target
                tmp_path.unlink(missing_ok=True)
            except Exception as exc:
                last_err = exc
                tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"Не удалось скачать AI-модель караоке: {last_err}")


def _get_session() -> Any:
    global _ORT_SESSION
    with _SESSION_LOCK:
        if _ORT_SESSION is not None:
            return _ORT_SESSION
        import onnxruntime as ort

        model_path = ensure_model_downloaded()
        so = ort.SessionOptions()
        so.intra_op_num_threads = max(1, min(6, (os.cpu_count() or 2)))
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        _ORT_SESSION = ort.InferenceSession(
            str(model_path),
            sess_options=so,
            providers=["CPUExecutionProvider"],
        )
        return _ORT_SESSION


def _decode_audio_to_stereo_f32(input_path: str) -> Any:
    import numpy as np

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("FFmpeg не найден")
    cmd = [
        ffmpeg,
        "-nostdin",
        "-v",
        "error",
        "-i",
        input_path,
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        "2",
        "-ar",
        str(_SAMPLE_RATE),
        "-",
    ]
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(cmd, capture_output=True, creationflags=creationflags)
    if proc.returncode != 0 or not proc.stdout:
        raise RuntimeError("Не удалось декодировать аудиофайл для караоке")
    raw = np.frombuffer(proc.stdout, dtype=np.float32)
    frames = raw.size // 2
    if frames < _N_FFT:
        raise RuntimeError("Аудиофайл слишком короткий")
    return raw[: frames * 2].reshape(frames, 2).T.copy()  # (2, samples)


def _encode_stereo_f32_to_mp3(audio: Any, out_path: Path) -> None:
    import numpy as np

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("FFmpeg не найден")
    clipped = np.clip(audio.T, -1.0, 1.0).astype(np.float32, copy=False)
    tmp_out = out_path.with_suffix(".mp3.tmp")
    cmd = [
        ffmpeg,
        "-y",
        "-nostdin",
        "-v",
        "error",
        "-f",
        "f32le",
        "-ar",
        str(_SAMPLE_RATE),
        "-ac",
        "2",
        "-i",
        "-",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "256k",
        str(tmp_out),
    ]
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        cmd,
        input=clipped.tobytes(),
        capture_output=True,
        creationflags=creationflags,
    )
    if proc.returncode != 0 or not tmp_out.exists() or tmp_out.stat().st_size < 1024:
        tmp_out.unlink(missing_ok=True)
        raise RuntimeError("Не удалось сохранить AI-минус в MP3")
    tmp_out.replace(out_path)


def _stft_mdx(wave: Any, n_fft: int, hop: int, dim_f: int, window: Any) -> Any:
    """Stereo STFT shaped for UVR MDX-Net: returns (4, dim_f, T) float32."""
    import numpy as np

    # Pad with reflect by n_fft//2 on each side
    pad = n_fft // 2
    padded = np.pad(wave, ((0, 0), (pad, pad)), mode="reflect")
    total_len = padded.shape[1]
    n_frames = 1 + (total_len - n_fft) // hop
    # Strided framing (zero copy)
    s0, s1 = padded.strides
    frames = np.lib.stride_tricks.as_strided(
        padded,
        shape=(2, n_frames, n_fft),
        strides=(s0, s1 * hop, s1),
    )
    windowed = frames * window[None, None, :]
    spec = np.fft.rfft(windowed, axis=2)[:, :, :dim_f]  # (2, T, dim_f)
    spec = spec.transpose(0, 2, 1)  # (2, dim_f, T)
    out = np.empty((4, dim_f, n_frames), dtype=np.float32)
    out[0] = spec[0].real
    out[1] = spec[0].imag
    out[2] = spec[1].real
    out[3] = spec[1].imag
    return out


def _istft_mdx(spec_4ch: Any, n_fft: int, hop: int, dim_f: int, window: Any, target_len: int) -> Any:
    """Inverse STFT from (4, dim_f, T) float32 back to (2, target_len) float32."""
    import numpy as np

    n_bins = n_fft // 2 + 1
    n_frames = spec_4ch.shape[2]
    full = np.zeros((2, n_bins, n_frames), dtype=np.complex64)
    full[0, :dim_f, :] = spec_4ch[0] + 1j * spec_4ch[1]
    full[1, :dim_f, :] = spec_4ch[2] + 1j * spec_4ch[3]
    full = full.transpose(0, 2, 1)  # (2, T, n_bins)
    frames = np.fft.irfft(full, n=n_fft, axis=2).astype(np.float32) * window[None, None, :]

    out_len = n_fft + hop * (n_frames - 1)
    y = np.zeros((2, out_len), dtype=np.float32)
    w_sum = np.zeros(out_len, dtype=np.float32)
    w_sq = (window * window).astype(np.float32)
    for t in range(n_frames):
        pos = t * hop
        y[:, pos : pos + n_fft] += frames[:, t, :]
        w_sum[pos : pos + n_fft] += w_sq
    nz = w_sum > 1e-8
    y[:, nz] /= w_sum[None, nz]
    pad = n_fft // 2
    end = min(out_len, pad + target_len)
    res = y[:, pad:end]
    if res.shape[1] < target_len:
        res = np.pad(res, ((0, 0), (0, target_len - res.shape[1])))
    return res


def _run_mdx_separation(mix: Any) -> Any:
    """Run UVR-MDX-NET-Inst_HQ_3.onnx on (2, samples) float32 -> instrumental (2, samples)."""
    import numpy as np

    sess = _get_session()
    inp = sess.get_inputs()[0]
    inp_name = inp.name
    shape = inp.shape  # e.g. [batch, 4, dim_f, dim_t]
    dim_f = int(shape[2]) if isinstance(shape[2], int) else _DIM_F
    dim_t = int(shape[3]) if isinstance(shape[3], int) else _DIM_T

    n_fft = _N_FFT
    hop = _HOP_LENGTH
    chunk_size = hop * (dim_t - 1)
    trim = n_fft // 2
    gen_size = chunk_size - 2 * trim
    if gen_size <= 0:
        gen_size = chunk_size // 2

    window = np.hanning(n_fft).astype(np.float32)
    n_samples = mix.shape[1]
    pad_tail = gen_size - (n_samples % gen_size) if (n_samples % gen_size) != 0 else 0
    padded_mix = np.pad(mix, ((0, 0), (trim, trim + pad_tail)), mode="constant")

    chunks_out = []
    for start in range(0, padded_mix.shape[1] - chunk_size + 1, gen_size):
        chunk = padded_mix[:, start : start + chunk_size]
        spec = _stft_mdx(chunk, n_fft, hop, dim_f, window)
        # Ensure exact dim_t frame count
        if spec.shape[2] < dim_t:
            spec = np.pad(spec, ((0, 0), (0, 0), (0, dim_t - spec.shape[2])))
        elif spec.shape[2] > dim_t:
            spec = spec[:, :, :dim_t]
        pred = sess.run(None, {inp_name: spec[None, :, :, :]})[0][0]
        # Inst_HQ_3 predicts instrumental directly
        wave_out = _istft_mdx(pred, n_fft, hop, dim_f, window, chunk_size)
        chunks_out.append(wave_out[:, trim : trim + gen_size])

    if not chunks_out:
        return mix
    out_wave = np.concatenate(chunks_out, axis=1)[:, :n_samples] * _COMPENSATE
    # Soft normalize if peaks exceed 1.0
    peak = float(np.max(np.abs(out_wave))) if out_wave.size else 0.0
    if peak > 0.99:
        out_wave = out_wave * (0.98 / peak)
    return out_wave.astype(np.float32, copy=False)


def get_cached_karaoke_path(cache_key: str) -> Path | None:
    clean = "".join(c for c in (cache_key or "") if c.isalnum() or c in "-_")
    if not clean:
        return None
    p = KARAOKE_CACHE_DIR / f"{clean}.mp3"
    if p.exists() and p.stat().st_size > 2048:
        return p
    return None


def separate_instrumental(
    *,
    track_id: int | None = None,
    audio_url: str | None = None,
    title: str = "",
    artist: str = "",
) -> dict[str, Any]:
    _ensure_dirs()
    _prune_cache()

    input_path: str | None = None
    tmp_input: Path | None = None
    key_seed = ""

    if track_id is not None and int(track_id) > 0:
        row = get_track(int(track_id))
        if row and row.get("file_path") and Path(str(row["file_path"])).exists():
            input_path = str(row["file_path"])
            st = Path(input_path).stat()
            key_seed = f"local:{track_id}:{st.st_size}:{st.st_mtime_ns}"

    if not input_path:
        clean_url = (audio_url or "").strip()
        if clean_url.startswith(("http://", "https://")):
            key_seed = f"url:{artist.lower()}|{title.lower()}|{clean_url.split('?', 1)[0]}"
        else:
            raise RuntimeError("Не найден аудиофайл для AI-разделения")

    cache_key = hashlib.sha256(key_seed.encode("utf-8", errors="ignore")).hexdigest()[:24]
    out_file = KARAOKE_CACHE_DIR / f"{cache_key}.mp3"
    if out_file.exists() and out_file.stat().st_size > 2048:
        try:
            os.utime(out_file, None)
        except Exception:
            pass
        return {"cache_key": cache_key, "file_path": str(out_file), "cached": True}

    with _SEPARATE_LOCK:
        # Re-check cache after acquiring lock
        if out_file.exists() and out_file.stat().st_size > 2048:
            return {"cache_key": cache_key, "file_path": str(out_file), "cached": True}

        if not input_path:
            # Download online audio stream to temp file
            fd, tmp_name = tempfile.mkstemp(prefix="sx_ai_", suffix=".audio")
            os.close(fd)
            tmp_input = Path(tmp_name)
            with httpx.Client(
                follow_redirects=True,
                timeout=httpx.Timeout(60.0, connect=15.0),
            ) as client:
                with client.stream("GET", (audio_url or "").strip()) as resp:
                    resp.raise_for_status()
                    with open(tmp_input, "wb") as f:
                        for chunk in resp.iter_bytes(chunk_size=131072):
                            if chunk:
                                f.write(chunk)
            input_path = str(tmp_input)

        try:
            t0 = time.time()
            mix = _decode_audio_to_stereo_f32(input_path)
            inst = _run_mdx_separation(mix)
            _encode_stereo_f32_to_mp3(inst, out_file)
            elapsed = round(time.time() - t0, 1)
            return {
                "cache_key": cache_key,
                "file_path": str(out_file),
                "cached": False,
                "elapsed_sec": elapsed,
            }
        finally:
            if tmp_input is not None:
                tmp_input.unlink(missing_ok=True)
