"""Exercise dataset selection and version 2 evidence scoring without external services."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import evals.pipeline as pipeline
import evals.stages.answers as answer_stage
import evals.stages.grade as grade_stage
import evals.stages.retrieval as retrieval_stage
from evals.dataset import GOLDEN_SET, golden_set_version, load_questions
from evals.graders.model.answer_judge import build_prompt, prompt_hash
from evals.stages.grade import code_scores
from evals.stages.results_folder import ROOT, open_results, read_lines
from src.chunk import Chunk

EXPANDED = GOLDEN_SET.with_name("golden_set_expanded.json")


def test_expanded_dataset_covers_agreed_cases_and_points_to_local_evidence() -> None:
    data = json.loads(EXPANDED.read_text(encoding="utf-8"))
    questions = data["questions"]
    assert data["version"] == 2
    assert Counter(q["case"] for q in questions) == {
        "direct": 45, "false_premise": 20, "missing_information": 20, "selection_or_design": 10, "off_topic": 5,
    }
    assert Counter(q["type"] for q in questions if q["case"] == "direct") == {"text": 15, "table": 15, "figure": 15}
    assert len({q["id"] for q in questions}) == len(questions)
    assert {q["question"] for q in questions}.isdisjoint(q["question"] for q in load_questions())
    for question in questions:
        assert bool(question["evidence"]) == (question["case"] != "off_topic")

    exports = {
        path.stem: {chunk["chunk_id"]: chunk for chunk in json.loads(path.read_text(encoding="utf-8"))["chunks"]}
        for path in (ROOT / "exports").glob("*.json")
    }
    for question in questions:
        for item in question["evidence"]:
            chunks = [exports[item["document"]][chunk_id] for chunk_id in item["chunk_ids"]]
            pages = {region["page"] for chunk in chunks for region in chunk["regions"]}
            assert pages >= set(item["pages"]), question["id"]
            images = {path for chunk in chunks for path in chunk["image_paths"]}
            for path in item.get("figure_paths", []):
                assert path in images and (ROOT / path).is_file(), question["id"]


def test_required_chunks_and_exact_figures_are_graded_independently() -> None:
    question = {
        "id": "q", "document": "lm317", "type": "figure", "key_facts": [],
        "evidence": [
            {"document": "lm317", "chunk_ids": [1, 2], "figure_paths": ["correct.jpg"]},
            {"document": "lm317", "chunk_ids": [3]},
        ],
    }
    answer = {
        "answer": "An answer.", "chunks": [{"source": "lm317", "chunk_id": 2, "record_id": "r2"}],
        "figures": [{"path": "wrong.jpg"}],
    }
    retrieval = {"final": [["r2", "lm317", 2]], "pool": [["r2", "lm317", 2], ["r3", "lm317", 3]]}
    code = code_scores(question, retrieval, answer)
    assert code["final_hit"] is False and code["pool_hit"] is True and code["rank"] == 2
    assert code["answer_retrieval_hit"] is False and code["figure_sent"] is False
    answer["chunks"].append({"source": "lm317", "chunk_id": 3, "record_id": "r3"})
    answer["figures"] = [{"path": "correct.jpg"}]
    code = code_scores(question, retrieval, answer)
    assert code["answer_retrieval_hit"] is True and code["figure_sent"] is True


def test_an_ingestion_gap_has_no_retrieval_denominator() -> None:
    question = next(q for q in load_questions(EXPANDED) if q["evidence"] and q["evidence"][0].get("ingestion_gap"))
    retrieval = {"final": [], "pool": []}
    answer = {"answer": "The provided documents do not state it.", "chunks": [], "figures": []}
    code = code_scores(question, retrieval, answer)
    assert code["final_hit"] is None and code["answer_retrieval_hit"] is None
    assert code["reported_missing_evidence"] is True and code["figure_sent"] is None


def test_dataset_path_drives_all_stages_and_resumes_limited_answers(tmp_path: Path, monkeypatch) -> None:
    questions = load_questions(EXPANDED)
    direct, off_topic = questions[0], questions[-1]
    dataset = tmp_path / "expanded.json"
    dataset.write_text(json.dumps({"questions": [direct, off_topic]}))
    baseline = open_results("live", results_dir=tmp_path)
    baseline.path("answers.jsonl").write_text("baseline")
    selected = open_results("live", results_dir=tmp_path, dataset=dataset)
    twin = open_results("live", results_dir=tmp_path, dataset=tmp_path / "other" / dataset.name)
    monkeypatch.setattr(
        pipeline, "open_results", lambda search, *, dataset: open_results(search, results_dir=tmp_path, dataset=dataset)
    )
    chunk = Chunk("uuid", "AN699", 3, "Design Parameters")
    search = SimpleNamespace(final_and_pool=lambda question: ([chunk], [chunk]))
    monkeypatch.setattr(retrieval_stage, "embed_all", lambda queries: None)
    monkeypatch.setattr(retrieval_stage, "open_search", lambda search_name: (search, "test"))
    monkeypatch.setattr(answer_stage, "open_search", lambda search_name: (search, "test"))
    monkeypatch.setattr(answer_stage, "default_llm", lambda: SimpleNamespace(model_id="test"))
    monkeypatch.setattr(answer_stage, "wait_for_next_call", lambda started: None)
    calls = []

    def answer(question: dict, retriever: object, model: object, corpus: str) -> dict:
        """Return the stored answer record and count new model attempts."""
        calls.append(question["id"])
        return {
            "id": question["id"], "question": question["question"], "corpus": corpus,
            "answer": question["expected_answer"], "chunks": [], "figures": [],
            "citations": {"chunks": [], "figures": []},
        }

    def judge(entry: dict) -> dict:
        """Accept the fixture's answer while checking the off-topic rule."""
        if entry["type"] == "off_topic":
            assert "does not answer from outside knowledge" in build_prompt(entry)
        return {"grade": "correct", "reason": "fixture", "prompt_hash": prompt_hash(entry)}

    monkeypatch.setattr(answer_stage, "record", answer)
    monkeypatch.setattr(grade_stage, "AnswerJudge", lambda: SimpleNamespace(grade=judge))
    monkeypatch.setattr(sys, "argv", ["pipeline", "--dataset", str(dataset), "--limit", "1"])

    pipeline.main()
    assert calls == [direct["id"]]
    pipeline.main()
    assert calls == [direct["id"], off_topic["id"]]
    assert baseline.path("answers.jsonl").read_text() == "baseline"
    assert twin.folder != selected.folder
    manifest = json.loads(selected.path("manifest.json").read_text())
    for stage in manifest["stages"].values():
        assert stage["golden_set"]["version"] == golden_set_version(dataset)
        assert stage["golden_set"]["questions"] == 2
    grades = read_lines(selected.path("grades.jsonl"))
    assert grades[direct["id"]]["code"]["final_hit"] is True
    assert grades[off_topic["id"]]["code"]["final_hit"] is None
    assert "| off topic | 1 | - | - | 100%" in selected.path("report.md").read_text()
