"""Tests for the grade stage in ``evals/stages/grade.py``: code and model scores kept apart (no model, no network)."""

from __future__ import annotations

import json
from pathlib import Path

from evals.graders.model.answer_judge import prompt_hash
from evals.stages.grade import agrees, run_grade
from evals.stages.results_folder import ResultsFolder, read_lines

QUESTIONS = [
    {"id": "q1", "question": "What is the LM317's output range?", "type": "text", "document": "lm317",
     "expected_answer": "1.25 V to 37 V.", "key_facts": ["1.25 V", "37 V"], "relevant_record_ids": ["a"], "reviewed": True},
    {"id": "q2", "question": "New wording?", "type": "text", "document": "lm317",
     "expected_answer": "x", "key_facts": [], "relevant_record_ids": ["a"], "reviewed": True},
    {"id": "q3", "question": "Dropout?", "type": "text", "document": "lm317",
     "expected_answer": "3 V.", "key_facts": ["3 V"], "relevant_record_ids": ["b"], "reviewed": True},
]
CHUNK = [{"label": "C1", "record_id": "a", "source": "lm317", "image_paths": []}]


class FakeJudge:
    """Grades everything incorrect and counts its calls."""

    def __init__(self) -> None:
        self.calls = []

    def grade(self, entry: dict) -> dict:
        self.calls.append(entry["id"])
        return {"judge": "fake", "prompt_hash": prompt_hash(entry), "grade": "incorrect", "reason": "fake"}


def _results(tmp_path: Path, monkeypatch) -> ResultsFolder:
    """A results folder holding one retrieval record and three answers: current, older wording, and new."""
    monkeypatch.setattr("evals.stages.results_folder.load_questions", lambda: QUESTIONS)
    results = ResultsFolder("live", "model", tmp_path)
    lines = lambda rows: "".join(json.dumps(row) + "\n" for row in rows)  # noqa: E731
    (tmp_path / "retrieval.jsonl").write_text(lines([
        {"id": "q1", "question": QUESTIONS[0]["question"], "final": [["x", "lm317"]], "pool": [["x", "lm317"], ["a", "lm317"]]},
    ]))
    (tmp_path / "answers.jsonl").write_text(lines([
        {"id": "q1", "question": QUESTIONS[0]["question"], "answer": "From 1.25 V up to 37 V [C1].", "chunks": CHUNK, "figures": []},
        {"id": "q2", "question": "Old wording?", "answer": "x", "chunks": CHUNK, "figures": []},
        {"id": "q3", "question": "Dropout?", "answer": "About 3 V.", "chunks": CHUNK, "figures": []},
    ]))
    saved = QUESTIONS[0] | {"answer": "From 1.25 V up to 37 V [C1]."}
    (tmp_path / "grades.jsonl").write_text(lines([
        {"id": "q1", "model": {"judge": "old", "prompt_hash": prompt_hash(saved), "grade": "correct", "reason": "ok"}},
    ]))
    return results


def test_agreement_only_where_the_fact_check_is_decisive() -> None:
    assert agrees("correct", 1.0) is True
    assert agrees("partial", 1.0) is False
    assert agrees("incorrect", 0.0) is True
    assert agrees("correct", 0.5) is None
    assert agrees("correct", None) is None


def test_grade_keeps_code_and_model_apart_and_reuses_current_judgements(tmp_path: Path, monkeypatch) -> None:
    results = _results(tmp_path, monkeypatch)
    judge = FakeJudge()
    rows = {row["id"]: row for row in run_grade(results, QUESTIONS, judge)}

    assert set(rows) == {"q1", "q3"}, "the answer to an older wording is left out"
    assert judge.calls == ["q3"], "the saved grade of q1 is reused; only the new answer is judged"
    q1 = rows["q1"]
    assert q1["code"] == {
        "final_hit": False, "pool_hit": True, "rank": 2, "own_document": True,
        "answer_retrieval_hit": True, "key_facts_found": 1.0, "figure_sent": None,
    }
    assert q1["model"]["grade"] == "correct" and q1["judge_agrees_with_key_facts"] is True
    q3 = rows["q3"]
    assert q3["code"]["final_hit"] is None, "no retrieval record, so no retrieval score"
    assert q3["code"]["answer_retrieval_hit"] is False and q3["code"]["key_facts_found"] == 1.0
    assert q3["model"]["grade"] == "incorrect" and q3["judge_agrees_with_key_facts"] is False
    assert set(read_lines(results.path("grades.jsonl"))) == {"q1", "q3"}
    assert "grade" in json.loads(results.path("manifest.json").read_text())["stages"]
