"""Volcano/Ark cloud provider client implementation."""

from __future__ import annotations

import base64
import mimetypes
import os
import time
from pathlib import Path
from typing import Any, cast

from api_types import VideoCameraMotion
from services.http_client.http_client import HTTPClient
from services.provider_clients.provider_clients import RetakeResult
from services.services_utils import JSONValue

DEFAULT_VOLC_API_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3"
DEFAULT_IMAGE_ENDPOINT = "/images/generations"
DEFAULT_CONTENT_TASKS_ENDPOINT = "/contents/generations/tasks"
DEFAULT_VIDEO_TEXT_ENDPOINT = "/video/generations/text-to-video"
DEFAULT_VIDEO_IMAGE_ENDPOINT = "/video/generations/image-to-video"
DEFAULT_VIDEO_AUDIO_ENDPOINT = "/video/generations/audio-to-video"
DEFAULT_RETAKE_ENDPOINT = "/video/generations/retake"
DEFAULT_RETAKE_FALLBACK_ENDPOINTS = ("/contents/generations/retake",)
DEFAULT_UPLOAD_INIT_ENDPOINT = "/files/upload"
DEFAULT_UPLOAD_INIT_FALLBACK_ENDPOINTS = ("/uploads",)
DEFAULT_TASK_STATUS_ENDPOINT = "/tasks/{task_id}"


