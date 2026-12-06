"""Tests that the API's error codes are listed once (``api/error_codes.py``) and agree everywhere (offline).

Every exception handler in ``api/main.py`` is called with a sample of the
errors it handles, and its body must carry a listed code; a new handler with
no sample here fails, so it cannot be added unchecked. The site's error
messages (``frontend/src/features/ask/chat/errors.ts``) may switch only on
listed codes, plus the one the site makes itself.
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path

import pytest
from fastapi.exceptions import RequestValidationError, WebSocketRequestValidationError
from sqlalchemy.exc import InterfaceError, OperationalError
from starlette.exceptions import HTTPException
from starlette.requests import Request

from api.auth import SignInRequiredError, SignInUnavailableError
from api.error_codes import ERROR_CODES
from api.limits import RateLimitError, RequestTooLargeError
from api.main import app
from api.service import StoreUnavailableError
from src.models.llm import _FAILURE_KINDS, PROVIDER_ERROR_CODES, LLMProviderError, UnknownModelError

SITE_ERRORS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "features" / "ask" / "chat" / "errors.ts"
# Codes the site makes for itself, never sent by the API (frontend/src/lib/rag/).
SITE_ONLY_CODES = {"connection_lost"}

# Samples of every error a handler is registered for, covering each code it can send.
SAMPLES: dict[type[BaseException], list[BaseException]] = {
    HTTPException: [HTTPException(status) for status in (404, 405, 409, 503, 418)],
    RequestValidationError: [RequestValidationError([])],
    SignInRequiredError: [SignInRequiredError("no token")],
    SignInUnavailableError: [SignInUnavailableError("no keys")],
    RateLimitError: [RateLimitError("burst", 1), RateLimitError("spent", 1, "daily_budget_spent")],
    RequestTooLargeError: [RequestTooLargeError("too big")],
    UnknownModelError: [UnknownModelError("no such model")],
    LLMProviderError: [LLMProviderError("failed", code) for code in PROVIDER_ERROR_CODES],
    StoreUnavailableError: [StoreUnavailableError("down")],
    OperationalError: [OperationalError("SELECT 1", {}, Exception("gone"))],
    InterfaceError: [InterfaceError("SELECT 1", {}, Exception("closed"))],
    Exception: [Exception("boom")],
}


def _request() -> Request:
    """A bare request for a handler to log."""
    return Request({"type": "http", "method": "GET", "path": "/v1/query", "headers": [], "query_string": b""})


def _code(exc: BaseException) -> str:
    """The ``code`` in the body the app's handler for ``exc`` returns."""
    # The most specific registered class wins, as Starlette chooses.
    handler = app.exception_handlers[next(kind for kind in type(exc).__mro__ if kind in app.exception_handlers)]
    return json.loads(asyncio.run(handler(_request(), exc)).body)["code"]


def test_every_handler_has_samples():
    # FastAPI's own handler for WebSocket requests, which this API does not serve.
    assert set(app.exception_handlers) - {WebSocketRequestValidationError} <= set(SAMPLES)


@pytest.mark.parametrize("exc", [exc for samples in SAMPLES.values() for exc in samples], ids=repr)
def test_every_handler_sends_a_listed_code(exc):
    assert _code(exc) in ERROR_CODES


def test_every_provider_failure_kind_is_a_listed_code():
    assert {code for _, _, code, _ in _FAILURE_KINDS} <= set(PROVIDER_ERROR_CODES)


def test_the_site_handles_only_listed_codes():
    handled = set(re.findall(r'case "([a-z_]+)":', SITE_ERRORS.read_text()))
    assert handled, "the site's error switch was not found"
    assert handled - SITE_ONLY_CODES <= set(ERROR_CODES)
