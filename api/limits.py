"""Request limits: who may ask how much, and what they have left.

Where it sits: the query routes call ``admit_question`` after sign-in
(``api/auth.py``) and before any work; ``/v1/retrieve`` declares
``retrieval_allowed`` as a dependency; ``/v1/allowance`` calls ``allowance``.
A burst or daily limit raises ``RateLimitError`` (429 with ``Retry-After``,
``api/main.py``); a guest who has used their questions gets
``SignInRequiredError`` (401), since signing in is the way on.

Who asks, and their limits:

* **Members** (signed in) spend a daily budget of model tokens on the
  server's key (``QUERY_DAILY_TOKENS``), counted in Postgres
  (``src/db/quota.py``): tokens are reserved before the answer, then the
  real count replaces them when it ends, or they are given back when it
  fails. Questions with their own key (``llm``) spend nothing.
* **Guests** (no account) may ask ``GUEST_QUESTIONS_PER_BROWSER`` questions
  per browser and ``GUEST_QUESTIONS_PER_IP`` per IP address a day, only
  through the site's proxy, which vouches for both (``api/visitor.py``).
  Their questions are smaller (``GUEST_CAPS``) and never use their own key.
* **Unlimited** users (``QUERY_UNLIMITED_USERS``), and everyone when
  sign-in is off (local development), are not counted.

On top, two guards that need no database:

* A burst limit stops one caller from sending many requests in a few
  seconds. Each caller has a token bucket (``TokenBucket``): it holds up to
  ``capacity`` requests and gets one back every ``refill_seconds``, so short
  bursts pass while the long-run rate is capped. Questions are counted per
  member, or per IP for guests; retrieval per IP. Buckets live in this
  process's memory, which suits the single Render instance; a restart
  refills them.
* A size limit stops one question from being expensive on the server's key
  (``RequestCaps``), because the budget only learns what an answer cost when
  it ends.

How much is spent is never sent as tokens: ``allowance`` gives members the
percentage of today's budget left, and guests the questions left, so the
size of the prompt cannot be worked out from the numbers.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Literal

from fastapi import Request

from api.auth import SignInRequiredError
from api.error_codes import ApiErrorCode
from api.visitor import identify
from config.settings import (
    CHAT_SAVE_BURST,
    CHAT_SAVE_REFILL_SECONDS,
    GUEST_MAX_IMAGES,
    GUEST_MAX_QUESTION_CHARS,
    GUEST_MAX_TOP_K,
    GUEST_QUESTIONS_PER_BROWSER,
    GUEST_QUESTIONS_PER_IP,
    QUESTION_MAX_CHARS,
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
from src.db.quota import (
    GuestPass,
    admit_guest,
    guest_questions_left,
    release_guest,
    release_tokens,
    reserve_tokens,
    settle_tokens,
    tokens_spent,
)
from src.retrieval.usage import Usage

if TYPE_CHECKING:
    from api.schemas import QueryRequest
    from api.service import RAGService

# Buckets kept before idle ones are dropped; a full bucket holds nothing worth keeping.
_MAX_BUCKETS = 10_000


class RateLimitError(Exception):
    """A burst limit or the daily budget refused the request: ``api/main.py`` maps it to 429.

    Attributes:
        retry_after: Whole seconds until a retry can pass, for ``Retry-After``.
        code: ``rate_limited`` (a burst limit) or ``daily_budget_spent``.
    """

    def __init__(self, message: str, retry_after: int, code: ApiErrorCode = "rate_limited") -> None:
        super().__init__(message)
        self.retry_after = retry_after
        self.code = code


class RequestTooLargeError(ValueError):
    """A server-key question asks for more than its asker may: ``api/main.py`` maps it to 422."""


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
        questions: Burst bucket for the query routes, keyed by member id or guest IP.
        retrievals: Burst bucket for ``/v1/retrieve``, keyed by visitor IP.
        saves: Burst bucket for saving chat questions, keyed by member id or guest IP.
        proxy_secret: The secret that makes the proxy's visitor headers believable.
    """

    questions: TokenBucket
    retrievals: TokenBucket
    saves: TokenBucket
    proxy_secret: str = field(default="", repr=False)


