"""Tests for the evaluation's MMR search (``evals/shared/mmr_search.py``); no database: rows are faked."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import numpy as np
import pytest

import evals.shared.mmr_search as mmr


def _row(n: int, embedding: list[float]):
    """A fake row of ``stored_chunks_query`` plus its embedding."""
    return SimpleNamespace(
        id=uuid.UUID(int=n), chunk_id=n, raw_text=f"text {n}", tables_html=[], summary=f"summary {n}",
        regions=None, source="lm317", image_paths=None, embedding=np.array(embedding, dtype=np.float32),
    )


@pytest.fixture
def nearest(monkeypatch):
    """Four chunks, nearest first: 1 and 2 are near-duplicates, 3 and 4 point elsewhere."""
    rows = [_row(1, [1.0, 0.0, 0.0]), _row(2, [0.99, 0.01, 0.0]), _row(3, [0.6, 0.8, 0.0]), _row(4, [0.5, 0.0, 0.86])]
    calls = []

    def fake_nearest(engine, vector, n):
        calls.append(n)
        return rows[:n]

    monkeypatch.setattr(mmr, "nearest_chunks", fake_nearest)
    return calls


def test_mmr_skips_the_near_duplicate_and_keeps_nearest_first_order(nearest, monkeypatch):
    monkeypatch.setattr(mmr, "POOL_K", 4)
    monkeypatch.setattr(mmr, "LAMBDA_MULT", 0.3)
    final, pool = mmr.mmr_search(None, [1.0, 0.0, 0.0], 2)
    assert nearest == [4]
    # MMR picks chunk 1, then a chunk unlike it; chunk 2 is nearly a copy of 1.
    ids = [chunk.chunk_id for chunk in final]
    assert 1 in ids and 2 not in ids
    assert ids == sorted(ids)
    assert [chunk.chunk_id for chunk in pool] == [1, 2, 3, 4]


def test_mmr_pool_is_never_smaller_than_k(nearest, monkeypatch):
    monkeypatch.setattr(mmr, "POOL_K", 1)
    mmr.mmr_search(None, [1.0, 0.0, 0.0], 3)
    assert nearest == [3]
