"""Tests for GET /api/settings and POST /api/settings."""

from __future__ import annotations

import json

from state.app_settings import AppSettings, UpdateSettingsRequest
from state import build_initial_state
from app_handler import ServiceBundle
from tests.fakes.services import FakeServices


class TestGetSettings:
    def test_default_settings(self, client, default_app_settings):
        r = client.get("/api/settings")
        assert r.status_code == 200
        data = r.json()
        assert data["useTorchCompile"] is False
        assert data["loadOnStartup"] is False
        assert data["hasVolcApiKey"] is False
        assert data["hasYunwuApiKey"] is False
        assert data["hasMinimaxApiKey"] is False
        assert data["yunwuTaskTimeoutSeconds"] == 900
        assert data["userPrefersApiVideoGenerations"] is False
        assert data["useLocalTextEncoder"] is False
        assert data["fastModel"] == {"useUpscaler": True}
        assert data["proModel"] == {"steps": 20, "useUpscaler": True}
        assert data["promptCacheSize"] == 100
        assert data["promptEnhancerEnabledT2V"] is True
        assert data["promptEnhancerEnabledI2V"] is False
        assert data["hasGeminiApiKey"] is False
        assert data["hasStoriaApiToken"] is False
        assert data["storiaBaseUrl"] == ""
        assert data["seedLocked"] is False
        assert data["lockedSeed"] == 42
        assert "volcApiKey" not in data
        assert "geminiApiKey" not in data
        assert "storiaApiToken" not in data

    def test_reflects_changed_settings(self, client, test_state):
        test_state.state.app_settings.use_torch_compile = True
        r = client.get("/api/settings")
        assert r.json()["useTorchCompile"] is True

    def test_has_api_key_true_when_set(self, client, test_state):
        test_state.state.app_settings.volc_api_key = "test-key-123"
        r = client.get("/api/settings")
        data = r.json()
        assert data["hasVolcApiKey"] is True
        assert "volcApiKey" not in data

    def test_has_yunwu_api_key_true_when_set(self, client, test_state):
        test_state.state.app_settings.yunwu_api_key = "test-yunwu-123"
        r = client.get("/api/settings")
        data = r.json()
        assert data["hasYunwuApiKey"] is True

    def test_has_minimax_api_key_true_when_set(self, client, test_state):
        test_state.state.app_settings.minimax_api_key = "test-minimax-123"
        r = client.get("/api/settings")
        data = r.json()
        assert data["hasMinimaxApiKey"] is True


