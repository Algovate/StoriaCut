"""Backend proxy routes for Storia authentication and episode APIs."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, urlencode, urljoin, urlparse
import logging

import requests
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse

from app_handler import AppHandler
from state import get_state_service

router = APIRouter(prefix="/api/storia", tags=["storia"])
logger = logging.getLogger(__name__)

DEFAULT_STORIA_BASE_URL = "http://localhost:3000"
DEFAULT_EPISODE_RELATION_EXPAND = ",".join(
    [
        "panels",
        "panelCharacters",
        "panelItems",
        "characters",
        "items",
        "episodeCharacters",
        "episodeItems",
        "series",
    ]
)


def _normalize_base_url(base_url: str | None, handler: AppHandler) -> str:
    configured = (base_url or handler.settings.get_settings_snapshot().storia_base_url or "").strip()
    if not configured:
        configured = DEFAULT_STORIA_BASE_URL
    return configured.rstrip("/")


def _normalize_token_value(token: str) -> str:
    value = token.strip()
    if not value:
        return ""
    if value[:7].lower() == "bearer ":
        return value[7:].strip()
    return value


def _resolve_storia_bearer_token(handler: AppHandler) -> str | None:
    configured = handler.settings.get_settings_snapshot().storia_api_token
    if isinstance(configured, str):
        normalized = _normalize_token_value(configured)
        if normalized:
            return normalized
    return None


def _build_headers(handler: AppHandler) -> dict[str, str]:
    headers = {"Accept": "application/json"}
    bearer = _resolve_storia_bearer_token(handler)
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    return headers


def _request_storia(
    *,
    url: str,
    headers: dict[str, str],
    timeout: int | tuple[int, int],
    request_error_detail: str,
    stream: bool = False,
) -> requests.Response:
    request_kwargs: dict[str, object] = {
        "headers": headers,
        "timeout": timeout,
    }
    if stream:
        request_kwargs["stream"] = True
    try:
        return requests.get(url, **request_kwargs)
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"{request_error_detail}: {exc}") from exc


def _get_json_from_storia(
    *,
    url: str,
    headers: dict[str, str],
    timeout: int,
    request_error_detail: str,
    response_error_detail: str,
) -> object:
    response = _request_storia(
        url=url,
        headers=headers,
        timeout=timeout,
        request_error_detail=request_error_detail,
    )
    if not response.ok:
        raise HTTPException(status_code=response.status_code, detail=response.text or response_error_detail)
    return response.json()


def _dump_episode_payload(*, episode_id: str, payload: object) -> None:
    try:
        logs_root = Path.home() / "Library" / "Application Support" / "LTXDesktop" / "logs" / "storia-dumps"
        logs_root.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_episode = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in episode_id)
        file_path = logs_root / f"episode_{safe_episode}_{timestamp}.json"
        file_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        logger.info("Storia episode payload dumped: episode_id=%s path=%s", episode_id, str(file_path))
    except Exception as exc:
        logger.warning("Failed to dump Storia episode payload: episode_id=%s error=%s", episode_id, exc)


def _build_episode_relation_query_params(include: str | None, expand: str | None) -> str:
    effective_include = (include or "").strip() or DEFAULT_EPISODE_RELATION_EXPAND
    effective_expand = (expand or "").strip() or DEFAULT_EPISODE_RELATION_EXPAND
    return urlencode({"include": effective_include, "expand": effective_expand})


def _build_asset_headers(*, resolved_base_url: str, range_header: str | None, handler: AppHandler) -> dict[str, str]:
    headers: dict[str, str] = {
        # Asset endpoint is also used for video/audio; avoid image-only Accept.
        "Accept": "*/*",
        "Referer": f"{resolved_base_url}/",
    }
    bearer = _resolve_storia_bearer_token(handler)
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"
    if isinstance(range_header, str) and range_header.strip():
        headers["Range"] = range_header.strip()
    return headers


def _retarget_asset_url_to_base(*, original_url: str, from_base_url: str, to_base_url: str) -> str:
    trimmed = original_url.strip()
    if not trimmed:
        return trimmed
    if trimmed == from_base_url:
        return to_base_url
    from_prefix = f"{from_base_url}/"
    if trimmed.startswith(from_prefix):
        return f"{to_base_url}/{trimmed[len(from_prefix):]}"
    return trimmed


def _is_local_hostname(hostname: str | None) -> bool:
    if not hostname:
        return False
    host = hostname.lower()
    return host in {"localhost", "127.0.0.1", "::1"}


def _retarget_absolute_url_to_base(*, absolute_url: str, to_base_url: str) -> str:
    parsed = urlparse(absolute_url)
    to_parsed = urlparse(to_base_url)
    if parsed.scheme not in {"http", "https"}:
        return absolute_url
    if to_parsed.scheme not in {"http", "https"} or not to_parsed.netloc:
        return absolute_url
    return f"{to_parsed.scheme}://{to_parsed.netloc}{parsed.path}{parsed.query and ('?' + parsed.query) or ''}{parsed.fragment and ('#' + parsed.fragment) or ''}"


@router.get("/session")
def route_storia_session(
    base_url: str | None = Query(default=None),
    handler: AppHandler = Depends(get_state_service),
) -> dict[str, object | None]:
    resolved_base_url = _normalize_base_url(base_url, handler)
    response = _request_storia(
        url=f"{resolved_base_url}/api/episodes",
        headers=_build_headers(handler),
        timeout=15,
        request_error_detail="Failed to reach Storia",
    )

    if response.status_code in (401, 403):
        return {"connected": False, "baseUrl": resolved_base_url}

    if not response.ok:
        raise HTTPException(status_code=response.status_code, detail=response.text or "Storia session request failed")

    return {"connected": True, "baseUrl": resolved_base_url}


@router.get("/episodes")
def route_storia_list_episodes(
    base_url: str | None = Query(default=None),
    handler: AppHandler = Depends(get_state_service),
) -> object:
    resolved_base_url = _normalize_base_url(base_url, handler)
    return _get_json_from_storia(
        url=f"{resolved_base_url}/api/episodes",
        headers=_build_headers(handler),
        timeout=20,
        request_error_detail="Failed to reach Storia episodes endpoint",
        response_error_detail="Storia episodes request failed",
    )


@router.get("/episodes/{episode_id}")
def route_storia_get_episode(
    episode_id: str,
    base_url: str | None = Query(default=None),
    include: str | None = Query(default=None),
    expand: str | None = Query(default=None),
    debug_dump: bool = Query(default=False),
    handler: AppHandler = Depends(get_state_service),
) -> object:
    resolved_base_url = _normalize_base_url(base_url, handler)
    safe_id = quote(episode_id, safe="")
    query_params = _build_episode_relation_query_params(include, expand)
    payload = _get_json_from_storia(
        url=f"{resolved_base_url}/api/episodes/{safe_id}?{query_params}",
        headers=_build_headers(handler),
        timeout=20,
        request_error_detail="Failed to reach Storia episode endpoint",
        response_error_detail="Storia episode request failed",
    )
    if debug_dump:
        _dump_episode_payload(episode_id=episode_id, payload=payload)
    return payload


@router.get("/asset")
def route_storia_asset(
    request: Request,
    url: str = Query(...),
    base_url: str | None = Query(default=None),
    handler: AppHandler = Depends(get_state_service),
) -> Response:
    resolved_base_url = _normalize_base_url(base_url, handler)
    configured_base_url = _normalize_base_url(None, handler)
    target_url = urljoin(f"{resolved_base_url}/", url)
    if not target_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Invalid asset URL")

    request_headers = _build_asset_headers(
        resolved_base_url=resolved_base_url,
        range_header=request.headers.get("range"),
        handler=handler,
    )

    logger.info(
        "Storia asset proxy request: target=%s range=%s",
        target_url[:300],
        request_headers.get("Range", ""),
    )

    response: requests.Response | None = None
    target_host = urlparse(target_url).hostname
    configured_host = urlparse(configured_base_url).hostname
    can_retry_with_configured_base = _is_local_hostname(target_host) and not _is_local_hostname(configured_host)
    try:
        response = _request_storia(
            url=target_url,
            headers=request_headers,
            timeout=(10, 120),
            request_error_detail="Failed to fetch Storia asset",
            stream=True,
        )
    except HTTPException:
        if not can_retry_with_configured_base:
            raise
        raw_input_url = url.strip()
        if raw_input_url.startswith(("http://", "https://")) and _is_local_hostname(urlparse(raw_input_url).hostname):
            retry_url_input = _retarget_absolute_url_to_base(
                absolute_url=raw_input_url,
                to_base_url=configured_base_url,
            )
        else:
            retry_url_input = _retarget_asset_url_to_base(
                original_url=url,
                from_base_url=resolved_base_url,
                to_base_url=configured_base_url,
            )
        retry_target_url = urljoin(f"{configured_base_url}/", retry_url_input)
        retry_headers = _build_asset_headers(
            resolved_base_url=configured_base_url,
            range_header=request.headers.get("range"),
            handler=handler,
        )
        logger.info(
            "Storia asset proxy retry with configured base: target=%s",
            retry_target_url[:300],
        )
        response = _request_storia(
            url=retry_target_url,
            headers=retry_headers,
            timeout=(10, 120),
            request_error_detail="Failed to fetch Storia asset",
            stream=True,
        )
        target_url = retry_target_url
        request_headers = retry_headers

    if can_retry_with_configured_base and response.status_code >= 500:
        response.close()
        raw_input_url = url.strip()
        if raw_input_url.startswith(("http://", "https://")) and _is_local_hostname(urlparse(raw_input_url).hostname):
            retry_url_input = _retarget_absolute_url_to_base(
                absolute_url=raw_input_url,
                to_base_url=configured_base_url,
            )
        else:
            retry_url_input = _retarget_asset_url_to_base(
                original_url=url,
                from_base_url=resolved_base_url,
                to_base_url=configured_base_url,
            )
        retry_target_url = urljoin(f"{configured_base_url}/", retry_url_input)
        retry_headers = _build_asset_headers(
            resolved_base_url=configured_base_url,
            range_header=request.headers.get("range"),
            handler=handler,
        )
        logger.info(
            "Storia asset proxy retry after upstream 5xx: first_status=%s retry_target=%s",
            response.status_code,
            retry_target_url[:300],
        )
        response = _request_storia(
            url=retry_target_url,
            headers=retry_headers,
            timeout=(10, 120),
            request_error_detail="Failed to fetch Storia asset",
            stream=True,
        )
        target_url = retry_target_url
        request_headers = retry_headers

    if response.status_code >= 400:
        logger.warning(
            "Storia asset proxy upstream error: status=%s content_type=%s detail=%s",
            response.status_code,
            response.headers.get("content-type", ""),
            (response.text or "")[:500],
        )
        raise HTTPException(status_code=response.status_code, detail=response.text or "Storia asset request failed")

    logger.info(
        "Storia asset proxy upstream success: status=%s content_type=%s content_range=%s content_length=%s",
        response.status_code,
        response.headers.get("content-type", ""),
        response.headers.get("content-range", ""),
        response.headers.get("content-length", ""),
    )

    passthrough_headers: dict[str, str] = {"Cache-Control": "private, max-age=300"}
    for key in ("content-range", "accept-ranges", "content-length", "content-disposition"):
        value = response.headers.get(key)
        if isinstance(value, str) and value:
            passthrough_headers[key] = value

    def iter_content():
        try:
            for chunk in response.iter_content(chunk_size=64 * 1024):
                if chunk:
                    yield chunk
        finally:
            response.close()

    return StreamingResponse(
        iter_content(),
        status_code=response.status_code,
        media_type=response.headers.get("content-type") or "application/octet-stream",
        headers=passthrough_headers,
    )
