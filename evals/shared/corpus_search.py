"""Search every stored chunk in memory: embedding, keyword (BM25) and hybrid rankings.

The strategy comparison needs search methods it can change freely, so this
module holds them over an in-memory copy of the corpus: every chunk
read once from the ``dev`` database with its embedding (``load_corpus``),
an embedding ranking (``Corpus.dense``), a BM25 keyword ranking
(``Corpus.keyword``), Reciprocal Rank Fusion to merge rankings (``rrf``),
and part-number detection (``mentioned_documents``) to keep to the
datasheets a question names. ``Corpus.fingerprint`` names the corpus a
result was made on. ``hybrid_ranking`` combines them, and
``HybridRetriever`` offers that as a retriever the real answer path can use.

``compare_retrieval.py`` measures these methods, and the pipeline's
``hybrid`` and ``hybrid-named`` searches answer with ``HybridRetriever``. Live
hybrid search in Postgres (``src/retrieval/search.py``) was built to rank
exactly as this one does. Question embeddings are cached in
``evals/cache/`` (not committed), so repeated runs make no watsonx calls.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from config.settings import DATABASE_URL
from src.chunk import Chunk
from src.db.chunks import chunk_from_row, stored_chunks_query
from src.db.connection import create_db_engine
from src.db.schema import chunks
from src.models.embed import load_embedding_model
from src.retrieval.search import BM25_B, BM25_K1, reciprocal_rank_fusion

VECTOR_CACHE = Path(__file__).resolve().parents[1] / "cache" / "vectors.json"
# How many chunks the model is given, as in the live search.
FINAL_K = 5
# How many chunks a question's pool holds: the wider list a "pool hit" and the
# rank (MRR) are measured in, and the nearest chunks MMR picks from.
POOL_K = 20
# How many results of each ranking a merge (RRF) looks at.
MERGE_DEPTH = 50


def embed_all(texts: set[str]) -> dict[str, np.ndarray]:
    """Embed each text with the model the chunks were embedded with, reusing cached vectors."""
    cache: dict[str, list[float]] = json.loads(VECTOR_CACHE.read_text()) if VECTOR_CACHE.exists() else {}
    missing = sorted(texts - cache.keys())
    if missing:
        model = load_embedding_model()
        for text in missing:
            cache[text] = model.embed_query(text)
        VECTOR_CACHE.parent.mkdir(exist_ok=True)
        VECTOR_CACHE.write_text(json.dumps(cache))
    return {text: np.array(cache[text], dtype=np.float32) for text in texts}


TOKEN = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")


def tokens(text: str) -> list[str]:
    """Lower-case words and numbers, keeping decimals such as ``1.25`` whole."""
    return TOKEN.findall(text.lower())


@dataclass
class Corpus:
    """Every stored chunk, held in memory for the comparison.

    Attributes:
        ids: Record ids, in one fixed order that every array below follows.
        sources: Each chunk's document.
        vectors: The embeddings, as stored.
        unit: The embeddings scaled to length 1, so a dot product is cosine similarity.
        terms: Each chunk's word counts for keyword search, over its summary, text and tables.
        chunks: The chunks themselves, for a retriever that returns them (``HybridRetriever``).
    """

    ids: list[str]
    sources: list[str]
    vectors: np.ndarray
    unit: np.ndarray
    terms: list[Counter]
    chunks: list[Chunk] = field(default_factory=list)

    def dense(self, vector: np.ndarray) -> list[int]:
        """Chunk positions by cosine similarity to ``vector``, best first; ties keep record-id order."""
        scores = self.unit @ (vector / np.linalg.norm(vector))
        return [int(i) for i in np.lexsort((self.ids, -scores))]

    def keyword(self, text: str, k1: float = BM25_K1, b: float = BM25_B) -> list[int]:
        """Chunk positions by BM25 score for the words of ``text``, best first; chunks sharing no word are left out.

        BM25 adds, for each query word a chunk contains, how rare the word is
        across chunks (idf) times how often the chunk uses it, damped so that
        repeats and long chunks do not dominate (``k1`` and ``b``, the live
        search's ``BM25_K1`` and ``BM25_B``, so both rank alike).
        """
        lengths = [sum(counts.values()) for counts in self.terms]
        average = sum(lengths) / len(lengths)
        scores = np.zeros(len(self.ids))
        for word in set(tokens(text)):
            holders = [i for i, counts in enumerate(self.terms) if word in counts]
            if not holders:
                continue
            idf = self.idf(word)
            for i in holders:
                count = self.terms[i][word]
                scores[i] += idf * count * (k1 + 1) / (count + k1 * (1 - b + b * lengths[i] / average))
        return [int(i) for i in np.argsort(-scores, kind="stable") if scores[i] > 0]

    def idf(self, word: str) -> float:
        """How rare ``word`` is across the chunks (BM25's inverse document frequency); 0 for a word no chunk has."""
        holders = sum(1 for counts in self.terms if word in counts)
        if not holders:
            return 0.0
        return math.log(1 + (len(self.ids) - holders + .5) / (holders + .5))

    def fingerprint(self) -> str:
        """A short hash of every stored chunk (text, tables, summary, figure paths and embedding).

        It changes whenever any chunk is corrected, re-embedded, added or
        removed, so a saved result can say which corpus it was made on.
        """
        digest = hashlib.sha256()
        for i in sorted(range(len(self.ids)), key=self.ids.__getitem__):
            chunk = self.chunks[i]
            fields = [self.ids[i], chunk.source, chunk.chunk_id, chunk.summary, chunk.raw_text, chunk.tables_html, chunk.image_paths]
            digest.update(json.dumps(fields, ensure_ascii=False).encode())
            digest.update(self.vectors[i].tobytes())
        return digest.hexdigest()[:16]


def load_corpus() -> Corpus:
    """Read every stored chunk with its embedding from the ``dev`` database."""
    with create_db_engine(DATABASE_URL).connect() as connection:
        rows = list(connection.execute(stored_chunks_query(chunks.c.embedding)))
    vectors = np.array([np.array(row.embedding, dtype=np.float32) for row in rows])
    tables = [" ".join(re.sub(r"<[^>]+>", " ", table) for table in row.tables_html or []) for row in rows]
    return Corpus(
        ids=[str(row.id) for row in rows],
        sources=[row.source for row in rows],
        vectors=vectors,
        unit=vectors / np.linalg.norm(vectors, axis=1, keepdims=True),
        terms=[Counter(tokens(f"{row.summary} {row.raw_text or ''} {table}")) for row, table in zip(rows, tables)],
        chunks=[chunk_from_row(row) for row in rows],
    )


def rrf(*rankings: list[int]) -> list[int]:
    """Merge rankings of row numbers with the live search's RRF, at the measured k=60 and depth.

    The constants are fixed here rather than read from the environment, so a
    rerun of the evaluation measures the same merge.
    """
    return reciprocal_rank_fusion(list(rankings), k=60, depth=MERGE_DEPTH)


def mentioned_documents(question: str, sources: set[str]) -> set[str]:
    """The documents whose part number the question names.

    A document matches on its name's number (``317`` for ``lm317``, ``555``
    for both ``lm555`` and ``ne555``), so ``SE555`` or ``LM317T`` still match.
    """
    text = question.lower()
    found = set()
    for source in sources:
        number = re.sub(r"^[a-z]+", "", source.lower())
        if number and re.search(rf"(?<!\d){number}(?!\d)", text):
            found.add(source)
    return found


@dataclass(frozen=True)
class Search:
    """One question's rankings for one query variant, which every method picks from.

    Attributes:
        dense: Chunk positions by embedding similarity.
        words: Chunk positions by keyword score.
        vector: The vector MMR measures relevance against.
        named: Documents the question names (``mentioned_documents``).
        own: The question's own documents, as a user who chose them would.
    """

    dense: list[int]
    words: list[int]
    vector: np.ndarray
    named: set[str]
    own: set[str]


def within(ranking: list[int], corpus: Corpus, documents: set[str]) -> list[int]:
    """Keep only chunks of ``documents``; all of ``ranking`` when the set is empty."""
    return [i for i in ranking if corpus.sources[i] in documents] if documents else ranking


def hybrid_ranking(search: Search, corpus: Corpus, documents: set[str]) -> list[int]:
    """Hybrid search: the embedding and keyword rankings within ``documents``, merged with RRF."""
    return rrf(within(search.dense, corpus, documents), within(search.words, corpus, documents))


class HybridRetriever:
    """Hybrid search (embedding and keyword rankings merged with RRF) as a retriever, for evaluation only.

    It has the ``invoke(query) -> list[Chunk]`` of ``src/retrieval/search.py:
    Retriever``, so ``answer_query_stream`` can answer with it in place of the
    live search, while the live API is untouched. With ``named_only`` it keeps
    to the datasheets whose part number the question names, or all of them
    when it names none.
    """

    def __init__(self, named_only: bool = False, k: int = FINAL_K) -> None:
        """Read every stored chunk from the ``dev`` database once."""
        self.corpus = load_corpus()
        self.named_only = named_only
        self.k = k

    def invoke(self, query: str) -> list[Chunk]:
        """The ``k`` chunks hybrid search ranks highest for ``query`` (one cached watsonx embedding)."""
        vector = embed_all({query})[query]
        named = mentioned_documents(query, set(self.corpus.sources)) if self.named_only else set()
        search = Search(self.corpus.dense(vector), self.corpus.keyword(query), vector, named, set())
        return [self.corpus.chunks[i] for i in hybrid_ranking(search, self.corpus, named)[: self.k]]
