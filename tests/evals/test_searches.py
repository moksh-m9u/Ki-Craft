"""Tests for the evaluation's searches (``evals/shared/searches.py``); no database, no network."""

from __future__ import annotations

import numpy as np
import pytest

import evals.shared.searches as searches
from src.chunk import Chunk


def test_live_search_gives_the_pools_first_chunks_to_the_model(monkeypatch):
    pool = [Chunk(record_id=f"r{n}", source="lm317", chunk_id=n, summary="s") for n in range(1, 21)]
    asked = {}

    def fake_search(engine, question, vector, k):
        asked.update(question=question, vector=vector, k=k)
        return pool[:k]

    monkeypatch.setattr(searches, "create_db_engine", lambda url: "engine")
    monkeypatch.setattr(searches, "embed_all", lambda texts: {text: np.array([1.0, 0.0]) for text in texts})
    monkeypatch.setattr(searches, "search_postgres", fake_search)
    monkeypatch.setattr(searches, "RETRIEVAL_K", 5)

    search = searches._LiveSearch()
    final, found = search.final_and_pool("dropout?")
    assert found == pool and final == pool[:5]
    assert search.invoke("dropout?") == pool[:5]
    assert asked == {"question": "dropout?", "vector": [1.0, 0.0], "k": searches.POOL_K}


def test_an_unknown_search_is_refused():
    with pytest.raises(ValueError, match="Unknown search 'bm25'"):
        searches.open_search("bm25")
