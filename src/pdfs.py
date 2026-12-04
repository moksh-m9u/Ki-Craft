"""Short-lived links to a document's original PDF in object storage.

The PDFs ingestion read live in an S3-compatible bucket (``STORAGE_*`` in
``config/settings.py``) as ``pdfs/<source>.pdf``, the same file the chunks'
``regions`` were measured on. ``GET /v1/documents/{document_id}/pdf``
(``api/routers/documents.py``) redirects the browser to :func:`pdf_link`, so
the PDF goes from the bucket straight to the viewer, Range requests included,
and neither the API nor the site's proxy carries its bytes.

A signed link is the object's URL plus a signature, made with the secret key,
over the bucket, the key and an expiry. The bucket checks it on every request,
so the bucket can stay private and a link stops working after
``PDF_LINK_SECONDS``. Signing is local arithmetic: no request reaches the
bucket until the browser follows the link.
"""

from __future__ import annotations

from functools import cache
from urllib.parse import urlparse

import boto3
from botocore.config import Config

from config.settings import (
    PDF_LINK_SECONDS,
    STORAGE_ACCESS_KEY_ID,
    STORAGE_BUCKET,
    STORAGE_ENDPOINT,
    STORAGE_SECRET_ACCESS_KEY,
)


class StorageNotConfiguredError(RuntimeError):
    """The ``STORAGE_*`` settings are missing, so no PDF link can be made."""


def pdf_key(source: str) -> str:
    """The bucket key of a document's PDF: ``pdfs/<source>.pdf``."""
    return f"pdfs/{source}.pdf"


def pdf_link(source: str) -> str:
    """Sign a link that lets anyone holding it read one document's PDF for a while.

    The link also tells the bucket to answer with ``application/pdf`` and
    ``Content-Disposition: inline``, so a browser shows the file rather than
    saving it. Whether the file exists is not checked here: the caller only
    asks for documents the database holds, and a missing file is a 404 from
    the bucket.

    Args:
        source: The document's name, such as ``lm317``.

    Returns:
        An https URL that works for ``PDF_LINK_SECONDS`` seconds.

    Raises:
        StorageNotConfiguredError: If any ``STORAGE_*`` setting is empty.
    """
    return _client().generate_presigned_url(
        "get_object",
        Params={
            "Bucket": STORAGE_BUCKET,
            "Key": pdf_key(source),
            "ResponseContentType": "application/pdf",
            "ResponseContentDisposition": f'inline; filename="{source}.pdf"',
        },
        ExpiresIn=PDF_LINK_SECONDS,
    )


@cache
def _client():
    """The S3 client, created once; it holds the keys and signs links locally."""
    if not all((STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY, STORAGE_BUCKET)):
        raise StorageNotConfiguredError("STORAGE_ENDPOINT, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY and STORAGE_BUCKET must all be set")
    return boto3.client(
        "s3",
        endpoint_url=STORAGE_ENDPOINT,
        region_name=_region(STORAGE_ENDPOINT),
        aws_access_key_id=STORAGE_ACCESS_KEY_ID,
        aws_secret_access_key=STORAGE_SECRET_ACCESS_KEY,
        config=Config(signature_version="s3v4"),
    )


def _region(endpoint: str) -> str:
    """The signing region named in an ``s3.<region>.<host>`` endpoint (B2, AWS); ``auto`` otherwise (R2)."""
    labels = (urlparse(endpoint).hostname or "").split(".")
    return labels[1] if len(labels) > 2 and labels[0] == "s3" else "auto"
