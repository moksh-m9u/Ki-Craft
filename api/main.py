"""Multimodal RAG HTTP API: the FastAPI application.

This module only assembles the app: it creates it, sets up the lifespan that
holds one ``RAGService``, turns errors into HTTP status codes, and includes the
routers in ``api/routers/``, where the endpoints live. The routers declare
short paths (``/query``); the ``/v1`` prefix is added here.

Run:
    uvicorn api.main:app --reload --port 8001

Interactive docs live at ``http://localhost:8001/docs``.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import InterfaceError, OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

from api.auth import SignInRequiredError, SignInUnavailableError, build_verifier
from api.error_codes import HTTP_CODES, ApiErrorCode
from api.limits import RateLimitError, RequestTooLargeError, build_limits
from api.routers import allowance, chats, documents, images, providers, query, retrieval, system
from api.service import RAGService, StoreUnavailableError
from src.models.llm import LLMProviderError, ProviderErrorCode, UnknownModelError
from src.logger import get_logger

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Hold one RAG service (loaded lazily on first request), the session-token verifier and the limits."""
    app.state.service = RAGService()
    app.state.verifier = build_verifier()
    app.state.limits = build_limits()
    yield


_DESCRIPTION = """
Answers questions about electronics documents (datasheets and application
notes) from their text, tables and figures.

A query retrieves the most relevant chunks of the indexed documents, then a
model writes an answer from them. Each chunk carries its text, its tables as
HTML and the URLs of its figures; figures are served by `GET /v1/images/...`.

**Models.** Without an `llm` object the server's default model answers. With
one, the answer comes from the provider and model you name, using your API key.

**Sign-in.** The query routes take a Clerk session token in
`Authorization: Bearer <token>`. Without one, only a guest vouched for by the
site's proxy may ask, a few small questions; anyone else, and a guest who has
used their questions, gets 401. The chat routes take the same token, or a
guest vouched for by the proxy. Every other route is public.

**Limits.** Each signed-in member may spend a daily budget of model tokens
with the server's model key, reset at 00:00 UTC; questions with your own key
in `llm` spend none of it. `GET /v1/allowance` says what is left, as a
percentage for members and as questions for guests. Questions and
retrievals also have a burst limit: a few at once, then one every few
seconds. A refused request gets 429 with `Retry-After` in seconds.

**Errors.** Error responses have the body `{"detail": "...", "code": "..."}`:
`detail` is for people and may be reworded, `code` is for programs and never
changes. A failing model provider returns 502; an unreachable database returns 503.
"""

# Tag order and descriptions for the /docs sidebar.
_TAGS = [
    {"name": "query", "description": "Retrieve chunks and generate an answer."},
    {"name": "retrieval", "description": "Retrieve chunks without generating an answer."},
    {"name": "providers", "description": "The providers and models a query can use."},
    {"name": "allowance", "description": "What the caller has left to ask today."},
    {"name": "chats", "description": "The caller's saved chats: history the site shows, never sent to the model."},
    {"name": "documents", "description": "Browse the indexed documents and their chunks."},
    {"name": "images", "description": "Figures of stored chunks."},
    {"name": "system", "description": "Index and health check."},
]

app = FastAPI(
    title="Multimodal RAG API",
    version="0.2.0",
    description=_DESCRIPTION,
    openapi_tags=_TAGS,
    lifespan=lifespan,
)


def _error(status: int, code: ApiErrorCode | ProviderErrorCode, detail: object, headers: dict[str, str] | None = None) -> JSONResponse:
    """An error body: ``detail`` for people and ``code`` (one of ``api/error_codes.py:ERROR_CODES``) for programs."""
    return JSONResponse(status_code=status, content={"detail": detail, "code": code}, headers=headers)


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    """An ``HTTPException`` from a router or from routing itself, with a code from its status."""
    return _error(exc.status_code, HTTP_CODES.get(exc.status_code, "http_error"), exc.detail, exc.headers)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
    """A body that fails validation: 422, without echoing the input.

    FastAPI's own handler returns each Pydantic error with an ``input`` field
    holding the value that failed. For a missing ``llm.model`` that value is
    the whole ``llm`` object, API key included, so ``input`` is dropped and
    ``type``, ``loc`` and ``msg`` (and ``ctx`` when present) are kept.
    """
    errors = [{k: v for k, v in error.items() if k != "input"} for error in exc.errors()]
    return _error(422, "invalid_request", jsonable_encoder(errors))


