"""Score retrieval against the golden set: does search find the chunk that holds the answer?

Each golden-set question lists the record ids of the chunks that hold its
answer (``relevant_record_ids``). This script embeds every question once, runs
the same search the API runs (``src/retrieval/search.py``), and checks two
lists of record ids:

* the final chunks the model would see (``RETRIEVAL_K`` after MMR, normally 5);
* the pool MMR picks them from (the ``RETRIEVAL_FETCH_K`` nearest, normally 20).

A question is a hit when any of its relevant chunks is in the list. A
selection question compares parts across several documents, so it is a hit
only when every one of its documents has a relevant chunk in the list. A miss
in the pool means the embedding search never found the chunk; a hit in the
pool but a miss in the final list means MMR dropped it. The script also reports
the rank in the pool at which the question is first a hit (reciprocal rank: 1
for first place, 0.5 for second, 0 when absent) and whether every final chunk
came from the question's own documents.

It reads the ``dev`` database (``DATABASE_URL``) and calls watsonx once per
question; no chat model is called and nothing is written.

Usage:
    python -m evals.score_retrieval
    python -m evals.score_retrieval --reviewed-only
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from config.settings import DATABASE_URL, RETRIEVAL_FETCH_K, RETRIEVAL_K, RETRIEVAL_SEARCH_TYPE
from src.db.connection import create_db_engine
from src.embed import load_embedding_model
from src.retrieval.search import nearest_chunks, search_postgres

GOLDEN_SET = Path(__file__).with_name("golden_set.json")


@dataclass(frozen=True)
class QuestionScore:
    """How retrieval did on one question.

    Attributes:
        id: The question's id in the golden set (``lm317-01``).
        document: The document the question is about.
        type: Where the answer lives: text, table, figure or not_stated.
        final_hit: The final chunks hold a relevant chunk (from every
            document, for a selection question).
        pool_hit: The nearest ``RETRIEVAL_FETCH_K`` do.
        rank: The 1-based rank in the pool at which the question is first a
            hit, or None.
        own_document: Every final chunk comes from the question's documents.
    """

    id: str
    document: str
    type: str
    final_hit: bool
    pool_hit: bool
    rank: int | None
    own_document: bool


def question_documents(question: dict) -> set[str]:
    """The documents a question is about: its one document, or a selection question's candidates."""
    if "sources" in question:
        return {source["document"] for source in question["sources"]}
    return {question["document"]}


def _is_hit(question: dict, found: list[tuple[str, str]]) -> bool:
    """Whether ``found`` holds a relevant chunk from every document the question needs."""
    relevant = set(question["relevant_record_ids"])
    covered = {source for record_id, source in found if record_id in relevant}
    return bool(covered) and covered >= question_documents(question)


def score_question(question: dict, final: list[tuple[str, str]], pool: list[tuple[str, str]]) -> QuestionScore:
    """Score one question from the chunks search returned.

    Args:
        question: One entry of the golden set's ``questions``.
        final: ``(record_id, source)`` of each final chunk, best first.
        pool: ``(record_id, source)`` of the nearest chunks, nearest first.

    Returns:
        The question's score.
    """
    rank = next((size for size in range(1, len(pool) + 1) if _is_hit(question, pool[:size])), None)
    documents = question_documents(question)
    return QuestionScore(
        id=question["id"],
        document=question["document"],
        type=question["type"],
        final_hit=_is_hit(question, final),
        pool_hit=rank is not None,
        rank=rank,
        own_document=all(source in documents for _, source in final),
    )


def summarise(scores: list[QuestionScore]) -> dict[str, float]:
    """Average the scores of a group of questions.

    Returns:
        ``questions`` (the count), then ``final_hit``, ``pool_hit``, ``mrr``
        (mean reciprocal rank in the pool) and ``own_document``, each a
        fraction from 0 to 1. Empty input gives zeros.
    """
    count = len(scores)
    if not count:
        return {"questions": 0, "final_hit": 0.0, "pool_hit": 0.0, "mrr": 0.0, "own_document": 0.0}
    return {
        "questions": count,
        "final_hit": sum(score.final_hit for score in scores) / count,
        "pool_hit": sum(score.pool_hit for score in scores) / count,
        "mrr": sum(1 / score.rank for score in scores if score.rank) / count,
        "own_document": sum(score.own_document for score in scores) / count,
    }


def grouped(scores: list[QuestionScore], key: str) -> dict[str, dict[str, float]]:
    """Summarise the scores per value of ``key`` (``type`` or ``document``), in sorted order."""
    groups: dict[str, list[QuestionScore]] = {}
    for score in scores:
        groups.setdefault(getattr(score, key), []).append(score)
    return {name: summarise(groups[name]) for name in sorted(groups)}


def _table(title: str, rows: dict[str, dict[str, float]]) -> str:
    """Format summaries as a plain-text table with percentages."""
    lines = [f"{title:<12} {'n':>3} {'final':>6} {'pool':>6} {'mrr':>6} {'own doc':>8}"]
    for name, row in rows.items():
        lines.append(
            f"{name:<12} {row['questions']:>3} {row['final_hit']:>6.0%} {row['pool_hit']:>6.0%}"
            f" {row['mrr']:>6.2f} {row['own_document']:>8.0%}"
        )
    return "\n".join(lines)


def report(scores: list[QuestionScore], reviewed: int, total: int) -> str:
    """The full printed report: settings, totals, groups, then each miss."""
    misses = [score for score in scores if not score.final_hit]
    lines = [
        f"Search: {RETRIEVAL_SEARCH_TYPE}, final {RETRIEVAL_K} of the nearest {RETRIEVAL_FETCH_K}.",
        f"Questions scored: {len(scores)} ({reviewed} of {total} in the golden set are reviewed).",
        "",
        _table("all", {"all": summarise(scores)}),
        "",
        _table("type", grouped(scores, "type")),
        "",
        _table("document", grouped(scores, "document")),
        "",
        f"Misses in the final {RETRIEVAL_K} ({len(misses)}):",
    ]
    for score in misses:
        where = f"rank {score.rank} in the pool" if score.rank else f"not in the nearest {RETRIEVAL_FETCH_K}"
        lines.append(f"  {score.id:<14} {score.type:<11} {where}")
    return "\n".join(lines)


def run(questions: Iterable[dict]) -> list[QuestionScore]:
    """Search for every question in the ``dev`` database and score it.

    Args:
        questions: Golden-set questions.

    Returns:
        One score per question, in the same order.
    """
    engine = create_db_engine(DATABASE_URL)
    embedding = load_embedding_model()
    scores = []
    for question in questions:
        vector = embedding.embed_query(question["question"])
        final = search_postgres(engine, vector, RETRIEVAL_SEARCH_TYPE, RETRIEVAL_K)
        pool = nearest_chunks(engine, vector, RETRIEVAL_FETCH_K)
        found = [(chunk.record_id, chunk.source) for chunk in final]
        scores.append(score_question(question, found, [(str(row.id), row.source) for row in pool]))
    return scores


def main() -> None:
    """Parse arguments, score the golden set, and print the report."""
    parser = argparse.ArgumentParser(description="Score retrieval against the golden set.")
    parser.add_argument("--reviewed-only", action="store_true", help="score only questions the owner has reviewed")
    args = parser.parse_args()

    questions = json.loads(GOLDEN_SET.read_text())["questions"]
    reviewed = [question for question in questions if question["reviewed"]]
    chosen = reviewed if args.reviewed_only else questions
    print(report(run(chosen), len(reviewed), len(questions)))


if __name__ == "__main__":
    main()
