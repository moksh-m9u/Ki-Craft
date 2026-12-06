"""Usage counts in Postgres: the daily token budget of signed-in users, and the questions guests may ask.

Where it sits: ``api/limits.py`` calls these functions through
``RAGService.run_db`` before a question is answered with the server's model
key, and again when the answer ends. Counts live in the ``query_usage``
table (``src/db/schema.py``), one row per key and UTC day, so daily limits
reset at midnight UTC without a cleanup job.

Signed-in users: tokens are reserved when a question starts, then replaced
by the tokens the model really used (``Usage.total_tokens``) when the answer
ends, or given back when it fails, so a provider outage costs nothing. The
real cost is known only at the end, but the check has to happen before the
model is called; reserving a typical answer up front means several questions
sent at once each count before any of them ends, and a visitor who leaves
mid-answer still pays for what the model was already given. The check and
the reservation are one SQL statement: an insert that, when the row already
exists, adds the reservation only while the day's tokens are below the
budget. Postgres locks the row for that statement, so two questions sent at
the same moment are counted one after the other. The last answer of a day
may go over the budget; the next question is then refused.

Guests (no account): questions are counted, not tokens, under two keys: the
browser (a random id the site keeps in a cookie), across all days, and the
visitor's IP address, per day, stored only as a hash. Both must have room,
and both are counted in one transaction, so a refusal by either counts
nothing. Clearing the cookie gives a browser new questions; the IP limit
caps how far that goes.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Literal

from sqlalchemy import ColumnElement, Connection, Date, Engine, ScalarSelect, func, literal, select, update
from sqlalchemy.dialects.postgresql import insert

from src.db.schema import query_usage


@dataclass(frozen=True)
class Reservation:
    """Tokens set aside for one question from a user's daily budget.

    Attributes:
        user_id: The Clerk user id the tokens were reserved for.
        day: The UTC day they were reserved on; settling uses the same day,
            even when the answer ends after midnight.
        reserved: The tokens set aside.
    """

    user_id: str
    day: date
    reserved: int


def utc_today() -> date:
    """The current UTC date, the day the budget counts by."""
    return datetime.now(UTC).date()


def reserve_tokens(engine: Engine, user_id: str, budget: int, reserve: int, day: date | None = None) -> Reservation | None:
    """Set aside ``reserve`` tokens for one question if the day's budget is not spent.

    Args:
        engine: The database engine.
        user_id: The Clerk user id.
        budget: Tokens allowed per day, at least 1.
        reserve: Tokens to set aside until the real count is known.
        day: The day to count on; today in UTC by default.

    Returns:
        The reservation, or None when the user has already spent ``budget``
        tokens that day (nothing is counted then).
    """
    day = day or utc_today()
    statement = (
        insert(query_usage)
        .values(user_id=user_id, day=day, used=1, tokens=reserve)
        .on_conflict_do_update(
            index_elements=[query_usage.c.user_id, query_usage.c.day],
            set_={"used": query_usage.c.used + 1, "tokens": query_usage.c.tokens + reserve},
            where=query_usage.c.tokens < budget,
        )
        .returning(query_usage.c.tokens)
    )
    with engine.begin() as connection:
        tokens = connection.execute(statement).scalar_one_or_none()
    return None if tokens is None else Reservation(user_id, day, reserve)


def settle_tokens(engine: Engine, reservation: Reservation, spent: int) -> None:
    """Replace a reservation with the tokens the answer really used."""
    _adjust(engine, reservation, tokens=spent - reservation.reserved, questions=0)


def release_tokens(engine: Engine, reservation: Reservation) -> None:
    """Give back a reservation whose answer failed, with its question."""
    _adjust(engine, reservation, tokens=-reservation.reserved, questions=-1)


def tokens_spent(engine: Engine, user_id: str, day: date | None = None) -> int:
    """The tokens a user has spent (or reserved) on ``day``, today in UTC by default."""
    statement = select(query_usage.c.tokens).where(query_usage.c.user_id == user_id, query_usage.c.day == (day or utc_today()))
    with engine.connect() as connection:
        return connection.execute(statement).scalar_one_or_none() or 0


def _adjust(engine: Engine, reservation: Reservation, tokens: int, questions: int) -> None:
    """Add ``tokens`` and ``questions`` to the reservation's row, neither going below 0."""
    with engine.begin() as connection:
        _add(connection, reservation.user_id, reservation.day, questions=questions, tokens=tokens)


