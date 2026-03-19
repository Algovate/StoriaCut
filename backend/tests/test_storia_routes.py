"""Tests for Storia proxy routes."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from _routes import storia as storia_routes


class _FakeResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        json_data: Any = None,
        text: str = "",
        headers: dict[str, str] | None = None,
        chunks: list[bytes] | None = None,
    ) -> None:
        self.status_code = status_code
        self._json_data = json_data
        self.text = text
        self.headers = headers or {}
        self._chunks = chunks or []
        self.closed = False

    @property
    def ok(self) -> bool:
        return self.status_code < 400

    def json(self) -> Any:
        return self._json_data

    def iter_content(self, chunk_size: int = 65536) -> Iterator[bytes]:
        del chunk_size
        for chunk in self._chunks:
            yield chunk

    def close(self) -> None:
        self.closed = True


def test_storia_session_uses_saved_token_when_header_missing(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen: dict[str, Any] = {}

    def fake_get(url: str, headers: dict[str, str], timeout: int) -> _FakeResponse:
        seen["url"] = url
        seen["headers"] = headers
        seen["timeout"] = timeout
        return _FakeResponse(status_code=200, json_data=[])

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get("/api/storia/session")
    assert response.status_code == 200
    assert response.json() == {"connected": True, "baseUrl": "https://storia.example"}
    assert seen["url"] == "https://storia.example/api/episodes"
    assert seen["headers"]["Authorization"] == "Bearer saved-token"
    assert seen["headers"]["Accept"] == "application/json"
    assert seen["timeout"] == 15


def test_storia_session_without_token_does_not_send_authorization(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = ""

    seen: dict[str, Any] = {}

    def fake_get(url: str, headers: dict[str, str], timeout: int) -> _FakeResponse:
        seen["url"] = url
        seen["headers"] = headers
        seen["timeout"] = timeout
        return _FakeResponse(status_code=200, json_data=[])

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get("/api/storia/session")
    assert response.status_code == 200
    assert "Authorization" not in seen["headers"]


def test_storia_session_returns_disconnected_for_401(client, monkeypatch) -> None:
    def fake_get(url: str, headers: dict[str, str], timeout: int) -> _FakeResponse:
        del url, headers, timeout
        return _FakeResponse(status_code=401, text="unauthorized")

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get("/api/storia/session")
    assert response.status_code == 200
    payload = response.json()
    assert payload["connected"] is False
    assert payload["baseUrl"] == "http://localhost:3000"


def test_storia_list_episodes_forwards_bearer_and_returns_json(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen: dict[str, Any] = {}

    def fake_get(url: str, headers: dict[str, str], timeout: int) -> _FakeResponse:
        seen["url"] = url
        seen["headers"] = headers
        seen["timeout"] = timeout
        return _FakeResponse(status_code=200, json_data=[{"id": "ep-1", "name": "Episode 1"}])

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get("/api/storia/episodes")
    assert response.status_code == 200
    assert response.json() == [{"id": "ep-1", "name": "Episode 1"}]
    assert seen["url"] == "https://storia.example/api/episodes"
    assert seen["headers"]["Authorization"] == "Bearer saved-token"
    assert seen["timeout"] == 20


def test_storia_token_with_bearer_prefix_is_normalized(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "  Bearer prefixed-token  "

    seen: dict[str, Any] = {}

    def fake_get(url: str, headers: dict[str, str], timeout: int) -> _FakeResponse:
        seen["url"] = url
        seen["headers"] = headers
        seen["timeout"] = timeout
        return _FakeResponse(status_code=200, json_data=[{"id": "ep-1", "name": "Episode 1"}])

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get("/api/storia/episodes")
    assert response.status_code == 200
    assert seen["headers"]["Authorization"] == "Bearer prefixed-token"


def test_storia_asset_forwards_bearer_and_range(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen: dict[str, Any] = {}

    def fake_get(
        url: str,
        headers: dict[str, str],
        timeout: tuple[int, int],
        stream: bool,
    ) -> _FakeResponse:
        seen["url"] = url
        seen["headers"] = headers
        seen["timeout"] = timeout
        seen["stream"] = stream
        return _FakeResponse(
            status_code=206,
            headers={
                "content-type": "image/jpeg",
                "content-range": "bytes 0-3/10",
                "accept-ranges": "bytes",
                "content-length": "4",
            },
            chunks=[b"test"],
        )

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get(
        "/api/storia/asset",
        params={"url": "/uploads/image.jpg", "base_url": "https://storia.example"},
        headers={"range": "bytes=0-3"},
    )
    assert response.status_code == 206
    assert response.content == b"test"
    assert seen["url"] == "https://storia.example/uploads/image.jpg"
    assert seen["headers"]["Authorization"] == "Bearer saved-token"
    assert seen["headers"]["Range"] == "bytes=0-3"
    assert seen["stream"] is True


def test_storia_asset_retries_with_configured_base_when_localhost_unreachable(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen_urls: list[str] = []

    def fake_get(
        url: str,
        headers: dict[str, str],
        timeout: tuple[int, int],
        stream: bool,
    ) -> _FakeResponse:
        del headers, timeout, stream
        seen_urls.append(url)
        if "localhost:3000" in url:
            raise storia_routes.requests.RequestException("connection refused")
        return _FakeResponse(
            status_code=200,
            headers={"content-type": "image/jpeg", "content-length": "4"},
            chunks=[b"test"],
        )

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get(
        "/api/storia/asset",
        params={
            "url": "http://localhost:3000/uploads/image.jpg",
            "base_url": "http://localhost:3000",
        },
    )

    assert response.status_code == 200
    assert response.content == b"test"
    assert seen_urls[0] == "http://localhost:3000/uploads/image.jpg"
    assert seen_urls[1] == "https://storia.example/uploads/image.jpg"


def test_storia_asset_rewrites_absolute_localhost_url_without_base_param(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen_urls: list[str] = []

    def fake_get(
        url: str,
        headers: dict[str, str],
        timeout: tuple[int, int],
        stream: bool,
    ) -> _FakeResponse:
        del headers, timeout, stream
        seen_urls.append(url)
        if "localhost:3000" in url:
            raise storia_routes.requests.RequestException("connection refused")
        return _FakeResponse(
            status_code=200,
            headers={"content-type": "image/jpeg", "content-length": "4"},
            chunks=[b"test"],
        )

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get(
        "/api/storia/asset",
        params={"url": "http://localhost:3000/uploads/image.jpg"},
    )

    assert response.status_code == 200
    assert response.content == b"test"
    assert seen_urls[0] == "http://localhost:3000/uploads/image.jpg"
    assert seen_urls[1] == "https://storia.example/uploads/image.jpg"


def test_storia_asset_retries_when_localhost_upstream_returns_502(client, test_state, monkeypatch) -> None:
    test_state.state.app_settings.storia_base_url = "https://storia.example"
    test_state.state.app_settings.storia_api_token = "saved-token"

    seen_urls: list[str] = []

    def fake_get(
        url: str,
        headers: dict[str, str],
        timeout: tuple[int, int],
        stream: bool,
    ) -> _FakeResponse:
        del headers, timeout, stream
        seen_urls.append(url)
        if "localhost:3000" in url:
            return _FakeResponse(status_code=502, text="bad gateway")
        return _FakeResponse(
            status_code=200,
            headers={"content-type": "image/jpeg", "content-length": "4"},
            chunks=[b"test"],
        )

    monkeypatch.setattr(storia_routes.requests, "get", fake_get)

    response = client.get(
        "/api/storia/asset",
        params={"url": "http://localhost:3000/uploads/image.jpg"},
    )

    assert response.status_code == 200
    assert response.content == b"test"
    assert seen_urls[0] == "http://localhost:3000/uploads/image.jpg"
    assert seen_urls[1] == "https://storia.example/uploads/image.jpg"
