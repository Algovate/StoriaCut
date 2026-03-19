"""Provider-agnostic cloud generation client protocols."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from api_types import VideoCameraMotion


@dataclass(frozen=True)
class RetakeResult:
    video_bytes: bytes | None
    result_payload: dict[str, Any] | None


class VideoProviderClient(Protocol):
    def supports_end_frame_constraint(self, *, model: str) -> bool:
        ...

    def upload_file(self, *, api_key: str, file_path: str) -> str:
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


class ImageProviderClient(Protocol):
    def generate_text_to_image(
        self,
        *,
        api_key: str,
        model_id: str,
        prompt: str,
        negative_prompt: str = "",
        width: int,
        height: int,
        seed: int,
        num_inference_steps: int,
        reference_image_uris: list[str] | None = None,
    ) -> bytes:
        ...


class TextEncodingClient(Protocol):
    def encode_prompt(self, *, api_key: str, prompt: str, model_id: str, enhance_prompt: bool) -> bytes:
        ...


class RetakeClient(Protocol):
    def retake(
        self,
        *,
        api_key: str,
        video_path: str,
        start_time: float,
        duration: float,
        prompt: str,
        mode: str,
    ) -> RetakeResult:
        ...
