"""Tests for the pipeline's command line and results folders (``evals/pipeline.py``, ``evals/stages/results_folder.py``), offline."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pytest

import evals.stages.results_folder as results_folder
from evals.pipeline import _stages
from evals.stages.results_folder import open_results, record_stage


def test_stages_run_in_pipeline_order_whatever_order_they_are_given() -> None:
    assert _stages("report,grade") == ["grade", "report"]
    with pytest.raises(argparse.ArgumentTypeError):
        _stages("grade,judge")


def test_a_live_run_is_named_after_the_live_search_so_searches_never_share_a_folder(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(results_folder, "RETRIEVAL_SEARCH_TYPE", "hybrid")
    assert open_results("live", "gemini", tmp_path).name == "gemini-live-hybrid"
    assert open_results("hybrid", "gemini", tmp_path).name == "gemini-hybrid"
    with pytest.raises(ValueError):
        open_results("bm25", "gemini", tmp_path)


def test_manifest_keeps_one_entry_per_stage(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(results_folder, "load_questions", lambda: [{"id": "q1", "reviewed": True}, {"id": "q2", "reviewed": False}])
    results = open_results("hybrid", "gemini", tmp_path)
    record_stage(results, "retrieval", corpus="abc")
    manifest = record_stage(results, "grade", graded=2)
    assert list(manifest["stages"]) == ["retrieval", "grade"]
    assert manifest["stages"]["retrieval"]["corpus"] == "abc"
    assert manifest["stages"]["grade"]["golden_set"]["reviewed"] == 1
    assert json.loads(results.path("manifest.json").read_text()) == manifest
