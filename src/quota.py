"""The daily question limit: count each signed-in user's questions in Postgres.

Where it sits: the query routes (``api/routers/query.py``) take one question
from the user's allowance before retrieving, through ``RAGService``, and give
it back when the answer fails, so a provider outage costs the user nothing.
Counts live in the ``query_usage`` table (``src/db/schema.py``), one row per
user and UTC day, so the limit resets at midnight UTC without a cleanup job.

The check and the count are one SQL statement: an insert that, when the row
already exists, adds one only while the count is below the limit. Postgres
locks the row for that statement, so two questions sent at the same moment
cannot both take the last place.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import Engine, update
from sqlalchemy.dialects.postgresql import insert

from src.db.schema import query_usage


@dataclass(frozen=True)
class Allowance:
    """One question taken from a user's daily allowance.

    Attributes:
        user_id: The Clerk user id the question was counted for.
        day: The UTC day it was counted on; giving it back uses the same day,
            even when the answer fails after midnight.
        remaining: Questions left that day after this one.
    """

    user_id: str
    day: date
    remaining: int


def utc_today() -> date:
    """The current UTC date, the day the limit counts by."""
    return datetime.now(UTC).date()


def take_query(engine: Engine, user_id: str, limit: int, day: date | None = None) -> Allowance | None:
    """Count one question for ``user_id`` if the day's limit allows it.

    Args:
        engine: The database engine.
        user_id: The Clerk user id.
        limit: Questions allowed per day, at least 1.
        day: The day to count on; today in UTC by default.

    Returns:
        The allowance taken, or None when the user has already asked
        ``limit`` questions that day (nothing is counted then).
    """
    day = day or utc_today()
    statement = (
        insert(query_usage)
        .values(user_id=user_id, day=day, used=1)
        .on_conflict_do_update(
            index_elements=[query_usage.c.user_id, query_usage.c.day],
            set_={"used": query_usage.c.used + 1},
            where=query_usage.c.used < limit,
        )
        .returning(query_usage.c.used)
    )
    with engine.begin() as connection:
        used = connection.execute(statement).scalar_one_or_none()
    return None if used is None else Allowance(user_id, day, limit - used)


def return_query(engine: Engine, allowance: Allowance) -> None:
    """Give back a question whose answer failed, so it does not count."""
    statement = (
        update(query_usage)
        .where(query_usage.c.user_id == allowance.user_id, query_usage.c.day == allowance.day, query_usage.c.used > 0)
        .values(used=query_usage.c.used - 1)
    )
    with engine.begin() as connection:
        connection.execute(statement)
