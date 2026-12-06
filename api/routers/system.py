"""Index and health endpoints.

``/`` lists what the API exposes and ``/health`` reports whether the
database answers. Both stay unversioned so uptime probes have a fixed URL.
"""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from api.service import StoreUnavailableError
from src.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(tags=["system"])


@router.get("/", summary="List endpoints", description="Returns the API name, version and its endpoints.")
def root(request: Request) -> dict:
    """Human-readable index of what this API exposes."""
    return {
        "name": "Multimodal RAG API",
        "version": request.app.version,
        "docs": "/docs",
        "endpoints": {
            "POST /v1/retrieve": "Retrieve chunks only (text, tables, images)",
            "POST /v1/query": "Retrieve chunks and generate a full answer; an optional llm object picks the model",
            "POST /v1/query/stream": "SSE stream of the answer with the same request body as /v1/query",
            "GET /v1/providers": "List the providers and models the llm object accepts",
            "GET /v1/allowance": "What the caller has left to ask today: a percentage for members, questions for guests",
            "GET /v1/chats": "The caller's saved chats, most recently used first",
            "GET /v1/chats/{chat_id}": "One saved chat with its questions, chunks and answers",
            "PUT /v1/chats/{chat_id}/turns/{position}": "Save a question that has ended into a chat, creating the chat if new",
            "DELETE /v1/chats/{chat_id}": "Delete a saved chat and its questions",
            "GET /v1/documents": "List the indexed documents with their chunk, figure and table counts",
            "GET /v1/documents/{document_id}/chunks": "One page of a document's chunks, in reading order",
            "GET /v1/documents/{document_id}/pdf": "Redirect to a short-lived signed link to the document's original PDF",
            "GET /v1/images/{record_id}/{position}": "Fetch one figure of a stored chunk (stable URL)",
            "GET /health": "Service health / database status",
        },
    }


@router.get(
    "/health",
    summary="Health check",
    description=(
        "Returns 200 when the database answers and 503 when it does not. "
        "The first call may take a few seconds while the database connects."
    ),
    response_description="The service is ready.",
    responses={503: {"description": "The database could not be reached."}},
)
async def health(request: Request):
    """Report whether the database can be reached from this runtime.

    Returns 200 when it is and 503 when it is not, so an uptime probe can
    read the status code alone. The first call may take a few seconds while
    the embedding client is built and the database answers a ``SELECT 1``.
    """
    try:
        await request.app.state.service.ensure_ready()
    except StoreUnavailableError as exc:
        # The reason can name the database host, so it goes to the log only.
        logger.warning("Health check failed: %s", exc)
        return JSONResponse(
            status_code=503,
            content={"status": "error", "database": "unavailable", "detail": "Database unavailable; try again shortly."},
        )
    return {"status": "ok", "database": "connected"}
