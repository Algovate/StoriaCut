"""MiniMax TTS orchestration handler."""

from __future__ import annotations

import time
import uuid
from collections.abc import Iterable
from pathlib import Path
from threading import RLock
from typing import Any, Literal, cast

from _routes._errors import HTTPError
from api_types import (
    GetTtsVoicesRequest,
    GetTtsVoicesResponse,
    SynthesizeTtsRequest,
    SynthesizeTtsResponse,
    TtsVoiceItem,
)
from handlers.base import StateHandlerBase
from services.http_client.http_client import HTTPClient
from services.minimax_tts.minimax_tts_client import MiniMaxTTSClient
from state.app_state_types import AppState

_TTS_DONE_STATUSES = {"success", "succeeded", "completed", "complete", "done", "finished"}
_TTS_FAILED_STATUSES = {"failed", "error", "cancelled", "canceled", "timeout"}
_TTS_AUDIO_SETTING: dict[str, Any] = {
    "audio_sample_rate": 32000,
    "bitrate": 128000,
    "format": "mp3",
    # MiniMax async t2a docs use stereo (2); mono may be rejected as invalid params.
    "channel": 2,
}


class MiniMaxTTSHandler(StateHandlerBase):
    def __init__(
        self,
        state: AppState,
        lock: RLock,
        *,
        http: HTTPClient,
        outputs_dir: Path,
        minimax_api_base_url: str = "https://api.minimaxi.com",
        poll_interval_seconds: float = 1.0,
        max_poll_seconds: int = 180,
    ) -> None:
        super().__init__(state, lock)
        self._client = MiniMaxTTSClient(http=http, minimax_api_base_url=minimax_api_base_url)
        self._outputs_dir = outputs_dir
        self._poll_interval_seconds = max(0.2, poll_interval_seconds)
        self._max_poll_seconds = max(5, max_poll_seconds)

    def get_voices(self, req: GetTtsVoicesRequest) -> GetTtsVoicesResponse:
        api_key = self._get_api_key()
        try:
            payload = self._client.get_voice(api_key=api_key, voice_type=req.voiceType)
        except Exception as exc:
            raise HTTPError(502, str(exc)) from exc

        voices: list[TtsVoiceItem] = []
        for upstream_key, voice_type in (
            ("system_voice", "system"),
            ("voice_cloning", "voice_cloning"),
            ("voice_generation", "voice_generation"),
        ):
            raw_list = payload.get(upstream_key)
            if not isinstance(raw_list, list):
                continue
            for raw in raw_list:
                if not isinstance(raw, dict):
                    continue
                voice_id = str(raw.get("voice_id", "")).strip()
                if not voice_id:
                    continue
                description = raw.get("description")
                voices.append(
                    TtsVoiceItem(
                        voiceId=voice_id,
                        voiceType=cast(Literal["system", "voice_cloning", "voice_generation"], voice_type),
                        voiceName=self._optional_str(raw.get("voice_name")),
                        description=self._to_string_list(description),
                        createdTime=self._optional_str(raw.get("created_time")),
                    )
                )

        return GetTtsVoicesResponse(voices=voices)

    def synthesize(self, req: SynthesizeTtsRequest) -> SynthesizeTtsResponse:
        api_key = self._get_api_key()
        text, voice_id = self._validate_synthesize_inputs(req)
        create_payload = self._build_create_payload(req=req, text=text, voice_id=voice_id)

        try:
            created = self._client.create_async_task(api_key=api_key, payload=create_payload)
            task_id = self._extract_task_id(created)
            if not task_id:
                raise RuntimeError("MiniMax create task response missing task_id")
            query_payload, file_id = self._poll_until_ready(api_key=api_key, task_id=task_id)
            audio_bytes = self._client.download_file(api_key=api_key, file_id=file_id)
        except HTTPError:
            raise
        except Exception as exc:
            detail = self._format_upstream_error(exc=exc, req=req, voice_id=voice_id, text_length=len(text))
            raise HTTPError(502, detail) from exc

        if not audio_bytes:
            raise HTTPError(502, "MiniMax returned empty audio content")

        output_path = self._outputs_dir / f"minimax_tts_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}.mp3"
        output_path.write_bytes(audio_bytes)

        duration_ms = self._extract_duration_ms(query_payload)
        return SynthesizeTtsResponse(
            audioPath=str(output_path),
            taskId=task_id,
            fileId=file_id,
            durationMs=duration_ms,
        )

    @staticmethod
    def _validate_synthesize_inputs(req: SynthesizeTtsRequest) -> tuple[str, str]:
        text = req.text.strip()
        voice_id = req.voiceId.strip()
        if not voice_id:
            raise HTTPError(400, "voiceId is required")
        if len(text) > 100_000:
            raise HTTPError(400, "TTS text is too long (max 100000 characters)")
        if abs(req.pitch) > 1e-9:
            raise HTTPError(400, "PITCH_NOT_SUPPORTED_IN_MINIMAX_ASYNC: set pitch to 0")
        return text, voice_id

    @staticmethod
    def _build_create_payload(*, req: SynthesizeTtsRequest, text: str, voice_id: str) -> dict[str, Any]:
        return {
            "model": req.model,
            "text": text,
            "language_boost": req.languageBoost,
            "voice_setting": {
                "voice_id": voice_id,
                "speed": req.speed,
                "vol": req.vol,
            },
            "audio_setting": dict(_TTS_AUDIO_SETTING),
        }

    @staticmethod
    def _format_upstream_error(
        *,
        exc: Exception,
        req: SynthesizeTtsRequest,
        voice_id: str,
        text_length: int,
    ) -> str:
        detail = str(exc)
        if "invalid params" not in detail.lower():
            return detail
        return (
            f"{detail} "
            f"(model={req.model}, voiceId={voice_id}, speed={req.speed}, vol={req.vol}, pitch={req.pitch}, textLength={text_length})"
        )

    def _poll_until_ready(self, *, api_key: str, task_id: str) -> tuple[dict[str, Any], str]:
        deadline = time.time() + self._max_poll_seconds
        while time.time() < deadline:
            payload = self._client.query_async_task(api_key=api_key, task_id=task_id)
            file_id = self._extract_file_id(payload)
            status = self._extract_task_status(payload)
            if file_id and (not status or status in _TTS_DONE_STATUSES):
                return payload, file_id
            if status in _TTS_FAILED_STATUSES:
                detail = self._optional_str(self._find_first(payload, ("status_msg", "message", "error")))
                raise HTTPError(502, f"MiniMax task failed: {detail or status}")
            time.sleep(self._poll_interval_seconds)
        raise HTTPError(504, f"MiniMax TTS query timed out for task_id={task_id}")

    def _get_api_key(self) -> str:
        api_key = self.state.app_settings.minimax_api_key.strip()
        if not api_key:
            raise HTTPError(400, "MINIMAX_API_KEY_NOT_CONFIGURED")
        return api_key

    @staticmethod
    def _extract_task_id(payload: dict[str, Any]) -> str:
        found = MiniMaxTTSHandler._find_first(payload, ("task_id", "taskId"))
        return str(found).strip() if isinstance(found, str | int) else ""

    @staticmethod
    def _extract_file_id(payload: dict[str, Any]) -> str | None:
        found = MiniMaxTTSHandler._find_first(payload, ("file_id", "fileId"))
        if found is None:
            return None
        value = str(found).strip()
        return value or None

    @staticmethod
    def _extract_duration_ms(payload: dict[str, Any]) -> int | None:
        for key in ("duration_ms", "durationMs"):
            found = MiniMaxTTSHandler._find_first(payload, (key,))
            if isinstance(found, int):
                return found
            if isinstance(found, float):
                return int(found)
        return None

    @staticmethod
    def _extract_task_status(payload: dict[str, Any]) -> str | None:
        found = MiniMaxTTSHandler._find_first(payload, ("status", "task_status", "taskStatus", "state"))
        if isinstance(found, str):
            return found.strip().lower() or None
        return None

    @staticmethod
    def _find_first(obj: object, keys: Iterable[str]) -> object | None:
        key_set = set(keys)

        def walk(node: object) -> object | None:
            if isinstance(node, dict):
                typed = cast(dict[object, object], node)
                for key, value in typed.items():
                    if isinstance(key, str) and key in key_set and value is not None:
                        return value
                for value in typed.values():
                    nested = walk(value)
                    if nested is not None:
                        return nested
            elif isinstance(node, list):
                for item in node:
                    nested = walk(item)
                    if nested is not None:
                        return nested
            return None

        return walk(obj)

    @staticmethod
    def _to_string_list(value: object) -> list[str]:
        if not isinstance(value, list):
            return []
        out: list[str] = []
        for item in value:
            if item is None:
                continue
            out.append(str(item))
        return out

    @staticmethod
    def _optional_str(value: object) -> str | None:
        if value is None:
            return None
        text = str(value).strip()
        return text or None
