"""Image generation orchestration handler."""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime
from pathlib import Path
from threading import RLock
from typing import TYPE_CHECKING, Literal, TypedDict
from urllib.parse import parse_qs, unquote, urlparse

from _routes._errors import HTTPError
from api_types import GenerateImageRequest, GenerateImageResponse
from handlers.base import StateHandlerBase
from handlers.generation_handler import GenerationHandler
from handlers.pipelines_handler import PipelinesHandler
from services.interfaces import ImageProviderClient
from state.app_state_types import AppState

if TYPE_CHECKING:
    from runtime_config.runtime_config import RuntimeConfig

logger = logging.getLogger(__name__)

class ForcedApiImageModelSpec(TypedDict):
    name: str
    provider: Literal["volcengine"]
    model_id: str


FORCED_API_IMAGE_MODELS: dict[str, ForcedApiImageModelSpec] = {
    "seedream-4.5": {
        "name": "Seedream-4.5",
        "provider": "volcengine",
        "model_id": "doubao-seedream-4-5-251128",
    },
    "seedream-5.0": {
        "name": "Seedream-5.0",
        "provider": "volcengine",
        "model_id": "doubao-seedream-5-0-260128",
    },
}
FORCED_API_IMAGE_MIN_PIXELS = 2560 * 1440
FORCED_API_IMAGE_MAX_PIXELS = 4096 * 4096
FORCED_API_IMAGE_MAX_SIDE = 4096