class VolcProviderClientImpl:
    def __init__(
        self,
        http: HTTPClient,
        *,
        volc_api_base_url: str = DEFAULT_VOLC_API_BASE_URL,
    ) -> None:
        self._http = http
        self._base_url = volc_api_base_url.rstrip("/")

    def upload_file(self, *, file_path: str, api_key: str) -> str:
        upload_url: str | None = None
        storage_uri: str | None = None
        required_headers: dict[str, str] = {}
        tried_errors: list[str] = []

        for endpoint in self._upload_init_endpoints():
            upload_resp = self._http.post(
                f"{self._base_url}{endpoint}",
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=30,
            )
            if upload_resp.status_code != 200:
                err = upload_resp.text[:180].replace("\n", " ")
                tried_errors.append(f"{endpoint} -> {upload_resp.status_code}: {err}")
                # Auth/rate-limit errors are terminal and should not be hidden by endpoint fallback.
                if upload_resp.status_code in {401, 403, 429}:
                    raise RuntimeError(f"Volc upload init failed ({upload_resp.status_code}) [{endpoint}]: {err}")
                continue

            payload = self._json_object(upload_resp.json(), context="upload_init")
            nested = payload.get("data")
            payload_obj = cast(dict[str, Any], nested) if isinstance(nested, dict) else payload

            maybe_upload_url = self._maybe_pick_str(payload_obj, "upload_url", "uploadUrl", "url")
            maybe_storage_uri = self._maybe_pick_str(payload_obj, "storage_uri", "file_uri", "fileUri", "uri")
            if maybe_upload_url is None or maybe_storage_uri is None:
                tried_errors.append(
                    f"{endpoint} -> 200: missing upload_url/storage_uri keys in response payload"
                )
                continue

            upload_url = maybe_upload_url
            storage_uri = maybe_storage_uri

            raw_headers = payload_obj.get("required_headers")
            if isinstance(raw_headers, dict):
                typed_headers = cast(dict[object, object], raw_headers)
                for key, value in typed_headers.items():
                    if isinstance(key, str):
                        required_headers[key] = str(value)
            break

        if upload_url is None or storage_uri is None:
            detail = "; ".join(tried_errors) if tried_errors else "no endpoint attempts were made"
            raise RuntimeError(f"Volc upload init failed. Tried endpoints: {detail}")

        path_obj = Path(file_path)
        mime = mimetypes.guess_type(path_obj.name)[0] or "application/octet-stream"
        with open(path_obj, "rb") as media_file:
            put_resp = self._http.put(
                upload_url,
                data=media_file,
                headers={"Content-Type": mime, **required_headers},
                timeout=300,
            )
        if put_resp.status_code not in (200, 201):
            err = put_resp.text[:500]
            raise RuntimeError(f"Volc upload failed ({put_resp.status_code}): {err}")

        return storage_uri

    @staticmethod
    def _upload_init_endpoints() -> list[str]:
        configured = os.environ.get("VOLC_UPLOAD_INIT_ENDPOINTS", "").strip()
        if configured:
            parsed = [item.strip() for item in configured.split(",") if item.strip()]
            if parsed:
                return parsed
        return [DEFAULT_UPLOAD_INIT_ENDPOINT, *DEFAULT_UPLOAD_INIT_FALLBACK_ENDPOINTS]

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
        payload: dict[str, JSONValue] = {
            "model": model_id,
            "prompt": prompt,
            "size": f"{width}x{height}",
            "seed": seed,
            "steps": num_inference_steps,
            "n": 1,
        }
        if negative_prompt.strip():
            payload["negative_prompt"] = negative_prompt
        if reference_image_uris:
            content: list[JSONValue] = [{"type": "text", "text": prompt}]
            for uri in reference_image_uris:
                content.append(
                    {
                        "type": "image_url",
                        "image_url": {"url": type(self)._coerce_media_input_url(uri)},
                    }
                )
            payload["content"] = content
        response = self._http.post(
            f"{self._base_url}{DEFAULT_IMAGE_ENDPOINT}",
            headers=self._json_headers(api_key),
            json_payload=payload,
            timeout=180,
        )
        if response.status_code != 200:
            detail = response.text[:500] if response.text else "Unknown error"
            raise RuntimeError(f"Volc image submit failed ({response.status_code}): {detail}")

        response_payload = self._json_object(response.json(), context="image_submit")
        image_url = self._extract_image_url(response_payload)
        return self._download_binary(image_url, timeout=120, stage="image download")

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
        return self._submit_seedance_task(
            api_key=api_key,
            model=model,
            prompt=prompt,
            negative_prompt=negative_prompt,
            resolution=resolution,
            duration=duration,
            generate_audio=generate_audio,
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
        return self._submit_seedance_task(
            api_key=api_key,
            model=model,
            prompt=prompt,
            negative_prompt=negative_prompt,
            resolution=resolution,
            duration=duration,
            generate_audio=generate_audio,
            image_uri=image_uri,
            end_image_uri=end_image_uri,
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
        payload: dict[str, JSONValue] = {
            "model": model,
            "prompt": prompt,
            "audio_uri": type(self)._coerce_media_input_url(audio_uri),
            "resolution": resolution,
        }
        if image_uri is not None:
            payload["image_uri"] = type(self)._coerce_media_input_url(image_uri)
        return self._submit_video_generation(
            endpoint=DEFAULT_VIDEO_AUDIO_ENDPOINT,
            api_key=api_key,
            payload=payload,
        )

    def _submit_seedance_task(
        self,
        *,
        api_key: str,
        model: str,
        prompt: str,
        negative_prompt: str,
        resolution: str,
        duration: float,
        generate_audio: bool,
        image_uri: str | None,
        end_image_uri: str | None = None,
        reference_image_uris: list[str] | None = None,
    ) -> bytes:
        normalized_model = self._normalize_video_model(model)
        resolution_label = self._to_seedance_resolution_label(resolution)
        ratio = self._to_seedance_ratio(resolution)

        content: list[JSONValue] = [{"type": "text", "text": prompt}]
        if image_uri is not None:
            content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": type(self)._coerce_media_input_url(image_uri)},
                    "role": "first_frame",
                }
            )
        elif reference_image_uris:
            for uri in reference_image_uris:
                content.append(
                    {
                        "type": "image_url",
                        "image_url": {"url": type(self)._coerce_media_input_url(uri)},
                    }
                )
        if end_image_uri is not None:
            content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": type(self)._coerce_media_input_url(end_image_uri)},
                    "role": "last_frame",
                }
            )

        payload: dict[str, JSONValue] = {
            "model": normalized_model,
            "content": content,
            "duration": int(round(duration)),
            "resolution": resolution_label,
            "ratio": ratio,
            "watermark": False,
            "generate_audio": generate_audio,
        }
        if negative_prompt.strip():
            payload["negative_prompt"] = negative_prompt

        submit = self._http.post(
            f"{self._base_url}{DEFAULT_CONTENT_TASKS_ENDPOINT}",
            headers=self._json_headers(api_key),
            json_payload=dict(payload),
            timeout=300,
        )
        if (
            submit.status_code == 404
            and self._is_model_not_found_error(submit.text)
            and normalized_model == "doubao-seedance-1-5-lite-t2v-250428"
        ):
            # Some accounts/regions do not expose lite model id. Retry with pro as compatibility fallback.
            payload["model"] = "doubao-seedance-1-5-pro-251215"
            submit = self._http.post(
                f"{self._base_url}{DEFAULT_CONTENT_TASKS_ENDPOINT}",
                headers=self._json_headers(api_key),
                json_payload=dict(payload),
                timeout=300,
            )

        if submit.status_code != 200:
            err = submit.text[:500] if submit.text else "Unknown error"
            raise RuntimeError(f"Volc video submit failed ({submit.status_code}): {err}")

        submit_payload = self._json_object(submit.json(), context="seedance_submit")
        task_id = self._extract_task_id(submit_payload)
        if task_id is None:
            raise RuntimeError("Volc seedance response missing task id")
        return self._poll_seedance_task_and_download_video(api_key=api_key, task_id=task_id)

    def _poll_seedance_task_and_download_video(self, *, api_key: str, task_id: str) -> bytes:
        status_url = f"{self._base_url}{DEFAULT_CONTENT_TASKS_ENDPOINT}/{task_id}"
        for _ in range(120):
            response = self._http.get(status_url, headers={"Authorization": f"Bearer {api_key}"}, timeout=30)
            if response.status_code != 200:
                err = response.text[:500] if response.text else "Unknown error"
                raise RuntimeError(f"Volc task status failed ({response.status_code}): {err}")

            payload = self._json_object(response.json(), context="seedance_status")
            status = str(payload.get("status", "")).lower()
            if status in {"failed", "error", "cancelled", "expired"}:
                detail = payload.get("error") or payload.get("message") or payload.get("detail")
                raise RuntimeError(f"Volc task {status}: {detail}")

            if status in {"succeeded", "success", "completed", "complete"}:
                video_url = self._extract_video_url(payload)
                if video_url is None:
                    raise RuntimeError("Volc task completed without video url")
                return self._download_binary(video_url, timeout=180, stage="video download")

            time.sleep(2)

        raise RuntimeError("Volc task polling timed out")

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
        # Prefer direct local-file coercion to data URL so retake does not
        # depend on volatile upload-init endpoints (/files/upload, /uploads).
        storage_uri = type(self)._coerce_media_input_url(video_path)
        payload: dict[str, JSONValue] = {
            "video_uri": storage_uri,
            "start_time": float(start_time),
            "duration": float(duration),
            "mode": mode,
        }
        if prompt:
            payload["prompt"] = prompt

        endpoints = self._retake_endpoints()
        if not endpoints:
            raise RuntimeError("Volc retake failed: no retake endpoints configured")

        response = None
        tried_errors: list[str] = []
        for endpoint in endpoints:
            candidate_response = self._http.post(
                f"{self._base_url}{endpoint}",
                headers=self._json_headers(api_key),
                json_payload=payload,
                timeout=600,
            )
            if candidate_response.status_code == 404:
                error_text = candidate_response.text[:500] if candidate_response.text else "Unknown error"
                tried_errors.append(f"{endpoint} -> 404: {error_text}")
                continue
            if candidate_response.status_code != 200:
                error_text = candidate_response.text[:500] if candidate_response.text else "Unknown error"
                raise RuntimeError(f"Volc retake error ({candidate_response.status_code}) [{endpoint}]: {error_text}")
            response = candidate_response
            break

        if response is None and tried_errors and len(tried_errors) == len(endpoints):
            detail = "; ".join(tried_errors) if tried_errors else "Unknown error"
            raise RuntimeError(f"Volc retake endpoint unavailable: all endpoints returned 404. Tried: {detail}")
        if response is None:
            raise RuntimeError("Volc retake failed: no successful endpoint response")

        content_type = str(response.headers.get("Content-Type", "")).lower()
        if "video" in content_type or "octet-stream" in content_type:
            return RetakeResult(video_bytes=response.content, result_payload=None)

        payload_obj = self._json_object(response.json(), context="retake")
        video_url = self._extract_video_url(payload_obj)
        if video_url:
            video_bytes = self._download_binary(video_url, timeout=120, stage="retake video")
            return RetakeResult(video_bytes=video_bytes, result_payload=None)

        return RetakeResult(video_bytes=None, result_payload=payload_obj)

    @staticmethod
    def _retake_endpoints() -> list[str]:
        configured = os.environ.get("VOLC_RETAKE_ENDPOINTS", "").strip()
        if configured:
            parsed = [item.strip() for item in configured.split(",") if item.strip()]
            if parsed:
                return parsed
        return [DEFAULT_RETAKE_ENDPOINT, *DEFAULT_RETAKE_FALLBACK_ENDPOINTS]

    def _submit_video_generation(
        self,
        *,
        endpoint: str,
        api_key: str,
        payload: dict[str, JSONValue],
    ) -> bytes:
        response = self._http.post(
            f"{self._base_url}{endpoint}",
            headers=self._json_headers(api_key),
            json_payload=payload,
            timeout=1200,
        )

        content_type = str(response.headers.get("Content-Type", "")).lower()
        if response.status_code == 200 and ("video" in content_type or "octet-stream" in content_type):
            if not response.content:
                raise RuntimeError("Volc returned empty video body")
            return response.content

        if response.status_code != 200:
            err = response.text[:500] if response.text else "Unknown error"
            raise RuntimeError(f"Volc video submit failed ({response.status_code}): {err}")

        submit_payload = self._json_object(response.json(), context="video_submit")
        video_url = self._extract_video_url(submit_payload)
        if video_url is not None:
            return self._download_binary(video_url, timeout=180, stage="video download")

        task_id = self._extract_task_id(submit_payload)
        if task_id is None:
            raise RuntimeError("Volc response missing both video url and task id")

        return self._poll_task_and_download_video(api_key=api_key, task_id=task_id)

    def _poll_task_and_download_video(self, *, api_key: str, task_id: str) -> bytes:
        status_url = f"{self._base_url}{DEFAULT_TASK_STATUS_ENDPOINT.format(task_id=task_id)}"
        for _ in range(120):
            response = self._http.get(status_url, headers={"Authorization": f"Bearer {api_key}"}, timeout=30)
            if response.status_code != 200:
                err = response.text[:500] if response.text else "Unknown error"
                raise RuntimeError(f"Volc task status failed ({response.status_code}): {err}")

            payload = self._json_object(response.json(), context="task_status")
            status = str(payload.get("status", "")).lower()
            if status in {"failed", "error", "cancelled"}:
                detail = payload.get("error") or payload.get("message") or payload.get("detail")
                raise RuntimeError(f"Volc task {status}: {detail}")

            if status in {"succeeded", "success", "completed", "complete"}:
                video_url = self._extract_video_url(payload)
                if video_url is None:
                    raise RuntimeError("Volc task completed without video url")
                return self._download_binary(video_url, timeout=180, stage="video download")

            time.sleep(2)

        raise RuntimeError("Volc task polling timed out")

    def _download_binary(self, url: str, *, timeout: int, stage: str) -> bytes:
        download = self._http.get(url, timeout=timeout)
        if download.status_code != 200:
            detail = download.text[:500] if download.text else "Unknown error"
            raise RuntimeError(f"Volc {stage} failed ({download.status_code}): {detail}")
        if not download.content:
            raise RuntimeError(f"Volc {stage} returned empty body")
        return download.content

    @staticmethod
    def _json_headers(api_key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }

    @staticmethod
    def _json_object(payload: object, *, context: str) -> dict[str, Any]:
        if isinstance(payload, dict):
            return cast(dict[str, Any], payload)
        raise RuntimeError(f"Unexpected Volc {context} response format")

    @staticmethod
    def _pick_str(payload: dict[str, Any], *keys: str) -> str:
        for key in keys:
            value = payload.get(key)
            if isinstance(value, str) and value:
                return value
        raise RuntimeError(f"Missing required field in Volc response: {', '.join(keys)}")

    @staticmethod
    def _maybe_pick_str(payload: dict[str, Any], *keys: str) -> str | None:
        for key in keys:
            value = payload.get(key)
            if isinstance(value, str) and value:
                return value
        return None

    @staticmethod
    def _extract_task_id(payload: dict[str, Any]) -> str | None:
        for key in ("task_id", "taskId", "id"):
            task_id = payload.get(key)
            if isinstance(task_id, str) and task_id:
                return task_id
        data = payload.get("data")
        if isinstance(data, dict):
            return VolcProviderClientImpl._extract_task_id(cast(dict[str, Any], data))
        return None

    @staticmethod
    def _extract_video_url(payload: dict[str, Any]) -> str | None:
        direct_keys = ("video_url", "output_video", "output_video_url", "output_url", "url")
        for key in direct_keys:
            value = payload.get(key)
            if isinstance(value, str) and value:
                return value

        for container_key in ("result", "data", "output", "content"):
            nested = payload.get(container_key)
            if isinstance(nested, dict):
                found = VolcProviderClientImpl._extract_video_url(cast(dict[str, Any], nested))
                if found is not None:
                    return found

        videos = payload.get("videos")
        if isinstance(videos, list) and videos:
            videos_list = cast(list[object], videos)
            first = videos_list[0]
            if isinstance(first, str) and first:
                return first
            if isinstance(first, dict):
                first_payload = cast(dict[str, Any], first)
                url = first_payload.get("url")
                if isinstance(url, str) and url:
                    return url

        return None

    @staticmethod
    def _normalize_video_model(model: str) -> str:
        model_key = model.strip().lower()
        mapping = {
            "seedance-1-5-pro": "doubao-seedance-1-5-pro-251215",
            "seedance-1-5-lite": "doubao-seedance-1-5-lite-t2v-250428",
        }
        return mapping.get(model_key, model)

    def supports_end_frame_constraint(self, *, model: str) -> bool:
        normalized = self._normalize_video_model(model)
        return normalized == "doubao-seedance-1-5-pro-251215"

    @staticmethod
    def _to_seedance_resolution_label(resolution: str) -> str:
        text = resolution.strip().lower()
        mapping = {
            "1920x1080": "1080p",
            "1080x1920": "1080p",
            "1280x720": "720p",
            "720x1280": "720p",
            "852x480": "480p",
            "480x852": "480p",
        }
        return mapping.get(text, "1080p")

    @staticmethod
    def _to_seedance_ratio(resolution: str) -> str:
        try:
            w_str, h_str = resolution.lower().split("x", 1)
            w = int(w_str)
            h = int(h_str)
        except Exception:
            return "adaptive"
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

    @staticmethod
    def _is_model_not_found_error(error_text: str) -> bool:
        lower = error_text.lower()
        return "invalidendpointormodel.notfound" in lower or "model or endpoint" in lower

    @staticmethod
    def _extract_image_url(payload: dict[str, Any]) -> str:
        images = payload.get("images")
        if isinstance(images, list) and images:
            images_list = cast(list[object], images)
            first = images_list[0]
            if isinstance(first, dict):
                first_payload = cast(dict[str, Any], first)
                url = first_payload.get("url")
                if isinstance(url, str) and url:
                    return url
            if isinstance(first, str) and first:
                return first

        data = payload.get("data")
        if isinstance(data, list) and data:
            data_list = cast(list[object], data)
            first = data_list[0]
            if isinstance(first, dict):
                first_payload = cast(dict[str, Any], first)
                url = first_payload.get("url")
                if isinstance(url, str) and url:
                    return url

        for key in ("image_url", "imageUrl", "url"):
            url = payload.get(key)
            if isinstance(url, str) and url:
                return url

        raise RuntimeError("Volc response missing image url")
