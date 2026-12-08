"""Offline tests for ``GET /v1/documents`` and a document's PDF.

The app runs with fakes for the store and the models; see ``conftest.py``.
"""

from __future__ import annotations

import pytest

import api.service
from src.pdfs import StorageNotConfiguredError


def test_stream_replaces_get_and_documents_the_shared_body(client):
    assert client.get("/v1/query/stream", params={"query": "x"}).status_code == 405
    paths = client.get("/openapi.json").json()["paths"]
    stream = paths["/v1/query/stream"]["post"]
    assert stream["requestBody"] == paths["/v1/query"]["post"]["requestBody"]
    assert set(stream["responses"]["200"]["content"]) == {"text/event-stream"}

def test_documents_lists_each_source_with_counts(client):
    """A record with no source names no document, so it is left out; an unnamed document has null names."""
    response = client.get("/v1/documents")
    assert response.status_code == 200
    assert response.json() == {
        "items": [
            {"id": "lm317", "chunk_count": 2, "image_count": 0, "table_count": 1,
             "name": "LM317", "maker": "Texas Instruments", "literature": "SLVS044Z"},
            {"id": "tlv1117", "chunk_count": 1, "image_count": 1, "table_count": 0, "name": None, "maker": None, "literature": None},
        ],
        "total": 2,
    }

def test_document_chunks_are_not_served(client):
    """Stored chunks carry internal summaries, so no route lists them (removed 2026-12-07)."""
    assert client.get("/v1/documents/lm317/chunks").status_code == 404
    assert "/v1/documents/{document_id}/chunks" not in client.get("/openapi.json").json()["paths"]

def test_browsing_with_broken_store_is_503(client, backend):
    backend.store_error = "disk gone"
    assert client.get("/v1/documents").status_code == 503


def test_document_pdf_redirects_to_a_signed_link(client):
    response = client.get("/v1/documents/lm317/pdf", follow_redirects=False)
    assert response.status_code == 302
    assert response.headers["location"] == "https://storage.test/pdfs/lm317.pdf?signature=x"
    assert response.headers["cache-control"] == "no-store", "the link expires, so the redirect must not be kept"


@pytest.mark.parametrize("document_id", ["nonexistent", "..%2Fsecret"])
def test_document_pdf_is_404_for_a_document_not_stored(client, document_id):
    response = client.get(f"/v1/documents/{document_id}/pdf", follow_redirects=False)
    assert response.status_code == 404


def test_document_pdf_is_503_without_storage_settings(client, monkeypatch):
    def unconfigured(source):
        raise StorageNotConfiguredError("no keys")

    monkeypatch.setattr(api.service, "pdf_link", unconfigured)
    response = client.get("/v1/documents/lm317/pdf", follow_redirects=False)
    assert response.status_code == 503
    assert response.json() == {"detail": "PDF storage is not configured.", "code": "unavailable"}
