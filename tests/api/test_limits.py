"""Burst limits (``api/limits.py``) and who the caller is (``api/visitor.py``).

The buckets get a clock the tests move by hand, so nothing sleeps.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from starlette.requests import Request

from api.limits import Limits, TokenBucket, seconds_until_utc_midnight
from api.visitor import identify
from tests.api.fakes import llm_body
from tests.api.test_auth import secure, signed_in  # noqa: F401  (the fixture is used by name)


class Clock:
    """A clock that moves only when told."""

    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def request(headers: dict[str, str], client: str = "10.0.0.9") -> Request:
    """A bare request with these headers, from ``client``."""
    raw = [(key.lower().encode(), value.encode()) for key, value in headers.items()]
    return Request({"type": "http", "headers": raw, "client": (client, 1234)})


def test_bucket_allows_a_burst_then_one_per_refill():
    clock = Clock()
    bucket = TokenBucket(capacity=3, refill_seconds=20, clock=clock)
    assert [bucket.take("alice") for _ in range(3)] == [0, 0, 0]
    assert bucket.take("alice") == 20
    clock.now = 10
    assert bucket.take("alice") == 10, "half a token has come back"
    clock.now = 20
    assert bucket.take("alice") == 0
    assert bucket.take("bob") == 0, "every key has its own bucket"


def test_bucket_never_holds_more_than_its_capacity():
    clock = Clock()
    bucket = TokenBucket(capacity=2, refill_seconds=1, clock=clock)
    clock.now = 1000
    assert [bucket.take("alice") for _ in range(3)] == [0, 0, 1]


def test_full_buckets_are_forgotten_when_too_many_are_kept(monkeypatch):
    monkeypatch.setattr("api.limits._MAX_BUCKETS", 2)
    clock = Clock()
    bucket = TokenBucket(capacity=1, refill_seconds=1, clock=clock)
    bucket.take("a")
    bucket.take("b")
    clock.now = 5
    bucket.take("c")
    assert set(bucket._levels) == {"c"}


def test_questions_have_a_burst_limit_per_user(secure, backend):
    clock = Clock()
    secure.app.state.limits = Limits(TokenBucket(2, 20, clock), TokenBucket(1000, 1), TokenBucket(1000, 1))
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    own_key = secure.post("/v1/query", json={"query": "LM317 pins", "llm": llm_body()}, headers=signed_in())
    assert own_key.status_code == 200, "own-key questions use the same bucket"

    refused = secure.post("/v1/query/stream", json={"query": "LM317 pins"}, headers=signed_in())
    assert refused.status_code == 429
    assert refused.headers["retry-after"] == "20"
    assert "x-tokens-remaining" not in refused.headers, "a burst refusal says nothing about the budget"
    assert "Too many questions" in refused.json()["detail"] and refused.json()["code"] == "rate_limited"
    assert len(backend.prompts) == 2

    clock.now = 20
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200


def test_retrieval_has_a_burst_limit_per_visitor(client):
    client.app.state.limits = Limits(TokenBucket(1000, 1), TokenBucket(1, 1, Clock()), TokenBucket(1000, 1))
    first = {"X-Forwarded-For": "203.0.113.5"}
    assert client.post("/v1/retrieve", json={"query": "LM317 pins"}, headers=first).status_code == 200
    refused = client.post("/v1/retrieve", json={"query": "LM317 pins"}, headers=first)
    assert refused.status_code == 429 and refused.headers["retry-after"] == "1"
    other = {"X-Forwarded-For": "198.51.100.7"}
    assert client.post("/v1/retrieve", json={"query": "LM317 pins"}, headers=other).status_code == 200


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({"X-Visitor-IP": "203.0.113.5", "X-Proxy-Secret": "s3cret"}, "203.0.113.5"),
        ({"X-Visitor-IP": "203.0.113.5", "X-Proxy-Secret": "guess", "X-Forwarded-For": "1.1.1.1, 76.76.21.9"}, "76.76.21.9"),
        ({"X-Visitor-IP": "203.0.113.5"}, "10.0.0.9"),
        ({"X-Forwarded-For": "1.1.1.1, 76.76.21.9"}, "76.76.21.9"),
        ({}, "10.0.0.9"),
    ],
    ids=["proxy with the secret", "wrong secret", "no secret", "forwarded", "direct"],
)
def test_visitor_ip_trusts_the_proxy_only_with_its_secret(headers, expected):
    assert identify(request(headers), "s3cret").ip == expected


def test_visitor_header_is_ignored_when_no_secret_is_configured():
    assert identify(request({"X-Visitor-IP": "203.0.113.5", "X-Proxy-Secret": ""}), "").ip == "10.0.0.9"


GUEST = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f"


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({"X-Guest-Id": GUEST, "X-Proxy-Secret": "s3cret"}, GUEST),
        ({"X-Guest-Id": GUEST.upper(), "X-Proxy-Secret": "s3cret"}, GUEST),
        ({"X-Guest-Id": GUEST, "X-Proxy-Secret": "guess"}, None),
        ({"X-Guest-Id": GUEST}, None),
        ({"X-Guest-Id": "guest:anything; drop table", "X-Proxy-Secret": "s3cret"}, None),
    ],
    ids=["proxy with the secret", "upper case", "wrong secret", "no secret", "not a uuid"],
)
def test_guest_id_is_believed_only_from_the_proxy_and_only_as_a_uuid(headers, expected):
    assert identify(request(headers), "s3cret").guest_id == expected


def test_daily_reset_is_the_next_utc_midnight():
    assert seconds_until_utc_midnight(datetime(2026, 12, 3, 23, 59, 30, tzinfo=UTC)) == 30
    assert seconds_until_utc_midnight(datetime(2026, 12, 3, 0, 0, 0, tzinfo=UTC)) == 86_400
