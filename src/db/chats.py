"""Saved chats in Postgres: list an owner's chats, read one, save a question into one, delete one.

Where it sits: the site saves each question once it has ended (answered,
stopped or failed) and reads chats back for its chat list. The API's chat
routes call these functions through ``RAGService.run_db``. They store and
return what the site sends; the model never reads them, so a saved chat is
history, not memory.

Every function takes the chat's owner, a Clerk user id or a guest's browser
key (``guest:<id>``), and only ever touches that owner's rows. A chat that
belongs to someone else looks exactly like one that does not exist, so a
caller cannot learn which chat ids are in use.

The site chooses a new chat's id, so the chat row is created by saving its
first question; there is no separate "create" step that could leave empty
chats behind. Before creating one, ``save_turn`` counts the owner's chats
against a limit. Two first questions sent at the same moment could both see
room for one more, so the count runs under a transaction-scoped advisory
lock on the owner: Postgres lets one such transaction at a time hold the
lock for a given key and frees it when the transaction ends.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import Engine, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from src.db.schema import chat_turns, chats

# Longest title kept in the chat list; the whole question stays in its turn.
TITLE_CHARACTERS = 80


@dataclass(frozen=True)
class ChatTurn:
    """One question of a chat and how it ended, as the site showed it.

    Attributes:
        position: 0 for the chat's first question, then 1, 2, ...
        question: What was asked.
        mode: "answer" (chunks, then a written answer) or "retrieve" (chunks only).
        stage: "complete", "stopped" or "error".
        text: The answer as far as it was written.
        retrieval: The API's retrieval result (query, chunks), or None.
        answer: The API's finished answer (answer, figures, citations), or None.
        error: ``{status, code, message}`` when the question failed, else None.
        seconds: Seconds from asking to the end, or None.
    """

    position: int
    question: str
    mode: str
    stage: str
    text: str = ""
    retrieval: dict[str, Any] | None = None
    answer: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    seconds: float | None = None


@dataclass(frozen=True)
class ChatSummary:
    """One entry of the chat list.

    Attributes:
        id: The chat's id.
        title: Its first saved question, shortened.
        updated_at: When a question was last saved into it.
    """

    id: UUID
    title: str
    updated_at: datetime


@dataclass(frozen=True)
class Chat:
    """A whole chat: its summary fields and its questions in order."""

    id: UUID
    title: str
    updated_at: datetime
    turns: list[ChatTurn]


def list_chats(engine: Engine, owner: str) -> list[ChatSummary]:
    """The owner's chats, most recently used first."""
    statement = (
        select(chats.c.id, chats.c.title, chats.c.updated_at)
        .where(chats.c.owner == owner)
        .order_by(chats.c.updated_at.desc())
    )
    with engine.connect() as connection:
        return [ChatSummary(row.id, row.title, row.updated_at) for row in connection.execute(statement)]


def read_chat(engine: Engine, owner: str, chat_id: UUID) -> Chat | None:
    """One of the owner's chats with its questions in order, or None if the owner has no such chat."""
    with engine.connect() as connection:
        head = connection.execute(
            select(chats.c.id, chats.c.title, chats.c.updated_at).where(chats.c.id == chat_id, chats.c.owner == owner)
        ).one_or_none()
        if head is None:
            return None
        rows = connection.execute(
            select(chat_turns).where(chat_turns.c.chat_id == chat_id).order_by(chat_turns.c.position)
        )
        turns = [
            ChatTurn(
                position=row.position, question=row.question, mode=row.mode, stage=row.stage, text=row.text,
                retrieval=row.retrieval, answer=row.answer, error=row.error, seconds=row.seconds,
            )
            for row in rows
        ]
    return Chat(head.id, head.title, head.updated_at, turns)


SaveResult = Literal["saved", "not_found", "chat_limit", "turn_limit"]


def save_turn(engine: Engine, owner: str, chat_id: UUID, turn: ChatTurn, max_chats: int, max_turns: int) -> SaveResult:
    """Save one question into a chat, creating the chat if it is new; saving a position again replaces it.

    Args:
        engine: The database engine.
        owner: Whose chat it is.
        chat_id: The chat's id, chosen by the site.
        turn: The question and how it ended.
        max_chats: Chats one owner may keep; a new chat beyond it is refused.
        max_turns: Questions one chat may hold; ``turn.position`` must be below it.

    Returns:
        "saved"; "not_found" when the id belongs to another owner's chat;
        "chat_limit" when the chat is new and the owner already has
        ``max_chats``; "turn_limit" when the position is ``max_turns`` or
        more. Nothing is written unless the result is "saved".
    """
    if turn.position >= max_turns:
        return "turn_limit"
    with engine.begin() as connection:
        # Held until this transaction ends, so the owner's chats are counted one save at a time.
        connection.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(owner, 0))))
        found = connection.execute(select(chats.c.owner).where(chats.c.id == chat_id)).scalar_one_or_none()
        if found is not None and found != owner:
            return "not_found"
        if found is None:
            count = connection.execute(select(func.count()).select_from(chats).where(chats.c.owner == owner)).scalar_one()
            if count >= max_chats:
                return "chat_limit"
            connection.execute(
                insert(chats).values(id=chat_id, owner=owner, title=_title(turn.question))
            )
        else:
            connection.execute(update(chats).where(chats.c.id == chat_id).values(updated_at=func.now()))
        values = {
            "question": turn.question, "mode": turn.mode, "stage": turn.stage, "text": turn.text,
            "retrieval": turn.retrieval, "answer": turn.answer, "error": turn.error, "seconds": turn.seconds,
        }
        connection.execute(
            insert(chat_turns)
            .values(chat_id=chat_id, position=turn.position, **values)
            .on_conflict_do_update(
                index_elements=[chat_turns.c.chat_id, chat_turns.c.position],
                set_={**values, "saved_at": func.now()},
            )
        )
    return "saved"


def delete_chat(engine: Engine, owner: str, chat_id: UUID) -> bool:
    """Delete one of the owner's chats and its questions; whether there was one to delete."""
    statement = delete(chats).where(chats.c.id == chat_id, chats.c.owner == owner).returning(chats.c.id)
    with engine.begin() as connection:
        return connection.execute(statement).scalar_one_or_none() is not None


def _title(question: str) -> str:
    """A question shortened to fit the chat list, on one line."""
    line = " ".join(question.split())
    return line if len(line) <= TITLE_CHARACTERS else line[: TITLE_CHARACTERS - 3].rstrip() + "..."
