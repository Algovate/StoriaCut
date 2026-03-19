"""Route handler for subtitle transcription APIs."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from api_types import (
    TranscribeSubtitlesRequest,
    TranscribeSubtitlesResponse,
)
from app_handler import AppHandler
from state import get_state_service

router = APIRouter(prefix="/api/subtitles", tags=["subtitles"])


@router.post("/transcribe", response_model=TranscribeSubtitlesResponse)
def route_transcribe_subtitles(
    req: TranscribeSubtitlesRequest,
    handler: AppHandler = Depends(get_state_service),
) -> TranscribeSubtitlesResponse:
    return handler.subtitle_transcription.transcribe(req)
