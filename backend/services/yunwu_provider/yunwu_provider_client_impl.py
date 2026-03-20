"""Yunwu cloud provider client implementation."""

from __future__ import annotations

import base64
import mimetypes
import time
from pathlib import Path
from typing import Any, cast

from api_types import VideoCameraMotion
from services.http_client.http_client import HTTPClient

DEFAULT_YUNWU_API_BASE_URL = "https://yunwu.ai"
DEFAULT_VIDEO_CREATE_ENDPOINT = "/v1/video/create"
DEFAULT_VIDEO_QUERY_ENDPOINT = "/v1/video/query"


class YunwuProviderClientImpl:
    def __init__(
        self,
        http: HTTPClient,
        *,
        yunwu_api_base_url: str = DEFAULT_YUNWU_API_BASE_URL,
    ) -> None:
        self._http = http
        self._base_url = yunwu_api_base_url.rstrip("/")
        self._task_timeout_seconds = 900

    def configure_task_timeout_seconds(self, timeout_seconds: int) -> None:
        # Keep runtime-configured values in a safe, bounded range.
        self._task_timeout_seconds = max(300, min(1800, int(timeout_seconds)))

    def supports_end_frame_constraint(self, *, model: str) -> bool:
        del model
        return False

    def upload_file(self, *, api_key: str, file_path: str) -> str:
        del api_key
        return type(self)._coerce_media_input_url(file_path)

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
        del fps
        del generate_audio
        del camera_motion
        del negative_prompt
        return self._submit_task(
            api_key=api_key,
            prompt=prompt,
            model=model,
            resolution=resolution,
            duration=duration,
            image_uri=None,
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
        del end_image_uri
        del fps
        del generate_audio
        del camera_motion
        del negative_prompt
        return self._submit_task(
            api_key=api_key,
            prompt=prompt,
            model=model,
            resolution=resolution,
            duration=duration,
            image_uri=image_uri,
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
        del api_key
        del prompt
        del audio_uri
        del image_uri
        del model
        del resolution
        raise RuntimeError("Yunwu provider does not support audio-to-video")

    def _submit_task(
        self,
        *,
        api_key: str,
        prompt: str,
        model: str,
        resolution: str,
        duration: float,
        image_uri: str | None,
        reference_image_uris: list[str] | None = None,
    ) -> bytes:
        normalized_model = self._normalize_video_model(model)
        payload: dict[str, object] = {
            "model": normalized_model,
            "prompt": prompt,
            "duration": int(round(duration)),
            "aspect_ratio": self._to_aspect_ratio(resolution),
            "watermark": False,
            "private": True,
        }

        if image_uri is not None:
            payload["images"] = [type(self)._coerce_media_input_url(image_uri)]
        elif reference_image_uris:
            payload["images"] = [type(self)._coerce_media_input_url(uri) for uri in reference_image_uris]

        if normalized_model == "grok-video-3-15s":
            payload["size"] = "720P"
            payload["duration"] = 15
            prompt_value = str(payload["prompt"])
            if "--mode=" not in prompt_value:
                payload["prompt"] = f"{prompt_value} --mode=custom"

        submit = self._http.post(
            f"{self._base_url}{DEFAULT_VIDEO_CREATE_ENDPOINT}",
            headers=self._json_headers(api_key),
            json_payload=cast(dict[str, Any], payload),
            timeout=300,
        )
        if submit.status_code not in {200, 201}:
            err = submit.text[:500] if submit.text else "Unknown error"
            raise RuntimeError(f"Yunwu video submit failed ({submit.status_code}): {err}")

        submit_payload = self._json_object(submit.json(), context="video_submit")
        task_id = self._extract_task_id(submit_payload)
        if task_id is None:
            raise RuntimeError("Yunwu response missing task id")

        return self._poll_task_and_download_video(api_key=api_key, task_id=task_id)

    def _poll_task_and_download_video(self, *, api_key: str, task_id: str) -> bytes:
        status_url = f"{self._base_url}{DEFAULT_VIDEO_QUERY_ENDPOINT}?id={task_id}"
        deadline = time.monotonic() + self._task_timeout_seconds
        while time.monotonic() < deadline:
            response = self._http.get(status_url, headers=self._json_headers(api_key), timeout=30)
            if response.status_code != 200:
                err = response.text[:500] if response.text else "Unknown error"
                raise RuntimeError(f"Yunwu task status failed ({response.status_code}): {err}")

            payload = self._json_object(response.json(), context="task_status")
            status = self._extract_task_status(payload)
            if status in {"failed", "failure", "error", "cancelled"}:
                detail = self._extract_error(payload)
                raise RuntimeError(f"Yunwu task {status}: {detail}")

            if status in {"success", "succeeded", "completed", "complete"}:
                video_url = self._extract_video_url(payload)
                if video_url is None:
                    raise RuntimeError("Yunwu task completed without video url")
                return self._download_binary(video_url, timeout=240, stage="video download")

            time.sleep(2)

        raise RuntimeError(f"Yunwu task polling timed out after {self._task_timeout_seconds} seconds")

    def _download_binary(self, url: str, *, timeout: int, stage: str) -> bytes:
        download = self._http.get(url, timeout=timeout)
        if download.status_code != 200:
            detail = download.text[:500] if download.text else "Unknown error"
            raise RuntimeError(f"Yunwu {stage} failed ({download.status_code}): {detail}")
        if not download.content:
            raise RuntimeError(f"Yunwu {stage} returned empty body")
        return download.content

    @staticmethod
    def _json_headers(api_key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    @staticmethod
    def _json_object(payload: object, *, context: str) -> dict[str, Any]:
        if isinstance(payload, dict):
            return cast(dict[str, Any], payload)
        raise RuntimeError(f"Unexpected Yunwu {context} response format")

    @staticmethod
    def _extract_task_status(payload: dict[str, Any]) -> str:
        detail = payload.get("detail")
        if isinstance(detail, dict):
            raw = detail.get("status")
            if isinstance(raw, str):
                return raw.lower()
        raw = payload.get("status")
        if isinstance(raw, str):
            return raw.lower()
        return "pending"

    @staticmethod
    def _extract_error(payload: dict[str, Any]) -> str:
        detail = payload.get("detail")
        if isinstance(detail, dict):
            reason = detail.get("failure_reason") or detail.get("error")
            if isinstance(reason, str) and reason:
                return reason

        error = payload.get("error")
        if isinstance(error, dict):
            message = error.get("message")
            if isinstance(message, str) and message:
                return message
        if isinstance(error, str) and error:
            return error

        message = payload.get("message")
        if isinstance(message, str) and message:
            return message

        return "Unknown error"

    @staticmethod
    def _extract_task_id(payload: dict[str, Any]) -> str | None:
        for key in ("id", "task_id", "taskId"):
            task_id = payload.get(key)
            if isinstance(task_id, str) and task_id:
                return task_id

        detail = payload.get("detail")
        if isinstance(detail, dict):
            return YunwuProviderClientImpl._extract_task_id(cast(dict[str, Any], detail))

        data = payload.get("data")
        if isinstance(data, dict):
            return YunwuProviderClientImpl._extract_task_id(cast(dict[str, Any], data))

        return None

    @staticmethod
    def _extract_video_url(payload: dict[str, Any]) -> str | None:
        detail = payload.get("detail")
        if isinstance(detail, dict):
            generations = detail.get("generations")
            if isinstance(generations, list) and generations:
                first = generations[0]
                if isinstance(first, dict):
                    url = first.get("url") or first.get("video_url")
                    if isinstance(url, str) and url:
                        return url

            for key in ("video_url", "url"):
                direct = detail.get(key)
                if isinstance(direct, str) and direct:
                    return direct

        for key in ("video_url", "url"):
            direct = payload.get(key)
            if isinstance(direct, str) and direct:
                return direct

        return None

    @staticmethod
    def _normalize_video_model(model: str) -> str:
        key = model.strip().lower()
        mapping = {
            "grok": "grok-video-3-15s",
            "grok-video-3": "grok-video-3-15s",
            "grok-video-3-15s": "grok-video-3-15s",
        }
        return mapping.get(key, model)

    @staticmethod
    def _to_aspect_ratio(resolution: str) -> str:
        try:
            w_str, h_str = resolution.lower().split("x", 1)
            w = int(w_str)
            h = int(h_str)
        except Exception:
            return "16:9"

        if w > h:
            return "16:9"
        if h > w:
            return "9:16"
        return "1:1"

    @staticmethod
    def _coerce_media_input_url(media_uri: str) -> str:
        lower = media_uri.lower()
        if lower.startswith(("http://", "https://", "data:", "storage://")):
            return media_uri
        path_obj = Path(media_uri)
        if path_obj.exists() and path_obj.is_file():
            mime = mimetypes.guess_type(path_obj.name)[0] or "application/octet-stream"
            encoded = base64.b64encode(path_obj.read_bytes()).decode("ascii")
            return f"data:{mime};base64,{encoded}"
        return media_uri
