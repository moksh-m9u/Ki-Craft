"""The evaluation's searches, opened in one place: what a results folder's search runs, and on which corpus.

A results folder's search (``evals/stages/results_folder.py:SEARCHES``) is one
of four:

* ``live``: the API's hybrid search in Postgres (``src/retrieval/search.py``);
* ``mmr``: the live search before it (``evals/shared/mmr_search.py``);
* ``hybrid`` and ``hybrid-named``: hybrid search in memory
  (``evals/shared/corpus_search.py``), over every datasheet or only those the
  question names.

``open_search`` builds the one a folder asks for, together with the
fingerprint of the corpus it reads. Every search answers ``final_and_pool``:
the ``RETRIEVAL_K`` chunks the model is given and the ``POOL_K`` the retrieval
stage scores the rank in, best first; ``invoke`` returns the final chunks
alone, so ``src/retrieval/generate.py:answer_query_stream`` can answer with any
of them. Question embeddings come from the cache (``embed_all``), so a
question is embedded once, whichever stage or search asks.
"""

from __future__ import annotations

from config.settings import DATABASE_URL, RETRIEVAL_K
from evals.shared.corpus_search import POOL_K, Search, embed_all, hybrid_ranking, load_corpus, mentioned_documents
from evals.shared.mmr_search import mmr_search
from src.chunk import Chunk
from src.db.connection import create_db_engine
from src.retrieval.search import search_postgres


class _EvalSearch:
    """What every search shares: ``invoke`` is the final half of ``final_and_pool``."""

    def final_and_pool(self, query: str) -> tuple[list[Chunk], list[Chunk]]:
        """The final chunks and the pool for ``query``, best first."""
        raise NotImplementedError

    def invoke(self, query: str) -> list[Chunk]:
        """The chunks the model is given for ``query``."""
        return self.final_and_pool(query)[0]


class _LiveSearch(_EvalSearch):
    """The API's hybrid search on the ``dev`` database."""

    def __init__(self) -> None:
        """Connect to the database; nothing is read until the first question."""
        self.engine = create_db_engine(DATABASE_URL)

    def final_and_pool(self, query: str) -> tuple[list[Chunk], list[Chunk]]:
        """Hybrid ranks once and cuts, so the final chunks are the pool's first ones."""
        pool = search_postgres(self.engine, query, embed_all({query})[query].tolist(), POOL_K)
        return pool[:RETRIEVAL_K], pool


class _MMRSearch(_EvalSearch):
    """The old MMR search on the ``dev`` database."""

    def __init__(self) -> None:
        """Connect to the database; nothing is read until the first question."""
        self.engine = create_db_engine(DATABASE_URL)

    def final_and_pool(self, query: str) -> tuple[list[Chunk], list[Chunk]]:
        """MMR picks its final chunks from the nearest ones, so those are its pool."""
        return mmr_search(self.engine, embed_all({query})[query].tolist(), RETRIEVAL_K)


class _InMemoryHybridSearch(_EvalSearch):
    """Hybrid search over an in-memory copy of every stored chunk, optionally kept to the datasheets a question names."""

    def __init__(self, named_only: bool) -> None:
        """Read every stored chunk from the ``dev`` database once."""
        self.corpus = load_corpus()
        self.named_only = named_only

    def final_and_pool(self, query: str) -> tuple[list[Chunk], list[Chunk]]:
        """Rank every chunk once; the final chunks are the pool's first ones."""
        vector = embed_all({query})[query]
        named = mentioned_documents(query, set(self.corpus.sources)) if self.named_only else set()
        search = Search(self.corpus.dense(vector), self.corpus.keyword(query), vector, named, set())
        pool = [self.corpus.chunks[i] for i in hybrid_ranking(search, self.corpus, named)[:POOL_K]]
        return pool[:RETRIEVAL_K], pool


def open_search(search: str) -> tuple[_EvalSearch, str]:
    """Build the search a results folder asks for, and fingerprint the corpus it reads.

    Args:
        search: One of ``evals/stages/results_folder.py:SEARCHES``.

    Returns:
        ``(search, corpus)``: the search, and ``Corpus.fingerprint`` of the
        stored chunks it reads, which every saved record names.

    Raises:
        ValueError: If ``search`` is not one of the searches.
    """
    if search in ("hybrid", "hybrid-named"):
        in_memory = _InMemoryHybridSearch(named_only=search == "hybrid-named")
        return in_memory, in_memory.corpus.fingerprint()
    if search == "live":
        return _LiveSearch(), load_corpus().fingerprint()
    if search == "mmr":
        return _MMRSearch(), load_corpus().fingerprint()
    raise ValueError(f"Unknown search {search!r}")
