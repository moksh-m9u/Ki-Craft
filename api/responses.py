"""Turn the backend's results into the API's response bodies.

The service (``api/service.py``) runs retrieval, generation and the corpus
reads and gets back project objects: :class:`src.chunk.Chunk`,
:class:`src.retrieval.prompt.PromptFigure` and
:class:`src.db.browse.DocumentSummary`. The functions here map those onto the
Pydantic models in ``api/schemas.py``, which is the only place figure URLs
are built. Nothing here touches the database, a model or a file.
"""

from __future__ import annotations

from collections.abc import Sequence

from src.db.browse import DocumentSummary
from src.chunk import Chunk
from src.retrieval.citations import find_citations
from src.retrieval.prompt import PromptFigure, chunk_label, says_not_stated

from api.schemas import (
    AnswerPayload,
    ChunkPage,
    ChunkPayload,
    CitationsPayload,
    DocumentList,
    DocumentSummaryPayload,
    FigurePayload,
    RegionPayload,
    RetrieveResponse,
    StoredChunk,
)


def image_url(record_id: str, position: int) -> str:
    """The stable URL of one figure: ``/v1/images/{record_id}/{position}``."""
    return f"/v1/images/{record_id}/{position}"


def _content(chunk: Chunk) -> dict:
    """The fields every chunk body shares: its summary, text, tables, figure URLs and page boxes.

    Each region's own text stays on the server: the site needs only the boxes.
    """
    return {
        # The API's older name for the summary, kept so clients do not break.
        "enhanced_content": chunk.summary,
        "raw_text": chunk.raw_text,
        "tables_html": chunk.tables_html,
        "image_urls": [image_url(chunk.record_id, position) for position in range(len(chunk.image_paths))],
        "regions": [
            RegionPayload(page=r.page, x0=r.x0, y0=r.y0, x1=r.x1, y1=r.y1, kind=r.kind) for r in chunk.regions
        ],
    }


def retrieve_response(query: str, chunks: Sequence[Chunk]) -> RetrieveResponse:
    """Build the response for a set of retrieved chunks.

    Each chunk's ``chunk_id`` in the response is its 1-based position in the
    list, and its ``label`` is the prompt's label for it (``C1``, ``C2``, ...),
    built by the same function the prompt uses, so clients never assemble one.
    No image file is read: the response carries URLs, not bytes.

    Args:
        query: The question the chunks were retrieved for.
        chunks: The retrieved chunks, best first.

    Returns:
        The response body for ``/v1/retrieve`` and the start of ``/v1/query``.
    """
    payloads = [
        ChunkPayload(
            chunk_id=position, label=chunk_label(position), record_id=chunk.record_id, source=chunk.source, **_content(chunk)
        )
        for position, chunk in enumerate(chunks, start=1)
    ]
    return RetrieveResponse(query=query, num_chunks=len(payloads), chunks=payloads)


def figure_payloads(figures: Sequence[PromptFigure]) -> list[FigurePayload]:
    """Describe the figures sent to the model by label, URL, chunk and source.

    A figure's ``chunk_id`` is its chunk's 1-based position, the same number
    the response's ``chunks`` use. Every figure here comes from a stored
    chunk, so it has a record id and a URL.
    """
    return [
        FigurePayload(
            label=figure.label,
            url=image_url(figure.record_id, figure.position),
            chunk_id=figure.chunk_number,
            source=figure.source,
        )
        for figure in figures
    ]


def answer_payload(answer: str, chunk_count: int, figures: Sequence[PromptFigure]) -> AnswerPayload:
    """Build the answer part of ``/v1/query``, which the stream's ``done`` event also sends.

    The answer's ``[C1]`` and ``[IMG1]`` citations are checked here against
    what the prompt held, and the answer is read for the prompt's "do not
    state it" wording.

    Args:
        answer: The finished answer text.
        chunk_count: Chunks in the response; ``C1`` to ``C<chunk_count>`` exist.
        figures: The figures sent to the model; only their labels count as sent.

    Returns:
        The answer, the figures and the checked citations. The answer's token
        counts are not sent: they would show how large the prompt is. They are
        recorded in the LangSmith trace and settle the daily budget instead.
    """
    sent = figure_payloads(figures)
    found = find_citations(answer, chunk_count, [figure.label for figure in sent])
    return AnswerPayload(
        answer=answer,
        figures=sent,
        citations=CitationsPayload(
            chunks=found.chunks, figures=found.figures, unknown=found.unknown, not_stated=says_not_stated(answer)
        ),
    )


def document_list(summaries: Sequence[DocumentSummary]) -> DocumentList:
    """Build the ``/v1/documents`` body from the stored documents' counts."""
    items = [
        DocumentSummaryPayload(
            id=summary.id,
            chunk_count=summary.chunk_count,
            image_count=summary.image_count,
            table_count=summary.table_count,
            name=summary.name,
            maker=summary.maker,
            literature=summary.literature,
        )
        for summary in summaries
    ]
    return DocumentList(items=items, total=len(items))


def chunk_page(chunks: Sequence[Chunk], total: int, offset: int, limit: int) -> ChunkPage:
    """Build one page of ``/v1/documents/{document_id}/chunks``.

    Args:
        chunks: The chunks on this page, in reading order.
        total: Chunks in the whole document.
        offset: Chunks skipped before this page.
        limit: Most chunks a page holds, as requested.

    Returns:
        The page body; each chunk keeps its stored ``chunk_id``.
    """
    items = [
        StoredChunk(record_id=chunk.record_id, chunk_id=chunk.chunk_id, source=chunk.source, **_content(chunk))
        for chunk in chunks
    ]
    return ChunkPage(items=items, total=total, offset=offset, limit=limit)
