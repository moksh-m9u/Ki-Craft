"""Browsing endpoints: which documents are indexed, and each one's chunks.

``GET /v1/documents`` lists the documents; ``GET /v1/documents/{document_id}/chunks``
returns a document's chunks in reading order, one page at a time. The
website's library pages read these. No embedding or vector search runs: the service reads
stored records (``src/db/browse.py``). ``GET /v1/documents/{document_id}/pdf``
redirects to the original PDF in object storage (``src/pdfs.py``), on whose
pages the chunks' ``regions`` are drawn.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Request
from fastapi.responses import RedirectResponse

from api.openapi_examples import error_responses
from api.responses import chunk_page, document_list
from api.schemas import ChunkPage, DocumentList
from src.pdfs import StorageNotConfiguredError

router = APIRouter(tags=["documents"])

# A page is capped so one request stays small. 200 is more than the largest
# stored document (77 chunks), so a client can still read one in a single call.
_MAX_PAGE_SIZE = 200


@router.get(
    "/documents",
    response_model=DocumentList,
    summary="List documents",
    description="Returns every indexed document with its chunk, figure and table counts, sorted by `id`.",
    response_description="The indexed documents.",
    responses=error_responses(503),
)
async def list_documents(request: Request) -> DocumentList:
    """List the indexed documents."""
    return document_list(await request.app.state.service.documents())


@router.get(
    "/documents/{document_id}/chunks",
    response_model=ChunkPage,
    summary="List a document's chunks",
    description=(
        "Returns a document's chunks in reading order: summary, original text, "
        "tables as HTML and figure URLs. Page with `offset` and `limit`; `total` "
        "is the document's chunk count. An `offset` past the end returns an empty page."
    ),
    response_description="One page of chunks.",
    responses=error_responses(404, 503),
)
async def list_document_chunks(
    request: Request,
    document_id: Annotated[str, Path(description="The document's `id`, as `GET /v1/documents` lists it.")],
    offset: Annotated[int, Query(ge=0, description="Chunks to skip from the start of the document.")] = 0,
    limit: Annotated[int, Query(ge=1, le=_MAX_PAGE_SIZE, description="Most chunks to return.")] = 50,
) -> ChunkPage:
    """Return one page of a document's chunks.

    Raises:
        HTTPException: 404 when no document has that id.
    """
    chunks, total = await request.app.state.service.document_chunks(document_id, offset, limit)
    if total == 0:
        raise HTTPException(status_code=404, detail=f"Document not found: {document_id}")
    return chunk_page(chunks, total, offset, limit)


@router.get(
    "/documents/{document_id}/pdf",
    summary="Get a document's PDF",
    description=(
        "Redirects (302) to the original PDF of an indexed document, unmodified, to show a chunk's "
        "`regions` on its pages. The target is a signed link to object storage that works for 15 "
        "minutes; ask this route again for a fresh one. Storage answers Range requests with 206 "
        "Partial Content, so a viewer can fetch only the pages it shows. The PDF belongs to its "
        "publisher, not to this project."
    ),
    response_class=RedirectResponse,
    status_code=302,
    response_description="A redirect to the PDF.",
    responses={
        302: {"description": "`Location` is a signed link to the PDF, valid for 15 minutes."},
        **error_responses(404, 503),
    },
)
async def serve_document_pdf(
    request: Request,
    document_id: Annotated[str, Path(description="The document's `id`, as `GET /v1/documents` lists it.")],
) -> RedirectResponse:
    """Redirect to a short-lived link to a stored document's PDF.

    Raises:
        HTTPException: 404 when no document has that id; 503 when PDF storage
            is not configured.
    """
    try:
        link = await request.app.state.service.document_pdf_link(document_id)
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="PDF storage is not configured.") from exc
    if link is None:
        raise HTTPException(status_code=404, detail=f"PDF not found: {document_id}")
    # The link expires, so neither the browser nor a proxy may keep this redirect.
    return RedirectResponse(link, status_code=302, headers={"Cache-Control": "no-store"})
