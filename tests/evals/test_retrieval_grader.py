"""Tests for the retrieval code grader in ``evals/graders/code/retrieval.py`` (no database, no network)."""

from __future__ import annotations

from evals.graders.code.retrieval import QuestionScore, figure_sent, grouped, score_question, summarise

QUESTION = {"id": "lm317-01", "document": "lm317", "type": "text", "relevant_record_ids": ["b", "x"]}
SELECTION = {
    "id": "selection-01",
    "document": "several",
    "type": "selection",
    "sources": [{"document": "lm317"}, {"document": "lm2596"}],
    "relevant_record_ids": ["b", "s"],
}


def _found(*record_ids: str, source: str = "lm317") -> list[tuple[str, str]]:
    return [(record_id, source) for record_id in record_ids]


def test_hit_in_final_and_pool_with_rank_of_first_relevant() -> None:
    score = score_question(QUESTION, _found("a", "b"), _found("a", "c", "b", "x"))
    assert score.final_hit and score.pool_hit
    assert score.rank == 3
    assert score.own_document


def test_pool_hit_that_mmr_dropped_is_a_final_miss() -> None:
    score = score_question(QUESTION, _found("a"), _found("a", "x"))
    assert not score.final_hit
    assert score.pool_hit and score.rank == 2


def test_miss_everywhere_and_a_chunk_from_another_document() -> None:
    score = score_question(QUESTION, [("a", "lm317"), ("c", "tlv1117")], _found("a", "c"))
    assert not score.final_hit and not score.pool_hit
    assert score.rank is None
    assert not score.own_document


def test_selection_needs_a_relevant_chunk_from_every_document() -> None:
    one_side = score_question(SELECTION, _found("b"), _found("b"))
    assert not one_side.final_hit and not one_side.pool_hit

    pool = [("b", "lm317"), ("a", "lm317"), ("s", "lm2596")]
    both = score_question(SELECTION, [("b", "lm317"), ("s", "lm2596")], pool)
    assert both.final_hit and both.own_document
    assert both.rank == 3


def _score(type_: str, final_hit: bool, rank: int | None) -> QuestionScore:
    return QuestionScore("q", "lm317", type_, final_hit, rank is not None, rank, True)


def test_summarise_averages_hits_and_reciprocal_rank() -> None:
    summary = summarise([_score("text", True, 1), _score("text", False, 2), _score("table", False, None)])
    assert summary["questions"] == 3
    assert summary["final_hit"] == 1 / 3
    assert summary["pool_hit"] == 2 / 3
    assert summary["mrr"] == (1 + 0.5 + 0) / 3


def test_summarise_of_nothing_is_zero() -> None:
    assert summarise([])["final_hit"] == 0.0


def test_grouped_splits_by_type_in_sorted_order() -> None:
    groups = grouped([_score("text", True, 1), _score("figure", False, None)], "type")
    assert list(groups) == ["figure", "text"]
    assert groups["text"]["final_hit"] == 1.0


def test_needs_all_requires_every_relevant_chunk() -> None:
    question = QUESTION | {"needs_all": True}
    assert not score_question(question, _found("b"), _found("b")).final_hit
    both = score_question(question, _found("b", "x"), _found("a", "b", "x"))
    assert both.final_hit and both.rank == 3


def test_figure_sent_checks_the_relevant_chunks_figures() -> None:
    chunks = [{"label": "C1", "record_id": "a", "image_paths": ["x.jpg"]},
              {"label": "C4", "record_id": "b", "image_paths": ["y.jpg"]}]
    figures = [{"label": "IMG1", "chunk": "C1"}]
    assert figure_sent("figure", chunks, figures, {"a"}) is True
    assert figure_sent("figure", chunks, figures, {"b"}) is False
    assert figure_sent("figure", chunks, figures, {"z"}) is None
    assert figure_sent("text", chunks, figures, {"a"}) is None
