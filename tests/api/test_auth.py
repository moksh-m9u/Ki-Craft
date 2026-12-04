"""Sign-in on the query routes, the daily token budget it unlocks, and what a member has left.

A throwaway RSA key pair stands in for Clerk's: tokens are signed with its
private key, and the app's verifier is given its public key instead of
downloading Clerk's JWKS, so no test touches the network. The day's tokens
live in ``FakeQuota`` (``tests/api/fakes.py``); the fake model reports 12
tokens per answer. Burst limits are tested in ``tests/api/test_limits.py``.
"""

from __future__ import annotations

import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

import api.limits
from api.auth import SessionVerifier
from tests.api.fakes import llm_body, parse_sse

ISSUER = "https://example.clerk.accounts.dev"
SITE = "https://kicraft.vercel.app"
USER = "user_alice"
BUDGET = 30
RESERVE = 10
ANSWER_TOKENS = 12

_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def token(key=_KEY, **claims) -> str:
    """A session token like Clerk's, valid for a minute unless ``claims`` change it."""
    now = int(time.time())
    body = {"iss": ISSUER, "azp": SITE, "sub": USER, "iat": now, "nbf": now - 5, "exp": now + 60} | claims
    return jwt.encode({key: value for key, value in body.items() if value is not None}, key, algorithm="RS256")


def signed_in(value: str | None = None) -> dict[str, str]:
    """The Authorization header the site's proxy sends."""
    return {"Authorization": f"Bearer {value or token()}"}


def spent(backend) -> list[int]:
    """The tokens counted per user and day."""
    return list(backend.quota.tokens.values())


@pytest.fixture
def secure(client, monkeypatch):
    """The client with sign-in on, a budget of ``BUDGET`` tokens and a reserve of ``RESERVE``."""
    client.app.state.verifier = SessionVerifier(ISSUER, frozenset({SITE}), lambda _: _KEY.public_key())
    monkeypatch.setattr(api.limits, "QUERY_DAILY_TOKENS", BUDGET)
    monkeypatch.setattr(api.limits, "QUERY_TOKEN_RESERVE", RESERVE)
    return client


@pytest.mark.parametrize("path", ["/v1/query", "/v1/query/stream"])
def test_question_without_token_is_401(secure, path):
    response = secure.post(path, json={"query": "LM317 pins"})
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json() == {"detail": "Sign in to ask a question.", "code": "sign_in_required"}


@pytest.mark.parametrize(
    "bad_token",
    [
        token(key=_OTHER_KEY),  # not signed by Clerk's key
        token(exp=int(time.time()) - 60),  # expired
        token(iss="https://another.clerk.accounts.dev"),  # another Clerk instance
        token(azp="https://evil.example"),  # minted for another site
        token(azp=None),  # names no site
        token(sub=None),  # names no user
        "not-a-jwt",
    ],
    ids=["other key", "expired", "other issuer", "other site", "no site", "no user", "garbage"],
)
def test_invalid_tokens_are_401(secure, bad_token):
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in(bad_token)).status_code == 401


def test_other_routes_stay_public(secure):
    assert secure.get("/v1/documents").status_code == 200
    assert secure.post("/v1/retrieve", json={"query": "LM317 pins"}).status_code == 200


def percent_left(client) -> int:
    """The member's allowance as the site reads it."""
    body = client.get("/v1/allowance", headers=signed_in()).json()
    assert body["kind"] == "member" and body["resets_at"] is not None
    assert (body["max_question_chars"], body["max_top_k"], body["max_images"]) == (2000, 10, 5)
    return body["percent_left"]


def test_answers_spend_their_real_tokens_until_the_budget_is_gone(secure, backend):
    assert percent_left(secure) == 100
    first = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in())
    assert first.status_code == 200
    assert not any(key.startswith("x-tokens") for key in first.headers), "token counts are never sent"
    assert spent(backend) == [ANSWER_TOKENS], "the reservation became the real count"
    assert percent_left(secure) == 60  # 12 of 30 spent

    assert secure.post("/v1/query/stream", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    assert spent(backend) == [2 * ANSWER_TOKENS]

    # 24 of 30 spent: one more answer may start, and goes over the budget.
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    assert spent(backend) == [3 * ANSWER_TOKENS]
    assert percent_left(secure) == 0

    refused = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in())
    assert refused.status_code == 429
    assert 0 < int(refused.headers["retry-after"]) <= 86_400
    assert "today's answers" in refused.json()["detail"] and str(BUDGET) not in refused.json()["detail"]
    assert refused.json()["code"] == "daily_budget_spent"
    assert len(backend.prompts) == 3, "a refused question never reaches the model"


def test_budget_is_per_user(secure, backend, monkeypatch):
    monkeypatch.setattr(api.limits, "QUERY_DAILY_TOKENS", 1)
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 429
    other = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in(token(sub="user_bob")))
    assert other.status_code == 200


def test_own_key_questions_spend_nothing(secure, backend, monkeypatch):
    monkeypatch.setattr(api.limits, "QUERY_DAILY_TOKENS", 1)
    for _ in range(3):
        response = secure.post("/v1/query", json={"query": "LM317 pins", "llm": llm_body()}, headers=signed_in())
        assert response.status_code == 200
    assert backend.quota.tokens == {}


def test_own_key_questions_still_need_sign_in(secure):
    assert secure.post("/v1/query", json={"query": "LM317 pins", "llm": llm_body()}).status_code == 401


def test_unlimited_users_are_not_counted(secure, backend, monkeypatch):
    monkeypatch.setattr(api.limits, "QUERY_UNLIMITED_USERS", frozenset({USER}))
    monkeypatch.setattr(api.limits, "QUERY_DAILY_TOKENS", 1)
    for _ in range(3):
        assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    assert backend.quota.tokens == {}
    assert secure.get("/v1/allowance", headers=signed_in()).json()["kind"] == "unlimited"


def test_failed_answer_gives_the_reservation_back(secure, backend):
    backend.llm_error = "quota exceeded"
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 502
    assert spent(backend) == [0]


def test_failed_stream_gives_the_reservation_back(secure, backend):
    backend.llm_error = "quota exceeded"
    response = secure.post("/v1/query/stream", json={"query": "LM317 pins"}, headers=signed_in())
    assert [name for name, _ in parse_sse(response.text)] == ["retrieval", "error"]
    assert spent(backend) == [0]


def test_sign_in_off_asks_nothing_and_counts_nothing(client, backend):
    assert client.post("/v1/query", json={"query": "LM317 pins"}).status_code == 200
    assert backend.quota.tokens == {}
    assert client.get("/v1/allowance").json()["kind"] == "unlimited"
