"""Tests for the report stage in ``evals/stages/report.py`` (no model, no network)."""

from __future__ import annotations

from evals.stages.report import answers_table, comparison, retrieval_table


def _row(qid: str, grade: str, hit: bool, facts: float | None = 1.0) -> dict:
    """A grades.jsonl row with an answer and a retrieval record."""
    return {
        "id": qid, "type": "text",
        "code": {"final_hit": hit, "pool_hit": True, "rank": 1 if hit else 3, "own_document": True,
                 "answer_retrieval_hit": hit, "key_facts_found": facts, "figure_sent": None},
        "model": {"judge": "j", "prompt_hash": "h", "grade": grade, "reason": "r"},
        "judge_agrees_with_key_facts": (grade == "correct") == (facts == 1) if facts in (0, 1) else None,
    }


def test_tables_label_who_gave_each_score() -> None:
    rows = [_row("q1", "correct", True), _row("q2", "incorrect", False, facts=1.0)]
    retrieval = "\n".join(retrieval_table(rows))
    answers = "\n".join(answers_table(rows))
    assert "## Retrieval [code]" in retrieval and "| all | 2 | 50% | 100% | 0.67 | 100% |" in retrieval
    assert "correct [model]" in answers and "all key facts [code]" in answers
    assert "agrees on 1 of 2" in answers and "- q2: judged incorrect, key facts 100%" in answers


def test_retrieval_table_is_left_out_when_the_stage_did_not_run() -> None:
    row = _row("q1", "correct", True)
    row["code"] |= {"final_hit": None, "pool_hit": None, "rank": None, "own_document": None}
    assert retrieval_table([row]) == []


def test_comparison_uses_only_questions_both_runs_scored() -> None:
    base = [_row("q1", "incorrect", False), _row("q2", "incorrect", False), _row("q3", "correct", True)]
    this = [_row("q1", "correct", True), _row("q2", "correct", True)]
    text = "\n".join(comparison(this, base, "baseline-run"))
    assert "## Against baseline-run" in text
    assert "| correct [model] | 2 | 100% | 0% | +100.0%" in text


def test_comparison_says_so_when_the_runs_share_no_metric() -> None:
    answered = _row("q1", "correct", True)
    answered["code"] |= {"final_hit": None}
    retrieved = _row("q1", "correct", True)
    retrieved["code"] |= {"answer_retrieval_hit": None, "key_facts_found": None}
    retrieved["model"] = None
    assert "share no scored metric" in "\n".join(comparison([retrieved], [answered], "other"))
