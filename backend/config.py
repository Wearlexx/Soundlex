from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path
from typing import Any


def _default_user_data_dir() -> Path:
    env_dir = os.environ.get("SOUNDLEX_USER_DATA") or os.environ.get("SOUNDWAVE_USER_DATA")
    if env_dir:
        return Path(env_dir)
    if os.name == "nt":
        appdata = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(appdata) / "Soundlex"
    return Path.home() / ".soundlex"


def default_music_dir() -> Path:
    return Path.home() / "Music" / "Soundlex"


USER_DATA_DIR: Path = _default_user_data_dir()
COVERS_DIR: Path = USER_DATA_DIR / "covers"
SETTINGS_PATH: Path = USER_DATA_DIR / "settings.json"
DB_PATH: Path = Path(
    os.environ.get("SOUNDLEX_DB_PATH")
    or os.environ.get("SOUNDWAVE_DB_PATH")
    or str(USER_DATA_DIR / "soundlex.db")
)
DEFAULT_PORT: int = int(
    os.environ.get("SOUNDLEX_PORT") or os.environ.get("SOUNDWAVE_PORT") or "18473"
)

_settings_lock = threading.Lock()


def ensure_dirs(music_dir: str | None = None) -> None:
    USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    target_music = Path(music_dir) if music_dir else default_music_dir()
    try:
        target_music.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass


_SETTING_KEYS = ("music_dir", "proxy", "vk_token", "yandex_token")


def _defaults() -> dict[str, str]:
    return {
        "music_dir": str(default_music_dir()),
        "proxy": "",
        "vk_token": "",
        "yandex_token": "",
    }


def load_settings() -> dict[str, str]:
    ensure_dirs()
    with _settings_lock:
        data = _defaults()
        if SETTINGS_PATH.exists():
            try:
                loaded = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    for key in _SETTING_KEYS:
                        val = loaded.get(key)
                        if isinstance(val, (str, int)):
                            data[key] = str(val)
            except Exception:
                pass
        if not data["music_dir"].strip():
            data["music_dir"] = str(default_music_dir())
        ensure_dirs(data["music_dir"])
        return data


def _clean_yandex_token(raw: str) -> str:
    tok = raw.strip().strip('"').strip("'")
    if not tok:
        return ""
    m = re.search(r"access_token=([^&#\s]+)", tok, re.IGNORECASE)
    if m:
        tok = m.group(1).strip()
    tok = re.sub(r"^(?:oauth|bearer)\s+", "", tok, flags=re.IGNORECASE).strip()
    return tok.strip('"').strip("'")


def save_settings(updates: dict[str, Any]) -> dict[str, str]:
    current = load_settings()
    with _settings_lock:
        for key in _SETTING_KEYS:
            if key in updates and updates[key] is not None:
                val = str(updates[key]).strip()
                if key == "yandex_token":
                    val = _clean_yandex_token(val)
                current[key] = val
        if not current["music_dir"]:
            current["music_dir"] = str(default_music_dir())
        ensure_dirs(current["music_dir"])
        SETTINGS_PATH.write_text(
            json.dumps(current, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return current
