"""Tests for src/db/chats.py: saved chats, checked on the SQL they send (no database needed)."""

from uuid import uuid4

from sqlalchemy.dialects import postgresql

from src.db.chats import ChatTurn, _title, delete_chat, list_chats, read_chat, save_turn

CHAT = uuid4()
TURN = ChatTurn(position=0, question="What is the LM317 dropout voltage?", mode="answer", stage="complete", text="About 2 V [C1].")


def _words(statement) -> str:
    """A statement compiled for Postgres, whitespace collapsed and lower-cased."""
    return " ".join(str(statement.compile(dialect=postgresql.dialect())).split()).lower()


class Recorder:
    """An engine and connection in one: records each statement and answers with the next scripted result."""

    def __init__(self, *results):
        self.sql, self.params, self.results = [], [], list(results)

    def begin(self):
        return self

    connect = begin

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, statement):
        self.sql.append(_words(statement))
        self.params.append(statement.compile(dialect=postgresql.dialect()).params)
        self.result = self.results.pop(0) if self.results else None
        return self

    def scalar_one_or_none(self):
        return self.result

    scalar_one = scalar_one_or_none

    def one_or_none(self):
        return self.result

    def __iter__(self):
        return iter(self.result or [])


def test_a_new_chat_is_counted_under_the_owners_lock_then_created_with_its_first_question():
    engine = Recorder(None, None, 3)  # lock, no chat with this id, 3 chats so far
    assert save_turn(engine, "user_a", CHAT, TURN, max_chats=100, max_turns=100) == "saved"
    lock, find, count, create, turn = engine.sql
    assert "pg_advisory_xact_lock(hashtextextended(" in lock
    assert "where chats.id =" in find
    assert "count(*)" in count and "from chats where chats.owner =" in count
    assert create.startswith("insert into chats (id, owner, title)")
    assert engine.params[3]["title"] == TURN.question
    assert turn.startswith("insert into chat_turns") and "on conflict (chat_id, position) do update set" in turn


def test_saving_into_an_existing_chat_moves_it_up_the_list_and_replaces_the_position():
    engine = Recorder(None, "user_a")
    assert save_turn(engine, "user_a", CHAT, TURN, max_chats=100, max_turns=100) == "saved"
    assert engine.sql[2].startswith("update chats set updated_at=now()")
    assert "on conflict (chat_id, position) do update" in engine.sql[3]
    assert not any("count(*)" in sql for sql in engine.sql), "an existing chat is not counted against the limit"


def test_another_owners_chat_is_not_found_and_nothing_is_written():
    engine = Recorder(None, "user_b")
    assert save_turn(engine, "user_a", CHAT, TURN, max_chats=100, max_turns=100) == "not_found"
    assert len(engine.sql) == 2


def test_a_new_chat_past_the_limit_is_refused():
    engine = Recorder(None, None, 100)
    assert save_turn(engine, "user_a", CHAT, TURN, max_chats=100, max_turns=100) == "chat_limit"
    assert not any(sql.startswith("insert") for sql in engine.sql)


def test_a_question_past_the_chats_length_is_refused_before_the_database():
    engine = Recorder()
    late = ChatTurn(position=100, question="q", mode="answer", stage="complete")
    assert save_turn(engine, "user_a", CHAT, late, max_chats=100, max_turns=100) == "turn_limit"
    assert engine.sql == []


def test_reads_and_deletes_only_touch_the_owners_rows():
    list_engine = Recorder([])
    assert list_chats(list_engine, "guest:abc") == []
    assert "where chats.owner =" in list_engine.sql[0] and "order by chats.updated_at desc" in list_engine.sql[0]

    read_engine = Recorder(None)
    assert read_chat(read_engine, "guest:abc", CHAT) is None
    assert "where chats.id =" in read_engine.sql[0] and "and chats.owner =" in read_engine.sql[0]
    assert len(read_engine.sql) == 1, "the turns are not read for a chat the owner does not have"

    delete_engine = Recorder(CHAT)
    assert delete_chat(delete_engine, "guest:abc", CHAT) is True
    assert "delete from chats where chats.id =" in delete_engine.sql[0] and "and chats.owner =" in delete_engine.sql[0]
    assert delete_chat(Recorder(None), "guest:abc", CHAT) is False


def test_titles_are_one_shortened_line():
    assert _title("  What is\nthe dropout?  ") == "What is the dropout?"
    long = _title("word " * 40)
    assert len(long) == 80 and long.endswith("...")
