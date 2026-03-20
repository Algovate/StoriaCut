"""Tests for MiniMax TTS routes."""

from __future__ import annotations

from pathlib import Path

from tests.fakes.services import FakeResponse


class TestTtsVoices:
    def test_get_voices_success(self, client, test_state, fake_services) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"
        fake_services.http.queue(
            "post",
            FakeResponse(
                status_code=200,
                json_payload={
                    "system_voice": [
                        {
                            "voice_id": "male-qn-qingse",
                            "voice_name": "青涩青年音色",
                            "description": ["test"],
                            "created_time": "1970-01-01",
                        }
                    ],
                    "base_resp": {"status_code": 0, "status_msg": "success"},
                },
            ),
        )

        r = client.post("/api/tts/voices", json={"voiceType": "all"})
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "success"
        assert len(body["voices"]) == 1
        assert body["voices"][0]["voiceId"] == "male-qn-qingse"
        assert body["voices"][0]["voiceType"] == "system"

    def test_get_voices_requires_key(self, client) -> None:
        r = client.post("/api/tts/voices", json={"voiceType": "all"})
        assert r.status_code == 400
        assert "MINIMAX_API_KEY_NOT_CONFIGURED" in r.json()["error"]

    def test_get_voices_upstream_auth_error(self, client, test_state, fake_services) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"
        fake_services.http.queue("post", FakeResponse(status_code=401, text="unauthorized"))

        r = client.post("/api/tts/voices", json={"voiceType": "all"})
        assert r.status_code == 502
        assert "401" in r.json()["error"]


class TestTtsSynthesize:
    def test_synthesize_success(self, client, test_state, fake_services) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"

        fake_services.http.queue(
            "post",
            FakeResponse(status_code=200, json_payload={"task_id": "task-123", "base_resp": {"status_code": 0}}),
        )
        fake_services.http.queue(
            "get",
            FakeResponse(
                status_code=200,
                json_payload={
                    "status": "success",
                    "file_id": "file-789",
                    "duration_ms": 1234,
                    "base_resp": {"status_code": 0},
                },
            ),
            FakeResponse(status_code=200, content=b"fake-mp3-bytes"),
        )

        r = client.post(
            "/api/tts/synthesize",
            json={
                "text": "你好，世界",
                "voiceId": "male-qn-qingse",
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "success"
        assert body["taskId"] == "task-123"
        assert body["fileId"] == "file-789"
        assert body["durationMs"] == 1234

        output_path = Path(body["audioPath"])
        assert output_path.exists()
        assert output_path.suffix == ".mp3"
        assert output_path.read_bytes() == b"fake-mp3-bytes"

    def test_synthesize_requires_key(self, client) -> None:
        r = client.post(
            "/api/tts/synthesize",
            json={"text": "hello", "voiceId": "male-qn-qingse"},
        )
        assert r.status_code == 400
        assert "MINIMAX_API_KEY_NOT_CONFIGURED" in r.json()["error"]

    def test_synthesize_rejects_too_long_text(self, client, test_state) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"
        text = "a" * 100_001

        r = client.post(
            "/api/tts/synthesize",
            json={"text": text, "voiceId": "male-qn-qingse"},
        )
        assert r.status_code == 400
        assert "too long" in r.json()["error"]

    def test_synthesize_rejects_non_zero_pitch(self, client, test_state) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"

        r = client.post(
            "/api/tts/synthesize",
            json={"text": "hello", "voiceId": "male-qn-qingse", "pitch": 1},
        )
        assert r.status_code == 400
        assert "PITCH_NOT_SUPPORTED_IN_MINIMAX_ASYNC" in r.json()["error"]

    def test_synthesize_query_timeout(self, client, test_state, fake_services) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"
        test_state.minimax_tts._max_poll_seconds = 1
        test_state.minimax_tts._poll_interval_seconds = 0.2

        fake_services.http.queue(
            "post",
            FakeResponse(status_code=200, json_payload={"task_id": "task-123", "base_resp": {"status_code": 0}}),
        )
        fake_services.http.queue(
            "get",
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=200, json_payload={"status": "processing", "base_resp": {"status_code": 0}}),
        )

        r = client.post(
            "/api/tts/synthesize",
            json={"text": "hello", "voiceId": "male-qn-qingse"},
        )
        assert r.status_code == 504
        assert "timed out" in r.json()["error"]

    def test_synthesize_download_failed(self, client, test_state, fake_services) -> None:
        test_state.state.app_settings.minimax_api_key = "minimax-key"

        fake_services.http.queue(
            "post",
            FakeResponse(status_code=200, json_payload={"task_id": "task-123", "base_resp": {"status_code": 0}}),
        )
        fake_services.http.queue(
            "get",
            FakeResponse(status_code=200, json_payload={"status": "success", "file_id": "file-789", "base_resp": {"status_code": 0}}),
            FakeResponse(status_code=500, text="download failed"),
        )

        r = client.post(
            "/api/tts/synthesize",
            json={"text": "hello", "voiceId": "male-qn-qingse"},
        )
        assert r.status_code == 502
        assert "download failed" in r.json()["error"]