def build_limits() -> Limits:
    """The limits from ``config/settings.py``, with empty buckets."""
    return Limits(
        questions=TokenBucket(QUERY_BURST, QUERY_REFILL_SECONDS),
        retrievals=TokenBucket(RETRIEVE_BURST, RETRIEVE_REFILL_SECONDS),
        saves=TokenBucket(CHAT_SAVE_BURST, CHAT_SAVE_REFILL_SECONDS),
        proxy_secret=RAG_PROXY_SECRET,
    )


@dataclass(frozen=True)
class RequestCaps:
    """The largest question the server's model key answers for one kind of asker.

    Attributes:
        top_k: Most chunks.
        max_images: Most figures (``max_images=0``, every figure, is above any cap).
        question_chars: Longest question; members get the request model's own limit.
    """

    top_k: int
    max_images: int
    question_chars: int = QUESTION_MAX_CHARS


MEMBER_CAPS = RequestCaps(SERVER_KEY_MAX_TOP_K, SERVER_KEY_MAX_IMAGES)
GUEST_CAPS = RequestCaps(GUEST_MAX_TOP_K, GUEST_MAX_IMAGES, GUEST_MAX_QUESTION_CHARS)


def check_size(req: QueryRequest, caps: RequestCaps) -> None:
    """Refuse a server-key question larger than ``caps``; a question with the asker's own key passes.

    Raises:
        RequestTooLargeError: Naming the limit that was passed.
    """
    if req.llm is not None:
        return
    if len(req.query) > caps.question_chars:
        raise RequestTooLargeError(f"Questions can be at most {caps.question_chars} characters; sign in for longer ones.")
    if req.top_k > caps.top_k:
        raise RequestTooLargeError(f"top_k can be at most {caps.top_k} with the server's model.")
    if req.max_images == 0 or req.max_images > caps.max_images:
        raise RequestTooLargeError(f"max_images must be 1 to {caps.max_images} with the server's model.")


def seconds_until_utc_midnight(now: datetime | None = None) -> int:
    """Whole seconds until the daily limits reset, at the next 00:00 UTC."""
    now = now or datetime.now(UTC)
    midnight = datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), UTC)
    return math.ceil((midnight - now).total_seconds())


def check_burst(bucket: TokenBucket, key: str, what: str) -> None:
    """Raise ``RateLimitError`` when ``key``'s bucket is empty; ``what`` names the requests in its message."""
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
    check_burst(limits.retrievals, identify(request, limits.proxy_secret).ip, "searches")


@dataclass
class Charge:
    """What finishing one answer does to the asker's counts, built by ``admit_question``.

    ``finish`` is called once, from the worker thread that ran the answer:
    with the answer's usage when it succeeded, with None when it failed. If it
    is never called (the visitor left mid-answer) the question stays counted.
    """

    settle: Callable[[Usage | None], None] | None = None

    def finish(self, usage: Usage | None) -> None:
        """Count what the answer used, or give the question back when ``usage`` is None."""
        if self.settle:
            self.settle(usage)


Asker = Literal["member", "guest", "unlimited"]


def asker_kind(request: Request, user_id: str | None) -> Asker:
    """Say which limits apply to the caller.

    Args:
        request: The incoming request; its app holds the sign-in verifier.
        user_id: The signed-in member, or None.

    Returns:
        ``unlimited`` when sign-in is off (local development) or the user is in
        ``QUERY_UNLIMITED_USERS``; ``guest`` without an account; ``member`` otherwise.
    """
    if request.app.state.verifier is None or user_id in QUERY_UNLIMITED_USERS:
        return "unlimited"
    return "guest" if user_id is None else "member"


