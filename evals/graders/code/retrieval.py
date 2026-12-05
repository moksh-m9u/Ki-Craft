"""Code grader for retrieval: did search find the chunks that hold the answer?

Every stage and experiment judges retrieval with these rules, so they live
here once:

* a question is a hit when a chunk holding its answer is among the chunks
  found; a selection question needs one from every candidate document, and a
  question marked ``needs_all`` (its answer split across chunks) needs every
  relevant chunk (``score_question``);
* ``summarise`` and ``grouped`` average the scores over questions;
* ``figure_sent`` checks that a figure question's figure reached the model,
  not just its chunk.

Nothing here touches the database or a model.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class QuestionScore:
    """How retrieval did on one question.

    Attributes:
        id: The question's id in the golden set (``lm317-01``).
        document: The document the question is about.
        type: Where the answer lives: text, table, figure or not_stated.
        final_hit: The final chunks hold a relevant chunk (from every
            document, for a selection question).
        pool_hit: The pool (``POOL_K`` chunks, ``evals/shared/corpus_search.py``) does.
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
    """Whether ``found`` holds the evidence the question needs.

    Normally any one relevant chunk will do, from every document the question
    needs. A question marked ``needs_all`` has its answer split across chunks
    (one per version, or one per filter type), so every relevant chunk must be
    found.
    """
    relevant = set(question["relevant_record_ids"])
    found_ids = {record_id for record_id, _ in found}
    if question.get("needs_all"):
        return relevant <= found_ids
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


def figure_sent(question_type: str, chunks: list[dict], figures: list[dict], relevant: set[str]) -> bool | None:
    """For a figure question, whether a figure of a relevant chunk was sent to the model.

    The chunk can be found while its figure is cut by the per-answer figure
    limit, so a retrieval hit alone does not show the model saw the figure.

    Args:
        question_type: The question's type; only ``figure`` is checked.
        chunks: The recorded chunks, each with ``label``, ``record_id`` and ``image_paths``.
        figures: The recorded figures sent, each naming its ``chunk`` label.
        relevant: The question's relevant record ids.

    Returns:
        None for other questions, and when no relevant chunk with figures was
        retrieved (a retrieval miss, which the hit already reports).
    """
    if question_type != "figure":
        return None
    labels = {chunk["label"] for chunk in chunks if chunk["record_id"] in relevant and chunk["image_paths"]}
    if not labels:
        return None
    return any(figure["chunk"] in labels for figure in figures)
