"""Every ``code`` an API error can carry, listed once.

An error body is ``{"detail": "...", "code": "..."}`` (``api/main.py``):
``detail`` is for people and may be reworded, ``code`` is for programs and
never changes. Clients choose what to do by it; the site does in
``frontend/src/features/ask/chat/errors.ts``. The codes for a failing model
provider are defined beside the error that carries them
(``src/models/llm.py:ProviderErrorCode``), since ``src/`` cannot import from
``api/``; ``ERROR_CODES`` joins the two lists. ``/docs`` lists them from here
(``api/schemas.py:ErrorResponse``), and ``tests/api/test_error_codes.py`` checks
that every handler sends one of them and that the site handles no other.
"""

from __future__ import annotations

from typing import Literal, get_args

from src.models.llm import PROVIDER_ERROR_CODES

ApiErrorCode = Literal[
    "invalid_request",
    "sign_in_required",
    "sign_in_unavailable",
    "rate_limited",
    "daily_budget_spent",
    "request_too_large",
    "unknown_model",
    "database_unavailable",
    "not_found",
    "chat_limit_reached",
    "method_not_allowed",
    "unavailable",
    "http_error",
    "internal_error",
]

ERROR_CODES: tuple[str, ...] = get_args(ApiErrorCode) + PROVIDER_ERROR_CODES

# The code of an HTTPException raised by a router (its 404s, the PDF storage
# 503 and the chat routes' 409 for a full chat list) or by routing itself
# (404, 405); any other status is http_error.
HTTP_CODES: dict[int, ApiErrorCode] = {
    404: "not_found",
    405: "method_not_allowed",
    409: "chat_limit_reached",
    503: "unavailable",
}
