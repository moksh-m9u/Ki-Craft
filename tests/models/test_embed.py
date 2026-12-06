"""Tests for the embedding client that calls the Hugging Face Space (no network calls)."""

import json

import httpx
import pytest

import src.models.embed as embed

URL = "https://owner-granite.hf.space"


def _client(monkeypatch, handler, batch_size=32):
    """Build a SpaceEmbeddings whose HTTP calls go to ``handler`` instead of the network."""
    real_client = httpx.Client
    monkeypatch.setattr(embed.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    return embed.SpaceEmbeddings(URL, "hf_token", batch_size=batch_size, timeout=5)


def _space(calls):
    """A fake Space: queues a job, then streams one vector per text, made from the text's length."""
    jobs = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer hf_token"
        if request.method == "POST":
            assert request.url.path == "/gradio_api/call/embed"
            texts = json.loads(json.loads(request.content)["data"][0])
            calls.append(texts)
            jobs["job1"] = [[float(len(t))] * 768 for t in texts]
            return httpx.Response(200, json={"event_id": "job1"})
        assert request.url.path == "/gradio_api/call/embed/job1"
        body = f"event: heartbeat\ndata: null\n\nevent: complete\ndata: {json.dumps([jobs['job1']])}\n\n"
        return httpx.Response(200, text=body)

    return handler


def test_embed_query_returns_one_vector(monkeypatch):
    calls = []
    vector = _client(monkeypatch, _space(calls)).embed_query("LM317")

    assert calls == [["LM317"]]
    assert vector == [5.0] * 768


def test_embed_documents_batches_and_keeps_order(monkeypatch):
    calls = []
    vectors = _client(monkeypatch, _space(calls), batch_size=2).embed_documents(["a", "bb", "ccc"])

    assert calls == [["a", "bb"], ["ccc"]]
    assert [v[0] for v in vectors] == [1.0, 2.0, 3.0]


def test_error_event_raises(monkeypatch):
    def handler(request):
        if request.method == "POST":
            return httpx.Response(200, json={"event_id": "job1"})
        return httpx.Response(200, text="event: error\ndata: null\n\n")

    with pytest.raises(embed.EmbeddingError, match="failed"):
        _client(monkeypatch, handler).embed_query("x")


def test_404_names_the_token(monkeypatch):
    with pytest.raises(embed.EmbeddingError, match="HF_TOKEN"):
        _client(monkeypatch, lambda request: httpx.Response(404)).embed_query("x")


def test_missing_token_is_named(monkeypatch):
    monkeypatch.setattr(embed, "HF_TOKEN", "")

    with pytest.raises(RuntimeError, match="HF_TOKEN"):
        embed.load_embedding_model()


def test_builds_the_client_from_settings(monkeypatch):
    monkeypatch.setattr(embed, "HF_TOKEN", "hf_token")

    client = embed.load_embedding_model()

    assert client.url == embed.EMBEDDING_SPACE_URL.rstrip("/")
    assert client.headers == {"Authorization": "Bearer hf_token"}
