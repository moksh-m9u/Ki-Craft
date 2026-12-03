"""The daily token budget: count the model tokens each signed-in user spends, in Postgres.

Where it sits: before a question is answered with the server's model key,
``api/limits.py`` reserves tokens for it through ``RAGService``; when the
answer ends, the reservation is replaced by the tokens the model really used
(``Usage.total_tokens``), and when the answer fails it is given back, so a
provider outage costs the user nothing. Counts live in the ``query_usage``
table (``src/db/schema.py``), one row per user and UTC day, so the budget
resets at midnight UTC without a cleanup job.

Why reserve first: the real cost is known only at the end of the answer, but
the check has to happen before the model is called. Reserving a typical
answer's tokens up front means that several questions sent at once each
count before any of them ends, and a visitor who leaves mid-answer still pays
for the tokens the model was already given.

The check and the reservation are one SQL statement: an insert that, when the
row already exists, adds the reservation only while the day's tokens are
below the budget. Postgres locks the row for that statement, so two
questions sent at the same moment are counted one after the other. The last
answer of a day may go over the budget; the next question is then refused.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import Engine, func, update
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
        remaining: Tokens left that day after this reservation, never below 0.
    """

    user_id: str
    day: date
    reserved: int
    remaining: int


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
    return None if tokens is None else Reservation(user_id, day, reserve, max(0, budget - tokens))


def settle_tokens(engine: Engine, reservation: Reservation, spent: int) -> None:
    """Replace a reservation with the tokens the answer really used."""
    _adjust(engine, reservation, tokens=spent - reservation.reserved, questions=0)


def release_tokens(engine: Engine, reservation: Reservation) -> None:
    """Give back a reservation whose answer failed, with its question."""
    _adjust(engine, reservation, tokens=-reservation.reserved, questions=-1)


def _adjust(engine: Engine, reservation: Reservation, tokens: int, questions: int) -> None:
    """Add ``tokens`` and ``questions`` to the reservation's row, neither going below 0."""
    statement = (
        update(query_usage)
        .where(query_usage.c.user_id == reservation.user_id, query_usage.c.day == reservation.day)
        .values(
            tokens=func.greatest(query_usage.c.tokens + tokens, 0),
            used=func.greatest(query_usage.c.used + questions, 0),
        )
    )
    with engine.begin() as connection:
        connection.execute(statement)
