"""Tests for the answers stage (``evals/stages/answers.py``): one recorded line, and which saved lines a resumed run keeps (no database, no network)."""

from __future__ import annotations

import json
from pathlib import Path

from langchain_core.messages import AIMessageChunk

from evals.stages.answers import keep_current, record
from src.chunk import Chunk
from src.models.llm import ChosenModel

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


class _Retriever:
    """Returns two fixed chunks; the second is the question's relevant one."""

    def invoke(self, query: str) -> list[Chunk]:
        return [
            Chunk(record_id="r1", source="lm317", chunk_id=1, summary="Pins.", raw_text="ADJ, VOUT, VIN"),
            Chunk(record_id="r2", source="lm317", chunk_id=2, summary="Reference.", raw_text="VREF is 1.25 V"),
        ]


class _Client:
    """Streams an answer in two pieces, then reports its tokens on the last one."""

    def stream(self, messages):
        yield AIMessageChunk(content="The reference is 1.25 V ")
        yield AIMessageChunk(content="[C2] [IMG9].", usage_metadata={"input_tokens": 40, "output_tokens": 8, "total_tokens": 48})


def test_record_reads_the_answer_stream_into_one_line() -> None:
    question = {
        "id": "lm317-01", "type": "text", "document": "lm317", "question": "What is the reference voltage?",
        "expected_answer": "1.25 V", "key_facts": ["1.25 V"], "relevant_record_ids": ["r2"],
    }
    model = ChosenModel(_Client(), "gemini", "gemini-3.5-flash-lite", reads_images=False)

    entry = record(question, _Retriever(), model, corpus="abc")

    assert entry["answer"] == "The reference is 1.25 V [C2] [IMG9]."
    assert [(c["label"], c["relevant"]) for c in entry["chunks"]] == [("C1", False), ("C2", True)]
    assert entry["figures"] == []
    assert entry["citations"] == {"chunks": ["C2"], "figures": [], "unknown": ["IMG9"]}
    assert entry["usage"]["total_tokens"] == 48
    assert entry["corpus"] == "abc" and entry["error"] is None
