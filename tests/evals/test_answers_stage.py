"""Tests for which saved answers the answers stage (``evals/stages/answers.py``) keeps when it resumes (no database, no network)."""

from __future__ import annotations

import json
from pathlib import Path

from evals.stages.answers import keep_current

QUESTIONS = [{"id": f"q{n}", "question": f"Question {n}?"} for n in range(1, 6)]


def test_resume_keeps_only_answers_to_the_current_wording_and_corpus(tmp_path: Path) -> None:
    lines = [
        {"id": "q1", "question": "Question 1?", "corpus": "new", "error": None},
        {"id": "q2", "question": "Question 2?", "corpus": "new", "error": "429 RESOURCE_EXHAUSTED"},
        {"id": "q3", "question": "Old wording of 3?", "corpus": "new", "error": None},
        {"id": "q4", "question": "Question 4?", "corpus": "old", "error": None},
        {"id": "gone", "question": "Removed?", "corpus": "new", "error": None},
        {"id": "q5", "question": "Question 5?", "corpus": "new", "error": "timeout"},
        {"id": "q5", "question": "Question 5?", "corpus": "new", "error": None},
    ]
    out = tmp_path / "answers-run.jsonl"
    out.write_text("".join(json.dumps(line) + "\n" for line in lines) + "\n")

    assert keep_current(out, QUESTIONS, "new") == {"q1", "q5"}
    assert [json.loads(line)["id"] for line in out.read_text().splitlines()] == ["q1", "q5"]


def test_resume_without_a_file_keeps_nothing(tmp_path: Path) -> None:
    assert keep_current(tmp_path / "answers-run.jsonl", QUESTIONS, "new") == set()
