"""Sign-in and the daily question limit on the query routes.

A throwaway RSA key pair stands in for Clerk's: tokens are signed with its
private key, and the app's verifier is given its public key instead of
downloading Clerk's JWKS, so no test touches the network. The daily counts
live in ``FakeQuota`` (``tests/api/fakes.py``).
"""

from __future__ import annotations

import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

import api.routers.query
from api.auth import SessionVerifier
from tests.api.fakes import llm_body, parse_sse

ISSUER = "https://example.clerk.accounts.dev"
SITE = "https://kicraft.vercel.app"
USER = "user_alice"
LIMIT = 2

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


@pytest.fixture
def secure(client, monkeypatch):
    """The client with sign-in on and a daily limit of ``LIMIT``."""
    client.app.state.verifier = SessionVerifier(ISSUER, frozenset({SITE}), lambda _: _KEY.public_key())
    monkeypatch.setattr(api.routers.query, "QUERY_DAILY_LIMIT", LIMIT)
    return client


@pytest.mark.parametrize("path", ["/v1/query", "/v1/query/stream"])
def test_question_without_token_is_401(secure, path):
    response = secure.post(path, json={"query": "LM317 pins"})
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json() == {"detail": "Sign in to ask a question."}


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


def test_signed_in_questions_count_down_then_429(secure, backend):
    first = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in())
    assert first.status_code == 200 and first.headers["x-queries-remaining"] == "1"
    second = secure.post("/v1/query/stream", json={"query": "LM317 pins"}, headers=signed_in())
    assert second.status_code == 200 and second.headers["x-queries-remaining"] == "0"

    spent = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in())
    assert spent.status_code == 429
    assert spent.headers["x-queries-remaining"] == "0"
    assert 0 < int(spent.headers["retry-after"]) <= 86_401
    assert "2 questions for today" in spent.json()["detail"]
    assert len(backend.prompts) == 2, "a refused question never reaches the model"


def test_limit_is_per_user(secure):
    for _ in range(LIMIT):
        secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in())
    other = secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in(token(sub="user_bob")))
    assert other.status_code == 200


def test_own_key_questions_are_not_counted(secure, backend):
    for _ in range(LIMIT + 1):
        response = secure.post("/v1/query", json={"query": "LM317 pins", "llm": llm_body()}, headers=signed_in())
        assert response.status_code == 200
        assert "x-queries-remaining" not in response.headers
    assert backend.quota.used == {}


def test_own_key_questions_still_need_sign_in(secure):
    assert secure.post("/v1/query", json={"query": "LM317 pins", "llm": llm_body()}).status_code == 401


def test_unlimited_users_are_not_counted(secure, backend, monkeypatch):
    monkeypatch.setattr(api.routers.query, "QUERY_UNLIMITED_USERS", frozenset({USER}))
    for _ in range(LIMIT + 1):
        assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 200
    assert backend.quota.used == {}


def test_failed_answer_gives_the_question_back(secure, backend):
    backend.llm_error = "quota exceeded"
    assert secure.post("/v1/query", json={"query": "LM317 pins"}, headers=signed_in()).status_code == 502
    assert list(backend.quota.used.values()) == [0]


def test_failed_stream_gives_the_question_back(secure, backend):
    backend.llm_error = "quota exceeded"
    response = secure.post("/v1/query/stream", json={"query": "LM317 pins"}, headers=signed_in())
    assert [name for name, _ in parse_sse(response.text)] == ["retrieval", "error"]
    assert list(backend.quota.used.values()) == [0]


def test_sign_in_off_asks_nothing_and_counts_nothing(client, backend):
    response = client.post("/v1/query", json={"query": "LM317 pins"})
    assert response.status_code == 200 and "x-queries-remaining" not in response.headers
    assert backend.quota.used == {}
