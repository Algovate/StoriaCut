"""Tests for /api/subtitles/transcribe."""

from __future__ import annotations

import wave
from pathlib import Path


def _make_wav(path: Path) -> str:
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(16000)
        f.writeframes(b"\x00\x00" * 1600)
    return str(path)


class TestSubtitlesTranscription:
    def test_local_mode_success(self, client, test_state, tmp_path):
        audio_path = _make_wav(tmp_path / "audio.wav")

        def _fake_local_asr(_path: str, **_kwargs: object):
            return {"chunks": [{"timestamp": [0.0, 1.2], "text": "local text"}]}

        test_state.subtitle_transcription._get_local_asr = lambda: _fake_local_asr

        r = client.post(
            "/api/subtitles/transcribe",
            json={"audioPath": audio_path},
        )

        assert r.status_code == 200
        payload = r.json()
        assert payload["engine_used"] == "local"
        assert payload["segments"][0]["text"] == "local text"

    def test_local_asr_failure_returns_500(self, client, test_state, tmp_path):
        audio_path = _make_wav(tmp_path / "audio.wav")
        test_state.subtitle_transcription._get_local_asr = lambda: (_ for _ in ()).throw(RuntimeError("asr unavailable"))
        r = client.post("/api/subtitles/transcribe", json={"audioPath": audio_path})
        assert r.status_code == 500
        assert "Local subtitle transcription failed" in r.json()["error"]

    def test_invalid_audio_path(self, client):
        r = client.post(
            "/api/subtitles/transcribe",
            json={"audioPath": "/nonexistent/audio.wav"},
        )
        assert r.status_code == 400
