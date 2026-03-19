"""Legacy video provider API client protocol."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from api_types import VideoCameraMotion


@dataclass(frozen=True)
class VideoProviderRetakeResult:
    video_bytes: bytes | None
    result_payload: dict[str, Any] | None


class VideoProviderClientError(RuntimeError):
    def __init__(self, status_code: int, detail: str, stage: str | None = None) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.stage = stage


class VideoProviderAPIClient(Protocol):
    def upload_file(
        self,
        *,
        api_key: str,
        file_path: str,
    ) -> str:
        ...

    def generate_text_to_video(
        self,
        *,
        api_key: str,
        prompt: str,
        model: str,
        resolution: str,
        duration: float,
        fps: float,
        generate_audio: bool,
        camera_motion: VideoCameraMotion = "none",
        negative_prompt: str = "",
        reference_image_uris: list[str] | None = None,
    ) -> bytes:
        ...

    def generate_image_to_video(
        self,
        *,
        api_key: str,
        prompt: str,
        image_uri: str,
        end_image_uri: str | None,
        model: str,
        resolution: str,
        duration: float,
        fps: float,
        generate_audio: bool,
        camera_motion: VideoCameraMotion = "none",
        negative_prompt: str = "",
    ) -> bytes:
        ...

    def generate_audio_to_video(
        self,
        *,
        api_key: str,
        prompt: str,
        audio_uri: str,
        image_uri: str | None,
        model: str,
        resolution: str,
    ) -> bytes:
        ...

    def retake(
        self,
        *,
        api_key: str,
        video_path: str,
        start_time: float,
        duration: float,
        prompt: str,
        mode: str,
    ) -> VideoProviderRetakeResult:
        ...
