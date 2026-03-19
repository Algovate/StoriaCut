"""Compatibility re-exports for service interfaces."""

from __future__ import annotations

from typing import Literal

from services.a2v_pipeline.a2v_pipeline import A2VPipeline
from services.fast_video_pipeline.fast_video_pipeline import FastVideoPipeline
from services.gpu_cleaner.gpu_cleaner import GpuCleaner
from services.gpu_info.gpu_info import GpuInfo, GpuTelemetryPayload
from services.http_client.http_client import HTTPClient, HttpResponseLike, HttpTimeoutError
from services.ic_lora_model_downloader.ic_lora_model_downloader import (
    IcLoraDownloadPayload,
    IcLoraModelDownloader,
    IcLoraModelPayload,
)
from services.ic_lora_pipeline.ic_lora_pipeline import IcLoraPipeline
from services.image_generation_pipeline.image_generation_pipeline import ImageGenerationPipeline
from services.provider_clients.provider_clients import (
    ImageProviderClient,
    RetakeClient,
    TextEncodingClient,
    VideoProviderClient,
)
from services.retake_pipeline.retake_pipeline import RetakePipeline
from services.model_downloader.model_downloader import ModelDownloader
from services.services_utils import JSONScalar, JSONValue
from services.task_runner.task_runner import TaskRunner
from services.text_encoder.text_encoder import TextEncoder
from services.video_processor.video_processor import VideoInfoPayload, VideoProcessor

VideoPipelineModelType = Literal["fast"]

__all__ = [
    "A2VPipeline",
    "JSONScalar",
    "JSONValue",
    "GpuTelemetryPayload",
    "VideoInfoPayload",
    "IcLoraModelPayload",
    "IcLoraDownloadPayload",
    "HttpTimeoutError",
    "HttpResponseLike",
    "HTTPClient",
    "ModelDownloader",
    "GpuCleaner",
    "GpuInfo",
    "VideoProcessor",
    "TaskRunner",
    "VideoPipelineModelType",
    "FastVideoPipeline",
    "VideoProviderClient",
    "ImageProviderClient",
    "TextEncodingClient",
    "RetakeClient",
    "ImageGenerationPipeline",
    "IcLoraPipeline",
    "IcLoraModelDownloader",
    "RetakePipeline",
    "TextEncoder",
]