class ImageGenerationHandler(StateHandlerBase):
    def __init__(
        self,
        state: AppState,
        lock: RLock,
        generation_handler: GenerationHandler,
        pipelines_handler: PipelinesHandler,
        outputs_dir: Path,
        config: RuntimeConfig,
        image_provider_client: ImageProviderClient,
    ) -> None:
        super().__init__(state, lock)
        self._generation = generation_handler
        self._pipelines = pipelines_handler
        self._outputs_dir = outputs_dir
        self._config = config
        self._image_provider_client = image_provider_client

    def generate(self, req: GenerateImageRequest) -> GenerateImageResponse:
        if self._generation.is_generation_running():
            raise HTTPError(409, "Generation already in progress")

        width = (req.width // 16) * 16
        height = (req.height // 16) * 16
        num_images = max(1, min(12, req.numImages))

        generation_id = uuid.uuid4().hex[:8]
        settings = self.state.app_settings.model_copy(deep=True)
        if settings.seed_locked:
            seed = settings.locked_seed
            logger.info("Using locked seed for image: %s", seed)
        else:
            seed = int(time.time()) % 2147483647

        if self._config.force_api_generations:
            width, height = self._normalize_forced_api_image_size(width=width, height=height)
            return self._generate_via_api(
                prompt=req.prompt,
                negative_prompt=req.negativePrompt,
                width=width,
                height=height,
                num_inference_steps=req.numSteps,
                seed=seed,
                num_images=num_images,
                image_model=req.imageModel,
                reference_image_paths=req.referenceImagePaths,
            )

        try:
            self._pipelines.load_zit_to_gpu()
            self._generation.start_generation(generation_id)
            output_paths = self.generate_image(
                prompt=req.prompt,
                negative_prompt=req.negativePrompt,
                width=width,
                height=height,
                num_inference_steps=req.numSteps,
                seed=seed,
                num_images=num_images,
            )
            self._generation.complete_generation(output_paths)
            return GenerateImageResponse(status="complete", image_paths=output_paths)
        except Exception as e:
            self._generation.fail_generation(str(e))
            if "cancelled" in str(e).lower():
                logger.info("Image generation cancelled by user")
                return GenerateImageResponse(status="cancelled")
            raise HTTPError(500, str(e)) from e

    @staticmethod
    def _normalize_forced_api_image_size(*, width: int, height: int) -> tuple[int, int]:
        w = max(16, width)
        h = max(16, height)

        pixels = w * h
        if pixels < FORCED_API_IMAGE_MIN_PIXELS:
            scale = (FORCED_API_IMAGE_MIN_PIXELS / pixels) ** 0.5
            w = int(round(w * scale))
            h = int(round(h * scale))

        pixels = w * h
        if pixels > FORCED_API_IMAGE_MAX_PIXELS:
            scale = (FORCED_API_IMAGE_MAX_PIXELS / pixels) ** 0.5
            w = int(round(w * scale))
            h = int(round(h * scale))

        longest = max(w, h)
        if longest > FORCED_API_IMAGE_MAX_SIDE:
            scale = FORCED_API_IMAGE_MAX_SIDE / longest
            w = int(round(w * scale))
            h = int(round(h * scale))

        return max(16, w), max(16, h)

    def generate_image(
        self,
        prompt: str,
        negative_prompt: str,
        width: int,
        height: int,
        num_inference_steps: int,
        seed: int | None,
        num_images: int,
    ) -> list[str]:
        if self._generation.is_generation_cancelled():
            raise RuntimeError("Generation was cancelled")

        self._generation.update_progress("loading_model", 5, 0, num_inference_steps)
        zit = self._pipelines.load_zit_to_gpu()
        self._generation.update_progress("inference", 15, 0, num_inference_steps)

        if seed is None:
            seed = int(time.time()) % 2147483647

        outputs: list[str] = []
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

        for i in range(num_images):
            if self._generation.is_generation_cancelled():
                raise RuntimeError("Generation was cancelled")

            progress = 15 + int((i / num_images) * 80)
            self._generation.update_progress("inference", progress, i, num_images)

            result = zit.generate(
                prompt=prompt,
                negative_prompt=negative_prompt,
                height=height,
                width=width,
                guidance_scale=0.0,
                num_inference_steps=num_inference_steps,
                seed=seed + i,
            )

            output_path = self._outputs_dir / f"zit_image_{timestamp}_{uuid.uuid4().hex[:8]}.png"
            result.images[0].save(str(output_path))
            outputs.append(str(output_path))

        if self._generation.is_generation_cancelled():
            raise RuntimeError("Generation was cancelled")

        self._generation.update_progress("complete", 100, num_images, num_images)
        return outputs

    def _generate_via_api(
        self,
        *,
        prompt: str,
        negative_prompt: str,
        width: int,
        height: int,
        num_inference_steps: int,
        seed: int,
        num_images: int,
        image_model: str,
        reference_image_paths: list[str],
    ) -> GenerateImageResponse:
        generation_id = uuid.uuid4().hex[:8]
        output_paths: list[Path] = []
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        settings = self.state.app_settings.model_copy(deep=True)

        try:
            self._generation.start_api_generation(generation_id)
            self._generation.update_progress("validating_request", 5, None, None)

            api_key = settings.volc_api_key.strip()
            if not api_key:
                raise HTTPError(500, "VOLC_API_KEY_NOT_CONFIGURED")
            image_model_spec = FORCED_API_IMAGE_MODELS.get(image_model)
            if image_model_spec is None:
                raise HTTPError(400, "INVALID_FORCED_API_IMAGE_MODEL")
            model_id = image_model_spec["model_id"]
            reference_image_uris = self._resolve_reference_image_uris(
                api_key=api_key,
                reference_image_paths=reference_image_paths,
            )

            for idx in range(num_images):
                if self._generation.is_generation_cancelled():
                    raise RuntimeError("Generation was cancelled")

                inference_progress = 15 + int((idx / num_images) * 60)
                self._generation.update_progress("inference", inference_progress, None, None)
                image_bytes = self._image_provider_client.generate_text_to_image(
                    api_key=api_key,
                    model_id=model_id,
                    prompt=prompt,
                    negative_prompt=negative_prompt,
                    width=width,
                    height=height,
                    seed=seed + idx,
                    num_inference_steps=num_inference_steps,
                    reference_image_uris=reference_image_uris,
                )

                if self._generation.is_generation_cancelled():
                    raise RuntimeError("Generation was cancelled")

                download_progress = 75 + int(((idx + 1) / num_images) * 20)
                self._generation.update_progress("downloading_output", download_progress, None, None)

                output_path = self._outputs_dir / f"zit_api_image_{timestamp}_{uuid.uuid4().hex[:8]}.png"
                output_path.write_bytes(image_bytes)
                output_paths.append(output_path)

            self._generation.update_progress("complete", 100, None, None)
            self._generation.complete_generation([str(path) for path in output_paths])
            return GenerateImageResponse(status="complete", image_paths=[str(path) for path in output_paths])
        except HTTPError as e:
            self._generation.fail_generation(e.detail)
            raise
        except Exception as e:
            self._generation.fail_generation(str(e))
            if "cancelled" in str(e).lower():
                for path in output_paths:
                    path.unlink(missing_ok=True)
                logger.info("Image generation cancelled by user")
                return GenerateImageResponse(status="cancelled")
            raise HTTPError(500, str(e)) from e

    def _resolve_reference_image_uris(self, *, api_key: str, reference_image_paths: list[str]) -> list[str]:
        # Keep order stable, dedupe, and cap to match frontend.
        normalized_inputs: list[str] = []
        for raw in reference_image_paths:
            candidate = raw.strip()
            if not candidate:
                continue
            if candidate in normalized_inputs:
                continue
            normalized_inputs.append(candidate)
            if len(normalized_inputs) >= 4:
                break

        if not normalized_inputs:
            return []

        upload_file = getattr(self._image_provider_client, "upload_file", None)

        resolved_uris: list[str] = []
        total = len(normalized_inputs)
        for index, candidate in enumerate(normalized_inputs):
            self._generation.update_progress("uploading_image", 5 + int(((index + 1) / max(1, total)) * 8), None, None)
            parsed = urlparse(candidate)
            if parsed.path.endswith("/api/storia/asset"):
                original_url = parse_qs(parsed.query).get("url", [""])[0].strip()
                if original_url:
                    candidate = original_url

            if candidate.startswith("file://"):
                candidate = unquote(candidate[7:]) or candidate

            if candidate.startswith(("storage://", "http://", "https://", "data:")):
                resolved_uris.append(candidate)
                continue

            path = Path(candidate).expanduser()
            if not path.is_absolute():
                path = path.resolve()
            if not path.exists() or not path.is_file():
                raise HTTPError(400, f"REFERENCE_IMAGE_NOT_FOUND: {candidate}")

            # Prefer provider-managed upload when available, but gracefully fall back
            # to local file path (provider converts it to data URI) if upload endpoints
            # are unavailable in the current account/environment.
            if callable(upload_file):
                try:
                    uploaded_uri = upload_file(api_key=api_key, file_path=str(path))
                    resolved_uris.append(uploaded_uri)
                    continue
                except Exception as exc:
                    logger.warning(
                        "Reference image upload failed; falling back to direct local path payload: %s",
                        exc,
                    )

            resolved_uris.append(str(path))

        return resolved_uris