def _add(connection: Connection, key: str, day: date, questions: int, tokens: int = 0) -> None:
    """Add ``questions`` and ``tokens`` to one row, neither going below 0."""
    connection.execute(
        update(query_usage)
        .where(query_usage.c.user_id == key, query_usage.c.day == day)
        .values(
            tokens=func.greatest(query_usage.c.tokens + tokens, 0),
            used=func.greatest(query_usage.c.used + questions, 0),
        )
    )


@dataclass(frozen=True)
class GuestPass:
    """One guest question counted under both keys, kept to give it back if the answer fails.

    Attributes:
        browser_key: The ``query_usage`` key of the guest's browser.
        ip_key: The ``query_usage`` key of the visitor's IP address (a hash).
        day: The UTC day the question was counted on.
    """

    browser_key: str
    ip_key: str
    day: date


def browser_key(guest_id: str) -> str:
    """The key of a guest's browser, shared by ``query_usage`` and ``chats.owner``."""
    return f"guest:{guest_id}"


def guest_keys(guest_id: str, ip: str) -> tuple[str, str]:
    """The ``query_usage`` keys of a guest's browser and IP address; the IP is stored only as a hash."""
    return browser_key(guest_id), "guest-ip:" + hashlib.sha256(ip.encode()).hexdigest()[:32]


def admit_guest(
    engine: Engine, guest_id: str, ip: str, per_browser: int, per_ip: int, day: date | None = None
) -> GuestPass | Literal["browser", "ip"]:
    """Count one guest question if both the browser and the IP address have room.

    Args:
        engine: The database engine.
        guest_id: The browser's random id, from the site's cookie.
        ip: The visitor's IP address.
        per_browser: Questions one browser may ask, over all days.
        per_ip: Questions one IP address may ask per UTC day.
        day: The day to count on; today in UTC by default.

    Returns:
        The pass, or which limit refused the question (nothing is counted then).
    """
    day = day or utc_today()
    browser_key, ip_key = guest_keys(guest_id, ip)
    with engine.connect() as connection:
        if not _count_if_room(connection, ip_key, day, _asked(ip_key, day) < per_ip):
            connection.rollback()
            return "ip"
        if not _count_if_room(connection, browser_key, day, _asked(browser_key) < per_browser):
            connection.rollback()  # the IP's count above is undone with it
            return "browser"
        connection.commit()
    return GuestPass(browser_key, ip_key, day)


def _asked(key: str, day: date | None = None) -> ScalarSelect:
    """The questions counted under ``key``: on ``day``, or over all days when it is None."""
    statement = select(func.coalesce(func.sum(query_usage.c.used), 0)).where(query_usage.c.user_id == key)
    if day is not None:
        statement = statement.where(query_usage.c.day == day)
    return statement.scalar_subquery()


def _count_if_room(connection: Connection, key: str, day: date, room: ColumnElement[bool]) -> bool:
    """Add one question to ``key``'s row for ``day`` only while ``room`` holds; whether it was added.

    ``room`` guards both paths of the upsert: the insert of a new row (an
    ``INSERT ... SELECT ... WHERE``) and the update of an existing one, so a
    browser's first question of a new day is still checked against the
    questions it asked on earlier days.
    """
    source = select(literal(key), literal(day, Date), literal(1), literal(0)).where(room)
    statement = (
        insert(query_usage)
        .from_select(["user_id", "day", "used", "tokens"], source)
        .on_conflict_do_update(
            index_elements=[query_usage.c.user_id, query_usage.c.day],
            set_={"used": query_usage.c.used + 1},
            where=room,
        )
        .returning(query_usage.c.used)
    )
    return connection.execute(statement).scalar_one_or_none() is not None


def release_guest(engine: Engine, guest_pass: GuestPass) -> None:
    """Give back a guest question whose answer failed, under both keys."""
    with engine.begin() as connection:
        _add(connection, guest_pass.browser_key, guest_pass.day, questions=-1)
        _add(connection, guest_pass.ip_key, guest_pass.day, questions=-1)


def guest_questions_left(
    engine: Engine, guest_id: str, ip: str, per_browser: int, per_ip: int, day: date | None = None
) -> int:
    """How many more questions a guest may ask: the smaller of the browser's and the IP address's room."""
    browser_key, ip_key = guest_keys(guest_id, ip)
    with engine.connect() as connection:
        asked_browser = connection.execute(select(_asked(browser_key))).scalar_one()
        asked_ip = connection.execute(select(_asked(ip_key, day or utc_today()))).scalar_one()
    return max(0, min(per_browser - asked_browser, per_ip - asked_ip))
