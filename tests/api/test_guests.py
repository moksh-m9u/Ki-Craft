"""Guest questions (``api/limits.py``): a few small questions without an account, through the site's proxy only.

Sign-in is on (``secure`` from ``test_auth.py``) and the proxy's secret is
set, so a request with the guest headers below is what the site's
``/api/rag`` proxy sends for a visitor who is not signed in. The questions
are counted by ``FakeQuota`` (``tests/api/fakes.py``).
"""

from __future__ import annotations

import pytest

import api.limits
from api.limits import Limits, TokenBucket
from tests.api.fakes import llm_body
from tests.api.test_auth import secure  # noqa: F401  (the fixture is used by name)

SECRET = "s3cret"
BROWSER = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f"
OTHER_BROWSER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
QUESTION = {"query": "LM317 pins"}


def guest(browser: str = BROWSER, ip: str = "203.0.113.5", secret: str = SECRET) -> dict[str, str]:
    """The headers the site's proxy adds for a visitor who is not signed in."""
    return {"X-Guest-Id": browser, "X-Visitor-IP": ip, "X-Proxy-Secret": secret}


@pytest.fixture
def site(secure):  # noqa: F811
    """The client with sign-in on and the site's proxy secret configured."""
    secure.app.state.limits = Limits(TokenBucket(1000, 1), TokenBucket(1000, 1), TokenBucket(1000, 1), proxy_secret=SECRET)
    return secure


def questions_left(client, headers: dict[str, str]) -> int:
    """The guest's allowance as the site reads it."""
    body = client.get("/v1/allowance", headers=headers).json()
    assert body["kind"] == "guest"
    return body["questions_left"]


def test_a_guest_asks_two_questions_then_is_asked_to_sign_in(site, backend):
    assert questions_left(site, guest()) == 2
    assert site.post("/v1/query", json=QUESTION, headers=guest()).status_code == 200
    assert questions_left(site, guest()) == 1
    assert site.post("/v1/query/stream", json=QUESTION, headers=guest()).status_code == 200
    assert questions_left(site, guest()) == 0

    refused = site.post("/v1/query", json=QUESTION, headers=guest())
    assert refused.status_code == 401
    assert refused.json() == {"detail": "You have asked your 2 free questions. Sign in to keep asking.", "code": "sign_in_required"}
    assert len(backend.prompts) == 2, "a refused question never reaches the model"


def test_one_network_has_a_daily_cap_across_browsers(site, backend, monkeypatch):
    monkeypatch.setattr(api.limits, "GUEST_QUESTIONS_PER_IP", 3)
    for _ in range(2):
        assert site.post("/v1/query", json=QUESTION, headers=guest()).status_code == 200
    assert site.post("/v1/query", json=QUESTION, headers=guest(OTHER_BROWSER)).status_code == 200
    refused = site.post("/v1/query", json=QUESTION, headers=guest(OTHER_BROWSER))
    assert refused.status_code == 401 and "network" in refused.json()["detail"]
    elsewhere = site.post("/v1/query", json=QUESTION, headers=guest(OTHER_BROWSER, ip="198.51.100.7"))
    assert elsewhere.status_code == 200, "the browser still has a question left on another network"


@pytest.mark.parametrize(
    "headers",
    [{}, guest(secret="guess"), {"X-Guest-Id": BROWSER, "X-Visitor-IP": "203.0.113.5"}],
    ids=["no headers", "wrong secret", "no secret"],
)
def test_only_the_sites_proxy_can_vouch_for_a_guest(site, backend, headers):
    response = site.post("/v1/query", json=QUESTION, headers=headers)
    assert response.status_code == 401 and response.json() == {"detail": "Sign in to ask a question.", "code": "sign_in_required"}
    assert site.get("/v1/allowance", headers=headers).json() == {
        "kind": "guest", "percent_left": None, "questions_left": 0, "resets_at": None,
        "max_question_chars": 500, "max_top_k": 5, "max_images": 3,
    }
    assert backend.quota.questions == {}


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"query": "x" * 501}, "at most 500 characters"),
        ({"query": "LM317 pins", "top_k": 6}, "top_k can be at most 5"),
        ({"query": "LM317 pins", "max_images": 4}, "max_images must be 1 to 3"),
    ],
    ids=["long question", "too many chunks", "too many figures"],
)
def test_guest_questions_are_smaller(site, backend, body, detail):
    response = site.post("/v1/query", json=body, headers=guest())
    assert response.status_code == 422 and detail in response.json()["detail"]
    assert response.json()["code"] == "request_too_large"
    assert backend.quota.questions == {}, "a refused question is not counted"


def test_guests_cannot_use_their_own_key(site, backend):
    response = site.post("/v1/query", json={**QUESTION, "llm": llm_body()}, headers=guest())
    assert response.status_code == 401
    assert response.json() == {"detail": "Sign in to ask with your own API key.", "code": "sign_in_required"}


def test_a_failed_answer_gives_the_guest_question_back(site, backend):
    backend.llm_error = "quota exceeded"
    assert site.post("/v1/query", json=QUESTION, headers=guest()).status_code == 502
    assert questions_left(site, guest()) == 2