async def admit_question(request: Request, user_id: str | None, req: QueryRequest) -> Charge:
    """Check one question against its asker's limits and count it.

    Args:
        request: The incoming request; its app holds the service and limits.
        user_id: The signed-in member, or None for a guest (or when sign-in is off).
        req: The question; with ``llm`` the asker's own key pays.

    Returns:
        The charge to finish when the answer ends; an empty one when nothing is counted.

    Raises:
        RequestTooLargeError: The question is larger than the asker may send (422).
        SignInRequiredError: A guest the proxy did not vouch for, a guest
            with their own key, or a guest who has used their questions (401).
        RateLimitError: Too many questions just now, or today's budget is spent (429).
        StoreUnavailableError: The database cannot be reached.
    """
    limits: Limits = request.app.state.limits
    service: RAGService = request.app.state.service
    asker = asker_kind(request, user_id)
    if asker == "guest":
        return await _admit_guest(request, limits, service, req)
    check_size(req, MEMBER_CAPS)
    if asker == "unlimited":
        return Charge()
    check_burst(limits.questions, user_id, "questions")
    if req.llm is not None:
        return Charge()
    reservation = await service.run_db(reserve_tokens, user_id, QUERY_DAILY_TOKENS, QUERY_TOKEN_RESERVE)
    if reservation is None:
        raise RateLimitError(
            "You have used today's answers. They come back at 00:00 UTC, or ask with your own API key in Settings.",
            seconds_until_utc_midnight(),
            "daily_budget_spent",
        )

    def settle(usage: Usage | None) -> None:
        """Swap the reservation for the real tokens, or give it back."""
        if usage is None:
            service.run_db_quietly(release_tokens, reservation)
        else:
            service.run_db_quietly(settle_tokens, reservation, usage.total_tokens)

    return Charge(settle)


async def _admit_guest(request: Request, limits: Limits, service: RAGService, req: QueryRequest) -> Charge:
    """Admit one guest question: vouched for by the proxy, small enough, and within both guest limits."""
    visitor = identify(request, limits.proxy_secret)
    if visitor.guest_id is None:
        raise SignInRequiredError("No guest id vouched for by the site's proxy.")
    if req.llm is not None:
        raise SignInRequiredError("Guest asked with their own key.", "Sign in to ask with your own API key.")
    check_size(req, GUEST_CAPS)
    check_burst(limits.questions, f"ip:{visitor.ip}", "questions")
    admitted: GuestPass | Literal["browser", "ip"] = await service.run_db(
        admit_guest, visitor.guest_id, visitor.ip, GUEST_QUESTIONS_PER_BROWSER, GUEST_QUESTIONS_PER_IP
    )
    if admitted == "browser":
        message = f"You have asked your {GUEST_QUESTIONS_PER_BROWSER} free questions. Sign in to keep asking."
        raise SignInRequiredError("Guest browser limit reached.", message)
    if admitted == "ip":
        message = "Your network has used today's free questions. Sign in to keep asking."
        raise SignInRequiredError("Guest IP limit reached.", message)

    def settle(usage: Usage | None) -> None:
        """Give the question back when the answer failed."""
        if usage is None:
            service.run_db_quietly(release_guest, admitted)

    return Charge(settle)


@dataclass(frozen=True)
class Allowance:
    """What one asker has left, without token counts.

    Attributes:
        kind: ``member``, ``guest`` or ``unlimited``.
        caps: The largest question this asker may send with the server's model.
        percent_left: For a member, the share of today's budget left, 0 to 100.
        questions_left: For a guest, the free questions left.
        resets_at: When a member's budget comes back (the next 00:00 UTC).
    """

    kind: Asker
    caps: RequestCaps
    percent_left: int | None = None
    questions_left: int | None = None
    resets_at: datetime | None = None


async def allowance(request: Request, user_id: str | None) -> Allowance:
    """What the caller of ``request`` has left to ask today.

    Raises:
        StoreUnavailableError: The database cannot be reached.
    """
    limits: Limits = request.app.state.limits
    service: RAGService = request.app.state.service
    asker = asker_kind(request, user_id)
    if asker == "guest":
        visitor = identify(request, limits.proxy_secret)
        if visitor.guest_id is None:
            return Allowance("guest", GUEST_CAPS, questions_left=0)
        left = await service.run_db(
            guest_questions_left, visitor.guest_id, visitor.ip, GUEST_QUESTIONS_PER_BROWSER, GUEST_QUESTIONS_PER_IP
        )
        return Allowance("guest", GUEST_CAPS, questions_left=left)
    if asker == "unlimited":
        return Allowance("unlimited", MEMBER_CAPS)
    spent = await service.run_db(tokens_spent, user_id)
    percent = math.floor(100 * max(0, QUERY_DAILY_TOKENS - spent) / QUERY_DAILY_TOKENS)
    resets_at = datetime.now(UTC) + timedelta(seconds=seconds_until_utc_midnight())
    return Allowance("member", MEMBER_CAPS, percent_left=percent, resets_at=resets_at.replace(microsecond=0))
