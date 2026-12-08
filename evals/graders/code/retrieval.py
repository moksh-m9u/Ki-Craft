"""Code grader for retrieval: did search find the chunks that hold the answer?

Every stage and experiment judges retrieval with these rules, so they live
here once:

* a question is a hit when a chunk holding its answer is among the chunks
  found; a selection question needs one from every candidate document, and a
  question marked ``needs_all`` (its answer split across chunks) needs every
  relevant chunk (``score_question``). Expanded evidence requires at least
  one matching source and chunk position per evidence item. Off-topic items
  and known gaps in ingestion have no retrieval target;
* ``summarise`` and ``grouped`` average the scores over questions;
* ``figure_sent`` checks that a figure question's figure reached the model,
  not just its chunk.

Nothing here touches the database or a model.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

ChunkMatch = tuple[str, str] | tuple[str, str, int]


@dataclass(frozen=True)
class QuestionScore:
    """How retrieval did on one question.

    Attributes:
        id: The question's id in the golden set (``lm317-01``).
        document: The document the question is about.
        type: Where the answer lives: text, table, figure or not_stated.
        final_hit: The final chunks contain the required evidence.
        pool_hit: The larger candidate pool contains the required evidence.
        rank: The 1-based rank in the pool at which the question is first a
            hit, or None.
        own_document: Every final chunk comes from the question's documents.
    """

    id: str
    document: str
    type: str
    final_hit: bool | None
    pool_hit: bool | None
    rank: int | None
    own_document: bool | None


def question_documents(question: dict) -> set[str]:
    """The documents a question is about: its one document, or a selection question's candidates."""
    if "evidence" in question:
        return {item["document"] for item in question["evidence"]}
    if "sources" in question:
        return {source["document"] for source in question["sources"]}
    return {question["document"]}


def ingestion_gap(question: dict) -> bool:
    """Whether a required evidence item is missing from the ingested corpus."""
    return any(item.get("ingestion_gap", False) for item in question.get("evidence", []))


def covers_item(item: dict, found: set[tuple[str, int]]) -> bool:
    """Whether one of the alternative chunks for an evidence item was found."""
    return any((item["document"], chunk_id) in found for chunk_id in item["chunk_ids"])


def _is_hit(question: dict, found: list[ChunkMatch]) -> bool:
    """Whether ``found`` holds the evidence the question needs.

    Normally any one relevant chunk will do, from every document the question
    needs. A question marked ``needs_all`` has its answer split across chunks
    (one per version, or one per filter type), so every relevant chunk must be
    found.
    """
    if "evidence" in question:
        locations = {(match[1], match[2]) for match in found if len(match) == 3}
        return all(covers_item(item, locations) for item in question["evidence"])
    relevant = set(question["relevant_record_ids"])
    found_ids = {match[0] for match in found}
    if question.get("needs_all"):
        return relevant <= found_ids
    covered = {match[1] for match in found if match[0] in relevant}
    return bool(covered) and covered >= question_documents(question)


def score_question(question: dict, final: list[ChunkMatch], pool: list[ChunkMatch]) -> QuestionScore:
    """Score one question from the chunks search returned.

    Args:
        question: One entry of the golden set's ``questions``.
        final: Chunk record ids and sources in final order, with document positions for expanded evidence.
        pool: The same identifiers for the candidate chunks, nearest first.

    Returns:
        The question's score.
    """
    documents = question_documents(question)
    if not documents or ingestion_gap(question):
        return QuestionScore(question["id"], question["document"], question["type"], None, None, None, None)
    rank = next((size for size in range(1, len(pool) + 1) if _is_hit(question, pool[:size])), None)
    return QuestionScore(
        id=question["id"],
        document=question["document"],
        type=question["type"],
        final_hit=_is_hit(question, final),
        pool_hit=rank is not None,
        rank=rank,
        own_document=all(match[1] in documents for match in final),
    )


def summarise(scores: list[QuestionScore]) -> dict[str, float]:
    """Average the scores of a group of questions.

    Returns:
        ``questions`` (the count), then ``final_hit``, ``pool_hit``, ``mrr``
        (mean reciprocal rank in the pool) and ``own_document``, each a
        fraction from 0 to 1. Empty input gives zeros.
    """
    eligible = [score for score in scores if score.final_hit is not None]
    count = len(eligible)
    if not count:
        return {"questions": 0, "final_hit": 0.0, "pool_hit": 0.0, "mrr": 0.0, "own_document": 0.0}
    return {
        "questions": count,
        "final_hit": sum(bool(score.final_hit) for score in eligible) / count,
        "pool_hit": sum(bool(score.pool_hit) for score in eligible) / count,
        "mrr": sum(1 / score.rank for score in eligible if score.rank) / count,
        "own_document": sum(bool(score.own_document) for score in eligible) / count,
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


def required_figures_sent(question: dict, chunks: list[dict], paths: Iterable[str]) -> bool | None:
    """Check exact image delivery once the relevant figure chunks are retrieved."""
    groups = [item for item in question["evidence"] if item.get("figure_paths")]
    found = {(chunk["source"], chunk["chunk_id"]) for chunk in chunks}
    if not groups or not all(covers_item(item, found) for item in groups):
        return None
    sent = set(paths)
    return all(sent.intersection(item["figure_paths"]) for item in groups)
