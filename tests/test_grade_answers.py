"""Tests for the prompt and reply handling in ``evals/grade_answers.py`` (no model loaded)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

import evals.grade_answers as grade_answers
from evals.grade_answers import (
    agrees, build_prompt, comparison, figure_sent, grade_file, graded_path, parse_grade, prompt_hash,
)

FACT = {
    "type": "text", "question": "What is the LM317's output range?", "expected_answer": "1.25 V to 37 V.",
    "key_facts": ["1.25 V", "37 V"], "answer": "From 1.25 V up to 37 V [C1].",
}


def test_prompt_lists_key_facts_and_requires_them() -> None:
    prompt = build_prompt(FACT)
    assert "Key facts a correct answer contains: 1.25 V; 37 V" in prompt
    assert "agrees with the reference and contains every key fact" in prompt
    assert "Answer to grade: From 1.25 V up to 37 V [C1]." in prompt


def test_not_stated_prompt_asks_for_a_refusal_without_invented_values() -> None:
    prompt = build_prompt(FACT | {"type": "not_stated", "key_facts": []})
    assert "a correct answer says so and gives no invented value" in prompt
    assert "Key facts" not in prompt


def test_parse_grade_reads_json_inside_extra_text() -> None:
    assert parse_grade('Sure: {"grade": "partial", "reason": "Misses 37 V."}') == {"grade": "partial", "reason": "Misses 37 V."}
    unreadable = parse_grade("I think it is fine.")
    assert unreadable["grade"] is None and unreadable["reason"] == "I think it is fine."


def test_agreement_only_where_the_fact_check_is_decisive() -> None:
    assert agrees("correct", 1.0) is True
    assert agrees("partial", 1.0) is False
    assert agrees("incorrect", 0.0) is True
    assert agrees("correct", 0.5) is None
    assert agrees("correct", None) is None


def test_comparison_reports_each_run_against_the_first_on_shared_questions() -> None:
    def rows(grades: list[str]) -> list[dict]:
        return [{"id": f"q{n}", "type": "text", "grade": g, "retrieval_hit": g == "correct"} for n, g in enumerate(grades)]

    report = comparison({"mmr": rows(["correct", "incorrect", "incorrect"]), "hybrid": rows(["correct", "correct", "correct"])})
    assert "On the 3 questions every run answered" in report
    assert "mmr" in report and "33%" in report
    assert "hybrid" in report and "+66.7%" in report


def test_comparison_names_questions_missing_from_a_run() -> None:
    base = [{"id": "q1", "type": "text", "grade": "correct", "retrieval_hit": True},
            {"id": "q2", "type": "text", "grade": "correct", "retrieval_hit": True}]
    report = comparison({"mmr": base, "hybrid": base[:1]})
    assert "On the 1 questions every run answered" in report
    assert "Left out, missing from at least one run: q2" in report


def test_graded_path_never_overwrites_the_answers() -> None:
    assert graded_path(Path("r/answers-gemini-mmr.jsonl")) == Path("r/graded-gemini-mmr.jsonl")
    with pytest.raises(ValueError):
        graded_path(Path("r/my-run.jsonl"))


def test_prompt_hash_changes_with_the_answer_or_the_reference() -> None:
    assert prompt_hash(FACT) == prompt_hash(dict(FACT))
    assert prompt_hash(FACT) != prompt_hash(FACT | {"answer": "1.2 V to 37 V."})
    assert prompt_hash(FACT) != prompt_hash(FACT | {"key_facts": ["1.25 V"]})


def test_figure_sent_checks_the_relevant_chunks_figures() -> None:
    entry = {
        "type": "figure",
        "chunks": [{"label": "C1", "record_id": "a", "image_paths": ["x.jpg"]},
                   {"label": "C4", "record_id": "b", "image_paths": ["y.jpg"]}],
        "figures": [{"label": "IMG1", "chunk": "C1"}],
    }
    assert figure_sent(entry, {"a"}) is True
    assert figure_sent(entry, {"b"}) is False
    assert figure_sent(entry, {"z"}) is None
    assert figure_sent(entry | {"type": "text"}, {"a"}) is None


def test_grade_file_reuses_current_grades_and_leaves_out_older_wording(tmp_path: Path, monkeypatch) -> None:
    golden = tmp_path / "golden.json"
    questions = [
        {"id": "q1", "question": FACT["question"], "type": "text", "expected_answer": FACT["expected_answer"],
         "key_facts": FACT["key_facts"], "relevant_record_ids": ["a"], "document": "lm317"},
        {"id": "q2", "question": "New wording?", "type": "text", "expected_answer": "x",
         "key_facts": [], "relevant_record_ids": ["a"], "document": "lm317"},
    ]
    golden.write_text(json.dumps({"questions": questions}))
    monkeypatch.setattr(grade_answers, "GOLDEN_SET", golden)
    chunk = [{"label": "C1", "record_id": "a", "source": "lm317", "image_paths": []}]
    answers = tmp_path / "answers-run.jsonl"
    answers.write_text(
        json.dumps({"id": "q1", "question": FACT["question"], "answer": FACT["answer"], "chunks": chunk, "figures": []})
        + "\n\n"
        + json.dumps({"id": "q2", "question": "Old wording?", "answer": "x", "chunks": chunk, "figures": []}) + "\n"
    )
    current = FACT | {"type": "text"}
    (tmp_path / "graded-run.jsonl").write_text(json.dumps(
        {"id": "q1", "prompt_hash": prompt_hash(current), "grade": "correct", "reason": "ok"}) + "\n")
    # Every grade is current, so no model is loaded (MLX is not imported).
    rows = grade_file(answers, [])
    assert [(row["id"], row["grade"], row["retrieval_hit"], row["key_facts_found"]) for row in rows] == [
        ("q1", "correct", True, 1.0)
    ]
    assert rows[0]["grader"] == grade_answers.GRADER
