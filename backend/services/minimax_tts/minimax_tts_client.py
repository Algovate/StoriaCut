"""MiniMax TTS API client."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from services.http_client.http_client import HTTPClient
from services.services_utils import JSONValue


class MiniMaxTTSClient:
    def __init__(self, http: HTTPClient, *, minimax_api_base_url: str = "https://api.minimaxi.com") -> None:
        self._http = http
        self._base_url = minimax_api_base_url.rstrip("/")

    def get_voice(self, *, api_key: str, voice_type: str) -> dict[str, Any]:
        response = self._http.post(
            f"{self._base_url}/v1/get_voice",
            headers=self._json_headers(api_key),
            json_payload={"voice_type": voice_type},
            timeout=30,
        )
        payload = self._ensure_json_response(response, stage="get_voice")
        self._raise_on_base_resp_error(payload, stage="get_voice")
        return payload

    def create_async_task(self, *, api_key: str, payload: Mapping[str, JSONValue]) -> dict[str, Any]:
        response = self._http.post(
            f"{self._base_url}/v1/t2a_async_v2",
            headers=self._json_headers(api_key),
            json_payload=payload,
            timeout=60,
        )
        body = self._ensure_json_response(response, stage="t2a_async_create")
        self._raise_on_base_resp_error(body, stage="t2a_async_create")
        return body

    def query_async_task(self, *, api_key: str, task_id: str) -> dict[str, Any]:
        response = self._http.get(
            f"{self._base_url}/v1/query/t2a_async_query_v2?task_id={task_id}",
            headers=self._json_headers(api_key),
            timeout=30,
        )
        body = self._ensure_json_response(response, stage="t2a_async_query")
        self._raise_on_base_resp_error(body, stage="t2a_async_query")
        return body

    def download_file(self, *, api_key: str, file_id: str) -> bytes:
        response = self._http.get(
            f"{self._base_url}/v1/files/retrieve_content?file_id={file_id}",
            headers=self._json_headers(api_key),
            timeout=120,
        )
        if response.status_code != 200:
            raise RuntimeError(f"MiniMax file download failed ({response.status_code}): {response.text[:500]}")
        return bytes(response.content)

    @staticmethod
    def _json_headers(api_key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }

    @staticmethod
    def _ensure_json_response(response: Any, *, stage: str) -> dict[str, Any]:
        if response.status_code != 200:
            detail = response.text[:500] if response.text else "Unknown error"
            raise RuntimeError(f"MiniMax {stage} failed ({response.status_code}): {detail}")
        payload = response.json()
        if not isinstance(payload, dict):
            raise RuntimeError(f"MiniMax {stage} returned non-object JSON")
        return cast(dict[str, Any], payload)

    @staticmethod
    def _raise_on_base_resp_error(payload: dict[str, Any], *, stage: str) -> None:
        base_resp = payload.get("base_resp")
        if not isinstance(base_resp, dict):
            return
        status_code = base_resp.get("status_code")
        if status_code in (None, 0):
            return
        status_msg = str(base_resp.get("status_msg", ""))
        raise RuntimeError(f"MiniMax {stage} error ({status_code}): {status_msg}")
