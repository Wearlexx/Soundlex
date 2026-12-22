from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

PlatformType = Literal[
    "youtube",
    "youtube_music",
    "soundcloud",
    "spotify",
    "apple_music",
    "vk",
    "telegram",
]

ItemStatus = Literal[
    "queued",
    "inspecting",
    "downloading",
    "converting",
    "done",
    "skipped",
    "error",
]


class SettingsModel(BaseModel):
    music_dir: str
    proxy: str = ""
    vk_token: str = ""
    telegram_api_id: str = ""
    telegram_api_hash: str = ""


class SettingsUpdate(BaseModel):
    music_dir: str | None = None
    proxy: str | None = None
    vk_token: str | None = None
    telegram_api_id: str | None = None
    telegram_api_hash: str | None = None


class ImportRequest(BaseModel):
    url: str = Field(..., min_length=1)
    limit: int | None = Field(default=None, ge=1, le=5000)


class TelegramSendCodeRequest(BaseModel):
    api_id: str = Field(..., min_length=1)
    api_hash: str = Field(..., min_length=1)
    phone: str = Field(..., min_length=5)


class TelegramVerifyRequest(BaseModel):
    phone: str = Field(..., min_length=5)
    code: str = Field(..., min_length=1)
    phone_code_hash: str = Field(..., min_length=1)
    password: str | None = None


class TelegramUserInfo(BaseModel):
    id: int
    first_name: str = ""
    last_name: str = ""
    username: str | None = None
    phone: str | None = None


class TelegramStatusResponse(BaseModel):
    telethon_available: bool
    has_credentials: bool
    authorized: bool
    user: TelegramUserInfo | None = None


class QueueItemModel(BaseModel):
    id: str
    url: str
    platform: PlatformType
    title: str
    artist: str = ""
    playlist_id: int | None = None
    playlist_name: str | None = None
    position: int | None = None
    status: ItemStatus = "queued"
    stage: str = "В очереди..."
    progress: float = 0.0
    error: str | None = None
    track_id: int | None = None


class ImportResponse(BaseModel):
    kind: Literal["track", "playlist"]
    platform: PlatformType
    playlist_id: int | None = None
    playlist_name: str | None = None
    total_tracks: int
    skipped_tracks: int = 0
    queued_items: list[QueueItemModel]


class DependencyInfo(BaseModel):
    name: str
    available: bool
    version: str | None = None
    path: str | None = None


class DependenciesStatus(BaseModel):
    all_ok: bool
    missing: list[str]
    dependencies: dict[str, DependencyInfo]


class InstallDepsRequest(BaseModel):
    packages: list[str] | None = None


class HealthResponse(BaseModel):
    status: str = "ok"
    port: int
    db_path: str
    music_dir: str
    ffmpeg_available: bool
    ffmpeg_path: str | None = None
    missing_dependencies: list[str] = Field(default_factory=list)
    dependencies: dict[str, DependencyInfo] = Field(default_factory=dict)


EffectPresetType = Literal["normal", "slowed", "nightcore", "custom"]


class RenderEffectRequest(BaseModel):
    track_id: int
    speed: float = Field(default=1.0, ge=0.7, le=1.4)
    reverb: float = Field(default=0.0, ge=0.0, le=80.0)
    preset: EffectPresetType | None = None


class RenderEffectResponse(BaseModel):
    track: dict
    file_path: str
    title: str
    suffix: str


class SyncPlaylistResponse(BaseModel):
    playlist_id: int
    playlist_name: str
    added_count: int
    failed_count: int
    total_remote: int
    last_synced_at: str
