"""Saved chats (``api/routers/chats.py``): whose they are, what may be saved, and the errors.

The storage is faked in memory (``FakeChats``), with the same rules as
``src/db/chats.py``, whose SQL ``tests/db/test_chats.py`` checks. Sign-in is
on and the proxy's secret set (``site`` from ``test_guests.py``), so the
requests below are what the site's proxy sends for a member or a guest.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from uuid import uuid4

import pytest

import api.routers.chats
from api.limits import TokenBucket
from src.db.chats import Chat, ChatSummary, ChatTurn
from tests.api.test_auth import secure, signed_in, token  # noqa: F401  (secure is used by name)
from tests.api.test_guests import BROWSER, OTHER_BROWSER, guest, site  # noqa: F401  (site is used by name)

CHAT = str(uuid4())
TURN = {
    "question": "What is the LM317 dropout voltage?",
    "mode": "answer",
    "stage": "complete",
    "text": "About 2 V [C1].",
    "retrieval": {
        "query": "What is the LM317 dropout voltage?",
        "num_chunks": 1,
        "chunks": [{
            "enhanced_content": "Dropout voltage table.", "chunk_id": 1, "label": "C1",
            "record_id": "004ca22b-a528-444e-9c0e-27c8b5858ff5", "source": "lm317",
        }],
    },
    "answer": {"answer": "About 2 V [C1].", "citations": {"chunks": [1], "figures": [], "unknown": [], "not_stated": False}},
    "seconds": 3.2,
}


class FakeChats:
    """Stands in for ``src/db/chats.py``: chats per owner in memory, with the same limits."""

    def __init__(self) -> None:
        self.chats: dict[str, tuple[str, str, dict[int, ChatTurn]]] = {}

    def list_chats(self, engine, owner: str) -> list[ChatSummary]:
        """The owner's chats, newest first (insertion order reversed stands in for updated_at)."""
        now = datetime.now(UTC)
        return [ChatSummary(chat_id, title, now) for chat_id, (who, title, _) in reversed(self.chats.items()) if who == owner]

    def read_chat(self, engine, owner: str, chat_id) -> Chat | None:
        """One of the owner's chats, or None."""
        found = self.chats.get(str(chat_id))
        if found is None or found[0] != owner:
            return None
        return Chat(chat_id, found[1], datetime.now(UTC), [found[2][p] for p in sorted(found[2])])

    def save_turn(self, engine, owner: str, chat_id, turn: ChatTurn, max_chats: int, max_turns: int) -> str:
        """Mimic ``save_turn``'s results."""
        found = self.chats.get(str(chat_id))
        if found is not None and found[0] != owner:
            return "not_found"
        if found is None:
            if sum(who == owner for who, _, _ in self.chats.values()) >= max_chats:
                return "chat_limit"
            found = self.chats[str(chat_id)] = (owner, turn.question, {})
        found[2][turn.position] = turn
        return "saved"

    def delete_chat(self, engine, owner: str, chat_id) -> bool:
        """Delete one of the owner's chats; whether there was one."""
        found = self.chats.get(str(chat_id))
        if found is None or found[0] != owner:
            return False
        del self.chats[str(chat_id)]
        return True


@pytest.fixture
def store(monkeypatch) -> FakeChats:
    """The fake chat storage, patched into the router."""
    fake = FakeChats()
    for name in ("list_chats", "read_chat", "save_turn", "delete_chat"):
        monkeypatch.setattr(api.routers.chats, name, getattr(fake, name))
    return fake


def test_a_member_saves_lists_reopens_and_deletes_a_chat(site, store):
    me = signed_in()
    assert site.put(f"/v1/chats/{CHAT}/turns/0", json=TURN, headers=me).status_code == 204
    assert site.put(f"/v1/chats/{CHAT}/turns/1", json={**TURN, "stage": "error", "text": "", "answer": None,
                    "error": {"status": 502, "code": "provider_unavailable", "message": "The model failed."}},
                    headers=me).status_code == 204

    listed = site.get("/v1/chats", headers=me).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == CHAT and listed["items"][0]["title"] == TURN["question"]
    assert store.chats[CHAT][0] == "user_alice"

    chat = site.get(f"/v1/chats/{CHAT}", headers=me).json()
    assert [turn["position"] for turn in chat["turns"]] == [0, 1]
    assert chat["turns"][0]["retrieval"]["chunks"][0]["label"] == "C1"
    assert chat["turns"][0]["answer"]["answer"] == "About 2 V [C1]."
    assert chat["turns"][1]["error"]["code"] == "provider_unavailable"

    assert site.delete(f"/v1/chats/{CHAT}", headers=me).status_code == 204
    assert site.get(f"/v1/chats/{CHAT}", headers=me).json()["code"] == "not_found"
    assert site.delete(f"/v1/chats/{CHAT}", headers=me).status_code == 404


