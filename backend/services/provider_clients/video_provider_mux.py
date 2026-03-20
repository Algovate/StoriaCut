"""Model-based video provider router."""

from __future__ import annotations

from api_types import VideoCameraMotion
from services.provider_clients.provider_clients import VideoProviderClient


class VideoProviderMux:
    def __init__(
        self,
        *,
        volc_client: VideoProviderClient,
        yunwu_client: VideoProviderClient,
    ) -> None:
        self._volc_client = volc_client
        self._yunwu_client = yunwu_client

    def configure_yunwu_task_timeout_seconds(self, timeout_seconds: int) -> None:
        configure = getattr(self._yunwu_client, "configure_task_timeout_seconds", None)
        if callable(configure):
            configure(timeout_seconds)

    def supports_end_frame_constraint(self, *, model: str) -> bool:
        return self._client_for_model(model).supports_end_frame_constraint(model=model)

    def upload_file(self, *, api_key: str, file_path: str) -> str:
        # Keep backward compatibility: default uploads use volc behavior.
        return self._volc_client.upload_file(api_key=api_key, file_path=file_path)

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
        client = self._client_for_model(model)
        return client.generate_text_to_video(
            api_key=api_key,
            prompt=prompt,
            model=model,
            resolution=resolution,
            duration=duration,
            fps=fps,
            generate_audio=generate_audio,
            camera_motion=camera_motion,
            negative_prompt=negative_prompt,
            reference_image_uris=reference_image_uris,
        )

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
        client = self._client_for_model(model)
        return client.generate_image_to_video(
            api_key=api_key,
            prompt=prompt,
            image_uri=image_uri,
            end_image_uri=end_image_uri,
            model=model,
            resolution=resolution,
            duration=duration,
            fps=fps,
            generate_audio=generate_audio,
            camera_motion=camera_motion,
            negative_prompt=negative_prompt,
        )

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
        client = self._client_for_model(model)
        return client.generate_audio_to_video(
            api_key=api_key,
            prompt=prompt,
            audio_uri=audio_uri,
            image_uri=image_uri,
            model=model,
            resolution=resolution,
        )

    def _client_for_model(self, model: str) -> VideoProviderClient:
        provider = self._provider_for_model(model)
        if provider == "yunwu":
            return self._yunwu_client
        return self._volc_client

    @staticmethod
    def _provider_for_model(model: str) -> str:
        normalized = model.strip().lower()
        if normalized in {"grok", "grok-video-3", "grok-video-3-15s"}:
            return "yunwu"
        return "volcengine"
