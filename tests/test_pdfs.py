"""Tests for src/pdfs.py: signed links to a document's PDF in object storage.

Signing is local arithmetic in botocore, so these use the real client with
made-up keys and never reach the network.
"""

from urllib.parse import parse_qs, urlparse

import pytest

import src.pdfs as pdfs


@pytest.fixture
def storage(monkeypatch):
    """Point the module at a made-up B2 bucket and drop any client built before."""
    monkeypatch.setattr(pdfs, "STORAGE_ENDPOINT", "https://s3.us-east-005.backblazeb2.com")
    monkeypatch.setattr(pdfs, "STORAGE_ACCESS_KEY_ID", "test-key-id")
    monkeypatch.setattr(pdfs, "STORAGE_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setattr(pdfs, "STORAGE_BUCKET", "kicraft-test")
    pdfs._client.cache_clear()
    yield
    pdfs._client.cache_clear()


def test_link_names_the_pdf_expires_and_asks_for_inline_pdf(storage):
    url = urlparse(pdfs.pdf_link("lm317"))
    query = parse_qs(url.query)
    assert url.scheme == "https"
    assert url.hostname.endswith("backblazeb2.com")
    assert url.path.endswith("/pdfs/lm317.pdf") and "kicraft-test" in url.hostname + url.path
    assert query["X-Amz-Expires"] == [str(pdfs.PDF_LINK_SECONDS)]
    assert "/us-east-005/s3/" in query["X-Amz-Credential"][0], "signed for the region the endpoint names"
    assert query["response-content-type"] == ["application/pdf"]
    assert query["response-content-disposition"] == ['inline; filename="lm317.pdf"']
    assert "X-Amz-Signature" in query


def test_missing_settings_raise_instead_of_signing(storage, monkeypatch):
    monkeypatch.setattr(pdfs, "STORAGE_BUCKET", "")
    pdfs._client.cache_clear()
    with pytest.raises(pdfs.StorageNotConfiguredError):
        pdfs.pdf_link("lm317")


@pytest.mark.parametrize(
    "endpoint, region",
    [
        ("https://s3.us-east-005.backblazeb2.com", "us-east-005"),
        ("https://s3.eu-west-1.amazonaws.com", "eu-west-1"),
        ("https://0123abcd.r2.cloudflarestorage.com", "auto"),
    ],
)
def test_region_comes_from_the_endpoint(endpoint, region):
    assert pdfs._region(endpoint) == region
