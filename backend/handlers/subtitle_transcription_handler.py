"""Subtitle transcription handler with local/cloud engines."""

from __future__ import annotations

import os
import warnings
from pathlib import Path
from threading import RLock
from typing import Any

from _routes._errors import HTTPError
from api_types import (
    SubtitleSegment,
    TranscribeSubtitlesRequest,
    TranscribeSubtitlesResponse,
)
from handlers.base import StateHandlerBase
from server_utils.media_validation import validate_audio_file
from state.app_state_types import AppState


class SubtitleTranscriptionHandler(StateHandlerBase):
    def __init__(
        self,
        state: AppState,
        lock: RLock,
    ) -> None:
        super().__init__(state, lock)
        self._local_asr: Any | None = None

    def transcribe(self, req: TranscribeSubtitlesRequest) -> TranscribeSubtitlesResponse:
        audio_path = validate_audio_file(req.audio_path)
        segments = self._transcribe_local_or_raise(audio_path, req.language)
        return TranscribeSubtitlesResponse(engine_used="local", segments=segments)

    def _transcribe_local_or_raise(self, audio_path: Path, language: str | None) -> list[SubtitleSegment]:
        try:
            asr = self._get_local_asr()
            kwargs: dict[str, Any] = {
                "return_timestamps": True,
                "generate_kwargs": {"task": "transcribe"},
            }
            if language:
                kwargs["generate_kwargs"]["language"] = language
            with warnings.catch_warnings():
                warnings.filterwarnings(
                    "ignore",
                    message=r".*return_token_timestamps.*WhisperFeatureExtractor.*",
                    category=UserWarning,
                )
                result = asr(str(audio_path), **kwargs)
        except HTTPError:
            raise
        except Exception as exc:
            raise HTTPError(500, f"Local subtitle transcription failed: {exc}") from exc

        try:
            raw_segments: list[dict[str, Any]] = []
            chunks = result.get("chunks") if isinstance(result, dict) else None
            if isinstance(chunks, list):
                for chunk in chunks:
                    if not isinstance(chunk, dict):
                        continue
                    timestamp = chunk.get("timestamp")
                    start = 0.0
                    end = 0.0
                    if isinstance(timestamp, (list, tuple)) and len(timestamp) == 2:
                        try:
                            start = float(timestamp[0] or 0.0)
                            end = float(timestamp[1] or 0.0)
                        except (TypeError, ValueError):
                            start = 0.0
                            end = 0.0
                    raw_segments.append(
                        {
                            "start": start,
                            "end": end,
                            "text": str(chunk.get("text", "")).strip(),
                        }
                    )
            elif isinstance(result, dict):
                raw_segments.append(
                    {
                        "start": 0.0,
                        "end": 3.0,
                        "text": str(result.get("text", "")).strip(),
                    }
                )

            segments = self._normalize_segments(raw_segments)
            if not segments:
                raise HTTPError(400, "Local subtitle transcription produced no segments")
            return segments
        except HTTPError:
            raise
        except Exception as exc:
            raise HTTPError(500, f"Local subtitle transcription result parsing failed: {exc}") from exc

    def _get_local_asr(self) -> Any:
        if self._local_asr is not None:
            return self._local_asr
        try:
            import torch
            from transformers import pipeline
        except Exception as exc:
            raise HTTPError(503, f"Local ASR dependencies are unavailable: {exc}") from exc

        model_id = os.environ.get("LOCAL_ASR_MODEL", "openai/whisper-small")
        # Prefer CUDA, then Apple Silicon MPS, then CPU.
        if bool(torch.cuda.is_available()):
            device: int | str = 0
        elif bool(hasattr(torch.backends, "mps") and torch.backends.mps.is_available()):
            device = "mps"
        else:
            device = -1
        try:
            self._local_asr = pipeline(
                "automatic-speech-recognition",
                model=model_id,
                device=device,
            )
        except Exception as exc:
            raise HTTPError(500, f"Failed to initialize local ASR model '{model_id}': {exc}") from exc
        return self._local_asr

    @staticmethod
    def _normalize_segments(raw_segments: list[dict[str, Any]]) -> list[SubtitleSegment]:
        normalized: list[SubtitleSegment] = []
        for item in raw_segments:
            text = str(item.get("text", "")).strip()
            if not text:
                continue
            try:
                start = float(item.get("start", 0.0))
                end = float(item.get("end", 0.0))
            except Exception:
                continue

            if end <= start:
                end = start + 0.2
            if start < 0:
                start = 0.0
            normalized.append(SubtitleSegment(start=start, end=end, text=text))

        normalized.sort(key=lambda seg: seg.start)
        return normalized
