"""Volcano text encoder API adapter."""

from __future__ import annotations

import base64
import pickle
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, cast

import torch

from services.http_client.http_client import HTTPClient
from state.app_state_types import TextEncodingResult

if TYPE_CHECKING:
    from state.app_state_types import AppState


DEFAULT_VOLC_TEXT_API_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3"
DEFAULT_VOLC_PROMPT_EMBEDDING_ENDPOINT = "/prompt-embedding"


class VolcTextEncoder:
    def __init__(
        self,
        device: torch.device,
        http: HTTPClient,
        volc_text_api_base_url: str = DEFAULT_VOLC_TEXT_API_BASE_URL,
    ) -> None:
        self.device = device
        self.http = http
        self.volc_text_api_base_url = volc_text_api_base_url.rstrip("/")

    def install_patches(self, state_getter: Callable[[], AppState]) -> None:
        # Reuse existing behavior: text pipeline reads embeddings from state.
        # No runtime monkey patch is required for API-only workflows.
        _ = state_getter

    def encode_via_api(self, prompt: str, api_key: str, checkpoint_path: str, enhance_prompt: bool) -> TextEncodingResult | None:
        del checkpoint_path
        try:
            response = self.http.post(
                f"{self.volc_text_api_base_url}{DEFAULT_VOLC_PROMPT_EMBEDDING_ENDPOINT}",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json_payload={
                    "prompt": prompt,
                    "enhance_prompt": enhance_prompt,
                },
                timeout=60,
            )

            if response.status_code != 200:
                return None

            # Preferred format: pickled conditioning (LTX-compatible).
            parsed = self._decode_payload(response)
            if parsed is None:
                return None

            video_context, audio_context = parsed
            return TextEncodingResult(video_context=video_context, audio_context=audio_context)
        except Exception:
            return None

    def _decode_payload(self, response: Any) -> tuple[torch.Tensor, torch.Tensor | None] | None:
        # 1) Raw pickle bytes
        try:
            conditioning = pickle.loads(response.content)  # noqa: S301
            parsed = self._extract_tensor_pair_from_conditioning(conditioning)
            if parsed is not None:
                return parsed
        except Exception:
            pass

        # 2) JSON object with embeddings (base64 or list)
        try:
            payload = response.json()
            if isinstance(payload, dict):
                return self._extract_tensor_pair_from_json(cast(dict[str, Any], payload))
        except Exception:
            pass
        return None

    def _extract_tensor_pair_from_conditioning(self, conditioning: object) -> tuple[torch.Tensor, torch.Tensor | None] | None:
        try:
            cond = cast(list[object], conditioning)
            first = cast(list[object], cond[0])
            embeddings = cast(torch.Tensor, first[0])
        except Exception:
            return None

        return self._split_embeddings(embeddings)

    def _extract_tensor_pair_from_json(self, payload: dict[str, Any]) -> tuple[torch.Tensor, torch.Tensor | None] | None:
        for key in ("embedding", "embeddings", "video_context"):
            value = payload.get(key)
            if value is None:
                continue
            tensor = self._to_tensor(value)
            if tensor is None:
                continue
            audio_raw = payload.get("audio_context")
            audio = self._to_tensor(audio_raw) if audio_raw is not None else None
            if key in ("embedding", "embeddings") and audio is None:
                return self._split_embeddings(tensor)
            return (tensor, audio)

        nested = payload.get("data")
        if isinstance(nested, dict):
            return self._extract_tensor_pair_from_json(cast(dict[str, Any], nested))
        return None

    def _to_tensor(self, value: Any) -> torch.Tensor | None:
        if isinstance(value, torch.Tensor):
            return value.contiguous().to(dtype=torch.bfloat16, device=self.device)

        if isinstance(value, str):
            try:
                decoded = base64.b64decode(value)
                loaded = pickle.loads(decoded)  # noqa: S301
                if isinstance(loaded, torch.Tensor):
                    return loaded.contiguous().to(dtype=torch.bfloat16, device=self.device)
            except Exception:
                return None

        if isinstance(value, list):
            try:
                tensor = torch.tensor(value, dtype=torch.bfloat16, device=self.device)
                return tensor
            except Exception:
                return None

        return None

    def _split_embeddings(self, embeddings: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor | None]:
        video_dim = 4096
        if embeddings.shape[-1] > video_dim:
            video_context = embeddings[..., :video_dim].contiguous().to(dtype=torch.bfloat16, device=self.device)
            audio_context = embeddings[..., video_dim:].contiguous().to(dtype=torch.bfloat16, device=self.device)
        else:
            video_context = embeddings.contiguous().to(dtype=torch.bfloat16, device=self.device)
            audio_context = None
        return video_context, audio_context