class TestPostSettings:
    def test_update_single_field(self, client, test_state):
        r = client.post("/api/settings", json={"useTorchCompile": True})
        assert r.status_code == 200
        assert test_state.state.app_settings.use_torch_compile is True

    def test_update_multiple_fields(self, client, test_state):
        r = client.post("/api/settings", json={"useTorchCompile": True, "loadOnStartup": True})
        assert r.status_code == 200
        assert test_state.state.app_settings.use_torch_compile is True
        assert test_state.state.app_settings.load_on_startup is True

    def test_update_fast_model(self, client, test_state):
        r = client.post("/api/settings", json={"fastModel": {"useUpscaler": False}})
        assert r.status_code == 200
        assert test_state.state.app_settings.fast_model.use_upscaler is False

    def test_update_pro_model(self, client, test_state):
        r = client.post("/api/settings", json={"proModel": {"steps": 30, "useUpscaler": False}})
        assert r.status_code == 200
        assert test_state.state.app_settings.pro_model.steps == 30
        assert test_state.state.app_settings.pro_model.use_upscaler is False

    def test_deep_partial_patch_preserves_nested_fields(self, client, test_state):
        assert test_state.state.app_settings.pro_model.use_upscaler is True
        r = client.post("/api/settings", json={"proModel": {"steps": 30}})
        assert r.status_code == 200
        assert test_state.state.app_settings.pro_model.steps == 30
        assert test_state.state.app_settings.pro_model.use_upscaler is True

    def test_prompt_cache_size_clamped_max(self, client, test_state):
        r = client.post("/api/settings", json={"promptCacheSize": 5000})
        assert r.status_code == 200
        assert test_state.state.app_settings.prompt_cache_size <= 1000

    def test_prompt_cache_size_clamped_min(self, client, test_state):
        r = client.post("/api/settings", json={"promptCacheSize": -10})
        assert r.status_code == 200
        assert test_state.state.app_settings.prompt_cache_size >= 0

    def test_locked_seed_clamped_range(self, client, test_state):
        r = client.post("/api/settings", json={"lockedSeed": 9_999_999_999})
        assert r.status_code == 200
        assert test_state.state.app_settings.locked_seed == 2_147_483_647

    def test_prompt_cache_shrinks_cache(self, client, test_state):
        te = test_state.state.text_encoder
        assert te is not None
        for i in range(5):
            te.prompt_cache[(f"key_{i}", False)] = f"value_{i}"  # type: ignore[assignment]

        r = client.post("/api/settings", json={"promptCacheSize": 2})
        assert r.status_code == 200
        assert len(te.prompt_cache) <= 2

    def test_update_api_keys(self, client, test_state):
        r = client.post(
            "/api/settings",
            json={
                "volcApiKey": "volc-key-abc",
                "yunwuApiKey": "yunwu-key-123",
                "minimaxApiKey": "minimax-key-000",
                "geminiApiKey": "gemini-key-xyz",
            },
        )
        assert r.status_code == 200
        assert test_state.state.app_settings.volc_api_key == "volc-key-abc"
        assert test_state.state.app_settings.yunwu_api_key == "yunwu-key-123"
        assert test_state.state.app_settings.minimax_api_key == "minimax-key-000"
        assert test_state.state.app_settings.gemini_api_key == "gemini-key-xyz"

    def test_update_user_prefers_api_video_generations(self, client, test_state):
        r = client.post("/api/settings", json={"userPrefersApiVideoGenerations": True})
        assert r.status_code == 200
        assert test_state.state.app_settings.user_prefers_api_video_generations is True

    def test_update_yunwu_task_timeout_seconds(self, client, test_state):
        r = client.post("/api/settings", json={"yunwuTaskTimeoutSeconds": 900})
        assert r.status_code == 200
        assert test_state.state.app_settings.yunwu_task_timeout_seconds == 900

    def test_update_yunwu_task_timeout_seconds_clamped(self, client, test_state):
        r = client.post("/api/settings", json={"yunwuTaskTimeoutSeconds": 30})
        assert r.status_code == 200
        assert test_state.state.app_settings.yunwu_task_timeout_seconds == 300

    def test_update_storia_base_url(self, client, test_state):
        r = client.post("/api/settings", json={"storiaBaseUrl": "http://localhost:3010"})
        assert r.status_code == 200
        assert test_state.state.app_settings.storia_base_url == "http://localhost:3010"

    def test_update_storia_api_token(self, client, test_state):
        r = client.post("/api/settings", json={"storiaApiToken": "storia-token-abc"})
        assert r.status_code == 200
        assert test_state.state.app_settings.storia_api_token == "storia-token-abc"

    def test_empty_string_does_not_erase_key(self, client, test_state):
        test_state.state.app_settings.volc_api_key = "real-key"
        r = client.post("/api/settings", json={"volcApiKey": ""})
        assert r.status_code == 200
        assert test_state.state.app_settings.volc_api_key == "real-key"

    def test_empty_string_does_not_erase_minimax_key(self, client, test_state):
        test_state.state.app_settings.minimax_api_key = "real-minimax-key"
        r = client.post("/api/settings", json={"minimaxApiKey": ""})
        assert r.status_code == 200
        assert test_state.state.app_settings.minimax_api_key == "real-minimax-key"

    def test_omitted_key_does_not_erase_key(self, client, test_state):
        test_state.state.app_settings.volc_api_key = "real-key"
        r = client.post("/api/settings", json={"useTorchCompile": True})
        assert r.status_code == 200
        assert test_state.state.app_settings.volc_api_key == "real-key"

    def test_unknown_field_rejected(self, client):
        r = client.post("/api/settings", json={"unknownSetting": True})
        assert r.status_code == 422


