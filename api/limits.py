"""Request limits: burst limits per user and per visitor, and the daily token budget.

Where it sits: the query routes call ``admit_question`` after sign-in
(``api/auth.py``) and before any work; ``/v1/retrieve`` declares
``retrieval_allowed`` as a dependency. Both raise ``RateLimitError``, which
``api/main.py`` turns into 429 with a ``Retry-After`` header.

Three kinds of limit, for three different risks:

* A burst limit stops one caller from sending many requests in a few
  seconds. Each caller has a token bucket (``TokenBucket``): it holds up to
  ``capacity`` requests and gets one back every ``refill_seconds``, so short
  bursts pass while the long-run rate is capped. Questions are counted per
  signed-in user; retrieval, which needs no sign-in, per visitor IP address.
  Buckets live in this process's memory, which suits the single Render
  instance; a restart refills them.
* The daily budget caps what one user can spend on the server's model key.
  It counts model tokens in Postgres (``src/db/quota.py``), so it survives
  restarts. ``Charge`` reserves tokens before the answer, then counts the
  real tokens when it ends, or gives them back when it fails.

* A size limit stops one question from being expensive: with the server's
  model key, ``top_k`` and ``max_images`` are capped
  (``SERVER_KEY_MAX_TOP_K``, ``SERVER_KEY_MAX_IMAGES``), because the
  budget only learns what an answer cost when it ends. Checked by
  ``check_server_key_size`` before anything else, sign-in or not.

Not limited: questions when sign-in is off (no user), and users in
``QUERY_UNLIMITED_USERS``. Questions asked with the user's own key (``llm``)
still pass the burst limit, since retrieval runs on the server either way,
but spend nothing from the budget.
"""

from __future__ import annotations

import hmac
import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

from fastapi import HTTPException, Request

from config.settings import (
    QUERY_BURST,
    QUERY_DAILY_TOKENS,
    QUERY_REFILL_SECONDS,
    QUERY_TOKEN_RESERVE,
    QUERY_UNLIMITED_USERS,
    RAG_PROXY_SECRET,
    RETRIEVE_BURST,
    RETRIEVE_REFILL_SECONDS,
    SERVER_KEY_MAX_IMAGES,
    SERVER_KEY_MAX_TOP_K,
)
from src.db.quota import Reservation
from src.retrieval.usage import Usage

if TYPE_CHECKING:
    from api.schemas import QueryRequest
    from api.service import RAGService

# The response header that says how many tokens of today's budget are left.
TOKENS_LEFT_HEADER = "X-Tokens-Remaining"

# Buckets kept before idle ones are dropped; a full bucket holds nothing worth keeping.
_MAX_BUCKETS = 10_000


class RateLimitError(Exception):
    """A limit refused the request: ``api/main.py`` maps it to 429.

    Attributes:
        retry_after: Whole seconds until a retry can pass, for ``Retry-After``.
        daily: True when the daily budget is spent (the response then also
            says ``X-Tokens-Remaining: 0``), False for a burst limit.
    """

    def __init__(self, message: str, retry_after: int, daily: bool = False) -> None:
        super().__init__(message)
        self.retry_after = retry_after
        self.daily = daily


class TokenBucket:
    """A token bucket per key: ``capacity`` requests at once, one more every ``refill_seconds``.

    Each key stores its token level and when that was last worked out; the
    refill since then is added when the key is next seen, so nothing runs
    in the background. Called only from the event loop (async dependencies
    and routes), one call at a time, so it needs no lock.
    """

    def __init__(self, capacity: int, refill_seconds: float, clock: Callable[[], float] = time.monotonic) -> None:
        """Create an empty set of buckets; ``clock`` returns seconds and is replaced in tests."""
        self.capacity = capacity
        self.refill_seconds = refill_seconds
        self._clock = clock
        self._levels: dict[str, tuple[float, float]] = {}

    def take(self, key: str) -> float:
        """Take one request from ``key``'s bucket.

        Returns:
            0 when the request may go ahead (one token is used), otherwise
            the seconds until the bucket holds a whole token again.
        """
        now = self._clock()
        level = self._level(key, now)
        if level >= 1:
            self._levels[key] = (level - 1, now)
            self._forget_full(now)
            return 0.0
        self._levels[key] = (level, now)
        return (1 - level) * self.refill_seconds

    def _level(self, key: str, now: float) -> float:
        """The key's tokens now: its stored level plus the refill since, at most ``capacity``."""
        level, since = self._levels.get(key, (self.capacity, now))
        return min(self.capacity, level + (now - since) / self.refill_seconds)

    def _forget_full(self, now: float) -> None:
        """Drop buckets that have refilled completely once too many keys are stored."""
        if len(self._levels) > _MAX_BUCKETS:
            self._levels = {key: value for key, value in self._levels.items() if self._level(key, now) < self.capacity}


@dataclass
class Limits:
    """The limits one running app enforces, held in ``app.state.limits``.

    Attributes:
        questions: Burst bucket for the query routes, keyed by user id.
        retrievals: Burst bucket for ``/v1/retrieve``, keyed by visitor IP.
        proxy_secret: The secret that makes ``X-Visitor-IP`` believable.
    """

    questions: TokenBucket
    retrievals: TokenBucket
    proxy_secret: str = field(default="", repr=False)


