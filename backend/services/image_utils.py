from __future__ import annotations

import hashlib
from io import BytesIO
from pathlib import Path

import httpx
from PIL import Image


def _process_pil_image(img: Image.Image, crop_square: bool, max_size: int = 1000) -> Image.Image:
    rgb = img.convert("RGB")
    w, h = rgb.size
    if crop_square and w != h:
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        rgb = rgb.crop((left, top, left + side, top + side))

    if max(rgb.size) > max_size:
        rgb.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
    return rgb


def crop_local_image_to_square(
    image_path: str,
    out_path: str,
    max_size: int = 1000,
) -> str:
    src = Path(image_path)
    dst = Path(out_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as img:
        processed = _process_pil_image(img, crop_square=True, max_size=max_size)
        processed.save(dst, format="JPEG", quality=92, optimize=True)
    return str(dst)


def save_cover_bytes(
    data: bytes,
    cache_key: str,
    covers_dir: str,
    crop_square: bool = False,
    max_size: int = 1000,
) -> str:
    out_dir = Path(covers_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(cache_key.encode("utf-8", errors="ignore")).hexdigest()[:16]
    dst = out_dir / f"{digest}.jpg"
    with Image.open(BytesIO(data)) as img:
        processed = _process_pil_image(img, crop_square=crop_square, max_size=max_size)
        processed.save(dst, format="JPEG", quality=92, optimize=True)
    return str(dst)


def download_and_process_cover(
    url: str | None,
    cache_key: str,
    covers_dir: str,
    crop_square: bool = False,
    proxy: str | None = None,
) -> str | None:
    if not url or not url.strip():
        return None
    try:
        client_kwargs: dict = {
            "timeout": 15.0,
            "follow_redirects": True,
            "headers": {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
        }
        if proxy and proxy.strip():
            client_kwargs["proxy"] = proxy.strip()

        with httpx.Client(**client_kwargs) as client:
            resp = client.get(url.strip())
            resp.raise_for_status()
            return save_cover_bytes(
                resp.content,
                cache_key=cache_key,
                covers_dir=covers_dir,
                crop_square=crop_square,
            )
    except Exception:
        return None
