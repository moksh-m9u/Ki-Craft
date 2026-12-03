"""Tests for the strategy comparison in ``evals/experiments/compare_retrieval.py`` (no database, no network)."""

from __future__ import annotations

from collections import Counter

import numpy as np

from evals.experiments.compare_retrieval import _per_document
from evals.experiments.corpus_search import Corpus, Search, mentioned_documents, rrf, tokens

SOURCES = {"lm317", "tlv1117", "lm555", "ne555", "AN699"}


def test_rrf_rewards_items_high_in_both_rankings() -> None:
    assert rrf([7, 8], [8, 9]) == [8, 7, 9]


def test_mentioned_documents_match_part_numbers_with_any_prefix_or_suffix() -> None:
    assert mentioned_documents("Is the LM317T good for 1.5 A?", SOURCES) == {"lm317"}
    assert mentioned_documents("Can an SE555 run from 18 V?", SOURCES) == {"lm555", "ne555"}
    assert mentioned_documents("What does AN699 say about poles?", SOURCES) == {"AN699"}
    assert mentioned_documents("Which regulator gives 3.3 V?", SOURCES) == set()


def test_tokens_keep_decimals_whole() -> None:
    assert tokens("Vref = 1.25 V, LM317") == ["vref", "1.25", "v", "lm317"]


def test_per_document_takes_turns_across_named_documents() -> None:
    corpus = Corpus(
        ids=["a1", "a2", "b1", "b2"],
        sources=["lm317", "lm317", "tlv1117", "tlv1117"],
        vectors=np.eye(4, dtype=np.float32),
        unit=np.eye(4, dtype=np.float32),
        terms=[Counter() for _ in range(4)],
    )
    # The embedding ranking prefers both lm317 chunks; taking turns still puts a tlv1117 chunk second.
    search = Search(dense=[0, 1, 2, 3], words=[], vector=np.ones(4), named={"lm317", "tlv1117"}, own=set())
    picks = _per_document(search, corpus)
    assert [corpus.sources[i] for i in picks[:2]] == ["lm317", "tlv1117"]
