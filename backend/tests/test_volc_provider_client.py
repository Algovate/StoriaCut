"""Unit tests for Volc provider client."""

from __future__ import annotations

from services.volc_provider.volc_provider_client_impl import VolcProviderClientImpl
from tests.fakes.services import FakeHTTPClient, FakeResponse


def test_upload_file_falls_back_to_secondary_endpoint(tmp_path) -> None:
    media = tmp_path / "input.png"
    media.write_bytes(b"fake-image")

    http = FakeHTTPClient()
    http.queue(
        "post",
        FakeResponse(
            status_code=404,
            text='{"error":{"code":"InvalidAction","message":"The specified action is invalid"}}',
        ),
    )
    http.queue(
        "post",
        FakeResponse(
            status_code=200,
            json_payload={
                "upload_url": "https://upload.example.com/input.png",
                "storage_uri": "storage://input/123",
                "required_headers": {"x-ms-blob-type": "BlockBlob"},
            },
        ),
    )
    http.queue("put", FakeResponse(status_code=200))

    client = VolcProviderClientImpl(http=http, volc_api_base_url="https://ark.cn-beijing.volces.com/api/v3")
    out = client.upload_file(api_key="test-key", file_path=str(media))

    assert out == "storage://input/123"
    assert len(http.calls) == 3
    assert http.calls[0].url.endswith("/api/v3/files/upload")
    assert http.calls[1].url.endswith("/api/v3/uploads")
    assert http.calls[2].url == "https://upload.example.com/input.png"


def test_upload_file_reports_all_attempted_endpoints(tmp_path) -> None:
    media = tmp_path / "input.wav"
    media.write_bytes(b"fake-audio")

    http = FakeHTTPClient()
    http.queue("post", FakeResponse(status_code=404, text="missing"))
    http.queue("post", FakeResponse(status_code=404, text="missing2"))

    client = VolcProviderClientImpl(http=http, volc_api_base_url="https://ark.cn-beijing.volces.com/api/v3")

    try:
        client.upload_file(api_key="test-key", file_path=str(media))
        assert False, "Expected upload_file to raise"
    except RuntimeError as exc:
        msg = str(exc)
        assert "Tried endpoints" in msg
        assert "/files/upload" in msg
        assert "/uploads" in msg


def test_generate_text_to_video_retries_lite_model_with_pro_on_not_found() -> None:
    http = FakeHTTPClient()
    http.queue(
        "post",
        FakeResponse(
            status_code=404,
            text='{"error":{"code":"InvalidEndpointOrModel.NotFound","message":"The model or endpoint does not exist"}}',
        ),
    )
    http.queue("post", FakeResponse(status_code=200, json_payload={"id": "task_123"}))
    http.queue(
        "get",
        FakeResponse(
            status_code=200,
            json_payload={"status": "succeeded", "content": {"video_url": "https://cdn.example.com/out.mp4"}},
        ),
    )
    http.queue("get", FakeResponse(status_code=200, content=b"video-bytes"))

    client = VolcProviderClientImpl(http=http, volc_api_base_url="https://ark.cn-beijing.volces.com/api/v3")
    out = client.generate_text_to_video(
        api_key="test-key",
        prompt="A city",
        negative_prompt="blurry",
        model="seedance-1-5-lite",
        resolution="1920x1080",
        duration=6.0,
        fps=24.0,
        generate_audio=False,
    )

    assert out == b"video-bytes"
    first_submit = http.calls[0]
    second_submit = http.calls[1]
    assert first_submit.json_payload is not None
    assert second_submit.json_payload is not None
    assert first_submit.json_payload["negative_prompt"] == "blurry"
    assert second_submit.json_payload["negative_prompt"] == "blurry"
    assert first_submit.json_payload["model"] == "doubao-seedance-1-5-lite-t2v-250428"
    assert second_submit.json_payload["model"] == "doubao-seedance-1-5-pro-251215"


def test_generate_image_to_video_sends_first_and_last_frame_roles() -> None:
    http = FakeHTTPClient()
    http.queue("post", FakeResponse(status_code=200, json_payload={"id": "task_123"}))
    http.queue(
        "get",
        FakeResponse(
            status_code=200,
            json_payload={"status": "succeeded", "content": {"video_url": "https://cdn.example.com/out.mp4"}},
        ),
    )
    http.queue("get", FakeResponse(status_code=200, content=b"video-bytes"))

    client = VolcProviderClientImpl(http=http, volc_api_base_url="https://ark.cn-beijing.volces.com/api/v3")
    out = client.generate_image_to_video(
        api_key="test-key",
        prompt="Bridge start to end",
        negative_prompt="artifact",
        image_uri="storage://image/start",
        end_image_uri="storage://image/end",
        model="seedance-1-5-pro",
        resolution="1920x1080",
        duration=8.0,
        fps=25.0,
        generate_audio=False,
    )

    assert out == b"video-bytes"
    submit = http.calls[0]
    assert submit.json_payload is not None
    assert submit.json_payload["negative_prompt"] == "artifact"
    content = submit.json_payload["content"]
    assert content[1]["role"] == "first_frame"
    assert content[1]["image_url"]["url"] == "storage://image/start"
    assert content[2]["role"] == "last_frame"
    assert content[2]["image_url"]["url"] == "storage://image/end"


def test_generate_text_to_image_with_reference_images_sends_multimodal_content() -> None:
    http = FakeHTTPClient()
    http.queue(
        "post",
        FakeResponse(
            status_code=200,
            json_payload={"data": [{"url": "https://cdn.example.com/out.png"}]},
        ),
    )
    http.queue("get", FakeResponse(status_code=200, content=b"image-bytes"))

    client = VolcProviderClientImpl(http=http, volc_api_base_url="https://ark.cn-beijing.volces.com/api/v3")
    out = client.generate_text_to_image(
        api_key="test-key",
        model_id="doubao-seedream-4-5-251128",
        prompt="A portrait",
        width=1024,
        height=1024,
        seed=1,
        num_inference_steps=4,
        reference_image_uris=["storage://image/1", "https://example.com/ref2.png"],
    )

    assert out == b"image-bytes"
    submit = http.calls[0]
    assert submit.json_payload is not None
    content = submit.json_payload["content"]
    assert content[0]["type"] == "text"
    assert content[0]["text"] == "A portrait"
    assert content[1]["image_url"]["url"] == "storage://image/1"
    assert content[2]["image_url"]["url"] == "https://example.com/ref2.png"


def test_supports_end_frame_constraint_for_seedance_pro_only() -> None:
    client = VolcProviderClientImpl(http=FakeHTTPClient())
    assert client.supports_end_frame_constraint(model="seedance-1-5-pro") is True
    assert client.supports_end_frame_constraint(model="doubao-seedance-1-5-pro-251215") is True
    assert client.supports_end_frame_constraint(model="seedance-1-5-lite") is False