class TestSettingsPersistence:
    def _new_state(self, test_state, default_app_settings):
        fake_services = FakeServices()
        bundle = ServiceBundle(
            http=fake_services.http,
            gpu_cleaner=fake_services.gpu_cleaner,
            model_downloader=fake_services.model_downloader,
            gpu_info=fake_services.gpu_info,
            video_processor=fake_services.video_processor,
            text_encoder=fake_services.text_encoder,
            task_runner=fake_services.task_runner,
            video_provider_client=fake_services.video_provider_client,
            image_provider_client=fake_services.zit_api_client,
            retake_client=fake_services.video_provider_client,
            fast_video_pipeline_class=type(fake_services.fast_video_pipeline),
            image_generation_pipeline_class=type(fake_services.image_generation_pipeline),
            ic_lora_pipeline_class=type(fake_services.ic_lora_pipeline),
            a2v_pipeline_class=type(fake_services.a2v_pipeline),
            retake_pipeline_class=type(fake_services.retake_pipeline),
            ic_lora_model_downloader=fake_services.ic_lora_model_downloader,
        )
        return build_initial_state(test_state.config, default_app_settings.model_copy(deep=True), service_bundle=bundle)

    def test_load_settings_clamps_from_disk(self, test_state, default_app_settings):
        test_state.config.settings_file.write_text(
            json.dumps(
                {
                    "prompt_cache_size": 5000,
                    "locked_seed": -55,
                    "pro_model": {"steps": 999},
                }
            ),
            encoding="utf-8",
        )

        loaded = self._new_state(test_state, default_app_settings)
        assert loaded.state.app_settings.prompt_cache_size == 1000
        assert loaded.state.app_settings.locked_seed == 0
        assert loaded.state.app_settings.pro_model.steps == 100

    def test_legacy_prompt_enhancer_key_migrates(self, test_state, default_app_settings):
        test_state.config.settings_file.write_text(
            json.dumps({"prompt_enhancer_enabled": False}),
            encoding="utf-8",
        )

        loaded = self._new_state(test_state, default_app_settings)
        assert loaded.state.app_settings.prompt_enhancer_enabled_t2v is False
        assert loaded.state.app_settings.prompt_enhancer_enabled_i2v is False

    def test_user_prefers_api_video_generations_persists(self, client, test_state, default_app_settings):
        r = client.post("/api/settings", json={"userPrefersApiVideoGenerations": True})
        assert r.status_code == 200
        assert test_state.state.app_settings.user_prefers_api_video_generations is True

        loaded = self._new_state(test_state, default_app_settings)
        assert loaded.state.app_settings.user_prefers_api_video_generations is True

    def test_storia_base_url_persists(self, client, test_state, default_app_settings):
        r = client.post("/api/settings", json={"storiaBaseUrl": "http://localhost:3010"})
        assert r.status_code == 200
        assert test_state.state.app_settings.storia_base_url == "http://localhost:3010"

        loaded = self._new_state(test_state, default_app_settings)
        assert loaded.state.app_settings.storia_base_url == "http://localhost:3010"

    def test_storia_api_token_persists(self, client, test_state, default_app_settings):
        r = client.post("/api/settings", json={"storiaApiToken": "storia-token-abc"})
        assert r.status_code == 200
        assert test_state.state.app_settings.storia_api_token == "storia-token-abc"

        loaded = self._new_state(test_state, default_app_settings)
        assert loaded.state.app_settings.storia_api_token == "storia-token-abc"


class TestSettingsSchemaDrift:
    def test_update_request_tracks_app_settings_fields(self):
        assert set(AppSettings.model_fields) == set(UpdateSettingsRequest.model_fields)