def build_limits() -> Limits:
    """The limits from ``config/settings.py``, with empty buckets."""
    return Limits(
        questions=TokenBucket(QUERY_BURST, QUERY_REFILL_SECONDS),
        retrievals=TokenBucket(RETRIEVE_BURST, RETRIEVE_REFILL_SECONDS),
        proxy_secret=RAG_PROXY_SECRET,
    )


def seconds_until_utc_midnight(now: datetime | None = None) -> int:
    """Whole seconds until the daily budget resets, at the next 00:00 UTC."""
    now = now or datetime.now(UTC)
    midnight = datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), UTC)
    return math.ceil((midnight - now).total_seconds())


def visitor_ip(request: Request, proxy_secret: str) -> str:
    """The address a request came from, as far as it can be trusted.

    The site's proxy names the visitor in ``X-Visitor-IP``, believed only
    with the right ``X-Proxy-Secret`` (compared in constant time). Anyone
    else is known by the last ``X-Forwarded-For`` entry, the one Render's own
    proxy adds (earlier entries can be written by the caller), or by the
    connection's address when there is no such header.
    """
    claimed = request.headers.get("x-visitor-ip", "").strip()
    sent_secret = request.headers.get("x-proxy-secret", "")
    if claimed and proxy_secret and hmac.compare_digest(sent_secret.encode(), proxy_secret.encode()):
        return claimed
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded.strip():
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


def _check_burst(bucket: TokenBucket, key: str, what: str) -> None:
    """Raise ``RateLimitError`` when ``key``'s bucket is empty."""
    wait = bucket.take(key)
    if wait:
        seconds = math.ceil(wait)
        raise RateLimitError(f"Too many {what} in a short time. Try again in {seconds} seconds.", seconds)


async def retrieval_allowed(request: Request) -> None:
    """FastAPI dependency for ``/v1/retrieve``: the per-visitor burst limit.

    Raises:
        RateLimitError: The visitor has sent too many retrievals just now.
    """
    limits: Limits = request.app.state.limits
    _check_burst(limits.retrievals, visitor_ip(request, limits.proxy_secret), "searches")


def check_server_key_size(req: QueryRequest) -> None:
    """Refuse a server-key question that asks for more chunks or figures than the server pays for.

    Raises:
        HTTPException: 422 naming the limit, when ``llm`` is absent and
            ``top_k`` or ``max_images`` is above its cap (``max_images=0``
            means every figure, so it is above any cap).
    """
    if req.llm is not None:
        return
    if req.top_k > SERVER_KEY_MAX_TOP_K:
        raise HTTPException(
            status_code=422,
            detail=f"top_k can be at most {SERVER_KEY_MAX_TOP_K} with the server's model; use your own API key for more.",
        )
    if req.max_images == 0 or req.max_images > SERVER_KEY_MAX_IMAGES:
        raise HTTPException(
            status_code=422,
            detail=f"max_images must be 1 to {SERVER_KEY_MAX_IMAGES} with the server's model; use your own API key for more.",
        )


@dataclass
class Charge:
    """What one question costs the asker; the parts that apply are None otherwise.

    Built by ``admit_question``. ``finish`` is called once, from the worker
    thread that ran the answer: with the answer's usage when it succeeded,
    with None when it failed. If it is never called (the visitor left
    mid-answer) the reservation stays counted.
    """

    service: RAGService | None = None
    reservation: Reservation | None = None

    def finish(self, usage: Usage | None) -> None:
        """Count the answer's real tokens, or give the reservation back when ``usage`` is None."""
        if self.service and self.reservation:
            self.service.settle_tokens(self.reservation, usage.total_tokens if usage else None)

    @property
    def headers(self) -> dict[str, str]:
        """Response headers that tell the client what is left of today's budget."""
        return {TOKENS_LEFT_HEADER: str(self.reservation.remaining)} if self.reservation else {}


async def admit_question(request: Request, user_id: str | None, req: QueryRequest) -> Charge:
    """Apply the burst limit and reserve tokens for one question.

    Args:
        request: The incoming request; its app holds the service and limits.
        user_id: The signed-in user, or None when sign-in is off.
        req: The question; with ``llm`` the user's own key pays.

    Returns:
        The charge to finish when the answer ends; an empty one when nothing
        is counted.

    Raises:
        RateLimitError: Too many questions just now, or today's budget is spent.
        StoreUnavailableError: The database cannot be reached.
    """
    if user_id is None or user_id in QUERY_UNLIMITED_USERS:
        return Charge()
    _check_burst(request.app.state.limits.questions, user_id, "questions")
    if req.llm is not None:
        return Charge()
    service: RAGService = request.app.state.service
    reservation = await service.reserve_tokens(user_id, QUERY_DAILY_TOKENS, QUERY_TOKEN_RESERVE)
    if reservation is None:
        raise RateLimitError(
            f"You have used today's {QUERY_DAILY_TOKENS:,} tokens of answers. The budget resets at 00:00 UTC, "
            "or ask with your own API key in Settings.",
            seconds_until_utc_midnight(),
            daily=True,
        )
    return Charge(service, reservation)
