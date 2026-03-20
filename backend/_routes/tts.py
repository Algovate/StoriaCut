"""Route handlers for MiniMax TTS APIs."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from api_types import (
    GetTtsVoicesRequest,
    GetTtsVoicesResponse,
    SynthesizeTtsRequest,
    SynthesizeTtsResponse,
)
from app_handler import AppHandler
from state import get_state_service

router = APIRouter(prefix="/api/tts", tags=["tts"])


@router.post("/voices", response_model=GetTtsVoicesResponse)
def route_get_tts_voices(
    req: GetTtsVoicesRequest,
    handler: AppHandler = Depends(get_state_service),
) -> GetTtsVoicesResponse:
    return handler.minimax_tts.get_voices(req)


@router.post("/synthesize", response_model=SynthesizeTtsResponse)
def route_synthesize_tts(
    req: SynthesizeTtsRequest,
    handler: AppHandler = Depends(get_state_service),
) -> SynthesizeTtsResponse:
    return handler.minimax_tts.synthesize(req)