@app.exception_handler(SignInRequiredError)
async def sign_in_required(request: Request, exc: SignInRequiredError) -> JSONResponse:
    """Signing in is needed: 401, naming the Bearer scheme as HTTP asks.

    The reason (expired, wrong site, bad signature, a guest limit) goes to
    the log; the response shows only the error's public message.
    """
    logger.info("Refused %s %s: %s", request.method, request.url.path, exc)
    return _error(401, "sign_in_required", exc.public, {"WWW-Authenticate": "Bearer"})


@app.exception_handler(SignInUnavailableError)
async def sign_in_unavailable(request: Request, exc: SignInUnavailableError) -> JSONResponse:
    """Clerk's signing keys could not be read: 503, so the client retries."""
    logger.warning("Sign-in check failed on %s %s: %s", request.method, request.url.path, exc)
    return _error(503, "sign_in_unavailable", "Sign-in is unavailable; try again shortly.")


@app.exception_handler(RateLimitError)
async def rate_limited(request: Request, exc: RateLimitError) -> JSONResponse:
    """A burst limit or the daily token budget refused the request: 429 with ``Retry-After``."""
    return _error(429, exc.code, str(exc), {"Retry-After": str(exc.retry_after)})


@app.exception_handler(RequestTooLargeError)
async def request_too_large(request: Request, exc: RequestTooLargeError) -> JSONResponse:
    """A server-key question asks for more than its asker may: 422 naming the limit."""
    return _error(422, "request_too_large", str(exc))


@app.exception_handler(UnknownModelError)
async def unknown_model(request: Request, exc: UnknownModelError) -> JSONResponse:
    """The request's ``llm`` names a provider or model not in the catalogue: 422."""
    return _error(422, "unknown_model", str(exc))


@app.exception_handler(LLMProviderError)
async def llm_provider_error(request: Request, exc: LLMProviderError) -> JSONResponse:
    """The model provider failed or wrote nothing: 502 Bad Gateway."""
    return _error(502, exc.code, str(exc))


@app.exception_handler(StoreUnavailableError)
async def store_unavailable(request: Request, exc: StoreUnavailableError) -> JSONResponse:
    """The database could not be reached: 503 Service Unavailable.

    The reason (a connection error naming the database host, or a missing
    HF_TOKEN) goes to the log; the response says only what to do.
    """
    logger.warning("Store unavailable on %s %s: %s", request.method, request.url.path, exc)
    return _error(503, "database_unavailable", "Database unavailable; try again shortly.")


@app.exception_handler(OperationalError)
@app.exception_handler(InterfaceError)
async def database_lost(request: Request, exc: OperationalError | InterfaceError) -> JSONResponse:
    """The database stopped answering during a request: 503, so a client knows to retry.

    The startup check (``StoreUnavailableError``) catches a database that is
    down from the start. This catches one that drops later: the network goes
    away mid-query, or Neon closes a connection. SQLAlchemy raises
    ``OperationalError`` for those, and ``InterfaceError`` when the connection
    was already closed. Its message holds the SQL and its parameters, so it
    goes to the log, not the response.
    """
    logger.warning("Database error on %s %s: %s", request.method, request.url.path, exc.orig)
    return _error(503, "database_unavailable", "Database unavailable; try again shortly.")


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    """Any other failure: 500, with the details in the log, not the response."""
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return _error(500, "internal_error", "Internal server error")


# "/" and "/health" stay unversioned so uptime probes keep a fixed URL; every
# other endpoint is under /v1, so a later /v2 can change them without breaking
# existing clients.
app.include_router(system.router)
app.include_router(retrieval.router, prefix="/v1")
app.include_router(query.router, prefix="/v1")
app.include_router(providers.router, prefix="/v1")
app.include_router(documents.router, prefix="/v1")
app.include_router(images.router, prefix="/v1")
app.include_router(allowance.router, prefix="/v1")
app.include_router(chats.router, prefix="/v1")
