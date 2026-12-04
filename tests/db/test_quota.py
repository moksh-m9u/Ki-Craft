"""Tests for src/db/quota.py: the SQL that counts members' tokens and guests' questions (no database needed)."""

from sqlalchemy.dialects import postgresql


def _words(sql: str) -> str:
    """SQL with its whitespace collapsed and lower-cased, so layout and keyword case do not matter."""
    return " ".join(sql.split()).lower()


def test_daily_tokens_are_checked_and_reserved_in_one_statement():
    """The budget check is the upsert's WHERE, so questions sent at once are counted one after the other."""
    from src.db.quota import Reservation, release_tokens, reserve_tokens, settle_tokens

    class Recorder:
        """An engine that records the SQL it is given and answers with a fixed token count."""

        def __init__(self, tokens):
            self.sql, self.tokens = [], tokens

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, statement):
            self.sql.append(_words(str(statement.compile(dialect=postgresql.dialect()))).replace(" = ", "="))
            return self

        def scalar_one_or_none(self):
            return self.tokens

    engine = Recorder(tokens=48_000)
    reservation = reserve_tokens(engine, "user_a", budget=50_000, reserve=8_000)
    assert reservation is not None and reservation.reserved == 8_000
    assert "on conflict (user_id, day) do update set used=(query_usage.used +" in engine.sql[0]
    assert "tokens=(query_usage.tokens +" in engine.sql[0]
    assert "where query_usage.tokens <" in engine.sql[0] and "returning query_usage.tokens" in engine.sql[0]
    assert reserve_tokens(Recorder(tokens=None), "user_a", budget=50_000, reserve=8_000) is None

    settle_tokens(engine, Reservation("user_a", reservation.day, 8_000), spent=7_000)
    release_tokens(engine, Reservation("user_a", reservation.day, 8_000))
    for sql in engine.sql[1:]:
        assert "tokens=greatest(query_usage.tokens +" in sql and "used=greatest(query_usage.used +" in sql


def test_guest_questions_are_checked_on_insert_as_well_as_on_update():
    """A browser's first question of a new day must still count its questions on earlier days."""
    from datetime import date

    from src.db.quota import _asked, _count_if_room

    class Recorder:
        """A connection that records the SQL it is given and reports one row added."""

        sql = ""

        def execute(self, statement):
            self.sql = _words(str(statement.compile(dialect=postgresql.dialect())))
            return self

        def scalar_one_or_none(self):
            return 1

    connection = Recorder()
    assert _count_if_room(connection, "guest:abc", date(2026, 12, 3), _asked("guest:abc") < 2)
    insert_part, _, update_part = connection.sql.partition("on conflict")
    assert "insert into query_usage (user_id, day, used, tokens) select" in insert_part
    assert "where (select coalesce(sum(query_usage.used)" in insert_part, "the insert is guarded"
    assert "do update set used=(query_usage.used +" in update_part.replace(" = ", "=")
    assert "where (select coalesce(sum(query_usage.used)" in update_part, "and so is the update"
    assert "query_usage.day" not in insert_part.split("where", 1)[1], "a browser's questions are summed over all days"
