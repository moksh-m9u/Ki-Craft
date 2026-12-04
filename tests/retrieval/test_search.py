"""Tests for the Postgres search in ``src/retrieval/search.py`` (no database: rows are faked)."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import numpy as np
import pytest

import src.retrieval.search as search
from src.chunk import Chunk, Region
from src.db.chunks import chunk_from_row


def _row(n: int, embedding: list[float], distance: float, images: list[str] | None = None, tables=None, regions=None):
    """A fake row of ``stored_chunks_query`` plus embedding and distance."""
    return SimpleNamespace(
        id=uuid.UUID(int=n),
        chunk_id=n,
        raw_text=f"text {n}",
        tables_html=tables or [],
        summary=f"summary {n}",
        regions=regions,
        source="lm317",
        image_paths=images,
        embedding=np.array(embedding, dtype=np.float32),
        distance=distance,
    )


@pytest.fixture
def pool(monkeypatch):
    """Four chunks, nearest first: 1 and 2 are near-duplicates, 3 and 4 point elsewhere."""
    rows = [
        _row(1, [1.0, 0.0, 0.0], 0.00),
        _row(2, [0.99, 0.01, 0.0], 0.01),
        _row(3, [0.6, 0.8, 0.0], 0.40),
        _row(4, [0.5, 0.0, 0.86], 0.50),
    ]
    calls = []

    def fake_nearest(engine, vector, n):
        calls.append(n)
        return rows[:n]

    monkeypatch.setattr(search, "nearest_chunks", fake_nearest)
    return SimpleNamespace(rows=rows, calls=calls)


def test_similarity_returns_the_k_nearest(pool):
    found = search.search_postgres(None, "question", [1.0, 0.0, 0.0], "similarity", 2)
    assert [d.chunk_id for d in found] == [1, 2]
    assert pool.calls == [2]


def test_mmr_skips_the_near_duplicate_and_keeps_nearest_first_order(pool, monkeypatch):
    monkeypatch.setattr(search, "RETRIEVAL_FETCH_K", 4)
    monkeypatch.setattr(search, "RETRIEVAL_LAMBDA_MULT", 0.3)
    found = search.search_postgres(None, "question", [1.0, 0.0, 0.0], "mmr", 2)
    assert pool.calls == [4]
    # MMR picks chunk 1, then a chunk unlike it; chunk 2 is nearly a copy of 1.
    ids = [d.chunk_id for d in found]
    assert 1 in ids and 2 not in ids
    assert ids == sorted(ids)


def test_mmr_pool_is_never_smaller_than_k(pool, monkeypatch):
    monkeypatch.setattr(search, "RETRIEVAL_FETCH_K", 1)
    search.search_postgres(None, "question", [1.0, 0.0, 0.0], "mmr", 3)
    assert pool.calls == [3]


def test_score_threshold_drops_chunks_below_it(pool, monkeypatch):
    monkeypatch.setattr(search, "RETRIEVAL_SCORE_THRESHOLD", 0.55)
    found = search.search_postgres(None, "question", [1.0, 0.0, 0.0], "similarity_score_threshold", 4)
    assert [d.chunk_id for d in found] == [1, 2, 3]


def test_unknown_search_type_is_rejected(pool):
    with pytest.raises(ValueError, match="Unknown search type 'bm25'"):
        search.search_postgres(None, "question", [1.0], "bm25", 2)


def test_rrf_puts_a_chunk_good_in_both_rankings_first():
    # "c" is only 3rd and 2nd, yet beats "a" and "x", which top one ranking each.
    merged = search.reciprocal_rank_fusion([["a", "b", "c"], ["x", "c", "y"]], k=60)
    assert merged[0] == "c"
    assert set(merged) == {"a", "b", "c", "x", "y"}


def test_rrf_scores_only_the_first_depth_places():
    # With depth 1, "b" is ignored in the first ranking and comes in only through the second.
    merged = search.reciprocal_rank_fusion([["a", "b"], ["c", "b"]], k=60, depth=1)
    assert merged == ["a", "c"]


def test_rrf_breaks_ties_by_first_appearance():
    assert search.reciprocal_rank_fusion([["a"], ["b"]], k=60) == ["a", "b"]


def test_hybrid_merges_both_searches_and_returns_k(monkeypatch):
    rows = {n: _row(n, [1.0, 0.0, 0.0], 0.1) for n in range(1, 6)}
    calls = {}

    def fake_nearest(engine, vector, n):
        calls["nearest"] = n
        return [rows[1], rows[2], rows[3]]

    def fake_keyword(engine, question, n):
        calls["keyword"] = (question, n)
        return [rows[4], rows[3], rows[5]]

    monkeypatch.setattr(search, "nearest_chunks", fake_nearest)
    monkeypatch.setattr(search, "keyword_chunks", fake_keyword)
    monkeypatch.setattr(search, "RETRIEVAL_MERGE_DEPTH", 50)
    found = search.search_postgres(None, "max RB?", [1.0, 0.0, 0.0], "hybrid", 3)
    # Chunk 3 is in both lists, so it leads; then the two first places (1 before 4, seen first).
    assert [chunk.chunk_id for chunk in found] == [3, 1, 4]
    assert calls == {"nearest": 50, "keyword": ("max RB?", 50)}


def test_retriever_embeds_the_question_once(pool):
    class FakeEmbeddings:
        """Records the questions it embeds."""

        def __init__(self):
            self.queries = []

        def embed_query(self, text):
            self.queries.append(text)
            return [1.0, 0.0, 0.0]

    embeddings = FakeEmbeddings()
    retriever = search.PostgresRetriever(engine=None, embedding_model=embeddings, k=1, search_type="similarity")
    assert [d.chunk_id for d in retriever.invoke("dropout?")] == [1]
    assert embeddings.queries == ["dropout?"]


def test_row_becomes_a_chunk():
    region = {"page": 4, "x0": 0.1, "y0": 0.2, "x1": 0.9, "y1": 0.3, "kind": "Table", "text": "PARAMETER"}
    row = _row(7, [0.0], 0.1, images=["dbv2/images/lm317_c7_img0.jpg"], tables=["<table></table>"], regions=[region])
    chunk = chunk_from_row(row)
    assert chunk == Chunk(
        record_id=str(uuid.UUID(int=7)),
        source="lm317",
        chunk_id=7,
        summary="summary 7",
        raw_text="text 7",
        tables_html=["<table></table>"],
        image_paths=["dbv2/images/lm317_c7_img0.jpg"],
        regions=[Region(**region)],
    )


def test_chunk_without_figures_has_empty_lists():
    chunk = chunk_from_row(_row(8, [0.0], 0.1))
    assert chunk.image_paths == []
    assert chunk.regions == []