def test_another_callers_chat_looks_missing(site, store):
    site.put(f"/v1/chats/{CHAT}/turns/0", json=TURN, headers=signed_in())
    bob = signed_in(token(sub="user_bob"))
    assert site.get(f"/v1/chats/{CHAT}", headers=bob).status_code == 404
    assert site.put(f"/v1/chats/{CHAT}/turns/1", json=TURN, headers=bob).status_code == 404
    assert site.delete(f"/v1/chats/{CHAT}", headers=bob).status_code == 404
    assert site.get("/v1/chats", headers=bob).json() == {"items": [], "total": 0}
    assert len(store.chats[CHAT][2]) == 1, "nothing was written into Alice's chat"


def test_a_guest_keeps_chats_by_browser(site, store):
    assert site.put(f"/v1/chats/{CHAT}/turns/0", json=TURN, headers=guest()).status_code == 204
    assert store.chats[CHAT][0] == f"guest:{BROWSER}"
    assert site.get("/v1/chats", headers=guest()).json()["total"] == 1
    assert site.get("/v1/chats", headers=guest(OTHER_BROWSER)).json()["total"] == 0
    assert site.get("/v1/chats", headers=signed_in()).json()["total"] == 0, "a guest's chats do not move to an account"


@pytest.mark.parametrize("headers", [{}, guest(secret="guess")], ids=["no headers", "wrong secret"])
def test_without_a_session_or_a_vouched_guest_it_is_401(site, store, headers):
    response = site.get("/v1/chats", headers=headers)
    assert response.status_code == 401
    assert response.json() == {"detail": "Sign in to keep your chats.", "code": "sign_in_required"}


def test_a_full_chat_list_refuses_a_new_chat_with_409(site, store, monkeypatch):
    monkeypatch.setattr(api.routers.chats, "CHAT_MAX_PER_OWNER", 1)
    assert site.put(f"/v1/chats/{CHAT}/turns/0", json=TURN, headers=guest()).status_code == 204
    refused = site.put(f"/v1/chats/{uuid4()}/turns/0", json=TURN, headers=guest())
    assert refused.status_code == 409 and refused.json()["code"] == "chat_limit_reached"
    assert site.put(f"/v1/chats/{CHAT}/turns/1", json=TURN, headers=guest()).status_code == 204, "an existing chat still takes questions"


@pytest.mark.parametrize(
    ("path", "body"),
    [
        (f"/v1/chats/{CHAT}/turns/100", TURN),
        (f"/v1/chats/{CHAT}/turns/-1", TURN),
        ("/v1/chats/not-a-uuid/turns/0", TURN),
        (f"/v1/chats/{CHAT}/turns/0", {**TURN, "stage": "writing"}),
        (f"/v1/chats/{CHAT}/turns/0", {**TURN, "retrieval": {"chunks": "none"}}),
    ],
    ids=["past the last position", "negative position", "id not a UUID", "unfinished question", "malformed retrieval"],
)
def test_invalid_saves_are_refused(site, store, path, body):
    response = site.put(path, json=body, headers=guest())
    assert response.status_code == 422 and response.json()["code"] == "invalid_request"
    assert store.chats == {}


def test_an_oversized_question_is_refused(site, store, monkeypatch):
    monkeypatch.setattr(api.routers.chats, "CHAT_TURN_MAX_BYTES", 1000)
    response = site.put(f"/v1/chats/{CHAT}/turns/0", json={**TURN, "text": "x" * 1000}, headers=guest())
    assert response.status_code == 422 and response.json()["code"] == "request_too_large"
    assert store.chats == {}


def test_guest_saves_have_a_burst_limit_per_network(site, store):
    site.app.state.limits = replace(site.app.state.limits, saves=TokenBucket(1, 3600))
    assert site.put(f"/v1/chats/{CHAT}/turns/0", json=TURN, headers=guest()).status_code == 204
    refused = site.put(f"/v1/chats/{uuid4()}/turns/0", json=TURN, headers=guest(OTHER_BROWSER))
    assert refused.status_code == 429 and refused.json()["code"] == "rate_limited", "a new cookie on the same network waits too"
    assert site.put(f"/v1/chats/{CHAT}/turns/1", json=TURN, headers=signed_in()).status_code == 404, "members have their own bucket"


def test_with_sign_in_off_every_caller_shares_the_local_owner(client, store):
    assert client.put(f"/v1/chats/{CHAT}/turns/0", json=TURN).status_code == 204
    assert store.chats[CHAT][0] == "local"
