"""Split each chunk into text, tables and images, and write its summary.

Each unstructured chunk is split into its text, tables and images, and a
vision model writes a searchable summary of all three. The model runs on this
machine in ``mlx_vlm.server``, which speaks the OpenAI chat protocol, so the
OpenAI client talks to it. The pipeline (``src/ingestion/pipeline.py``) pairs each
summary with the chunk's text, tables and figures to build a ``Chunk``.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

from langsmith import traceable
from langsmith.wrappers import wrap_openai
from openai import APIConnectionError, OpenAI, OpenAIError

from config.settings import (
    SUMMARY_MAX_IMAGES,
    SUMMARY_MAX_RETRIES,
    SUMMARY_MAX_TOKENS,
    SUMMARY_TEMPERATURE,
    SUMMARY_TIMEOUT_SECONDS,
    SUMMARY_API_KEY,
    SUMMARY_BASE_URL,
    SUMMARY_MAX_PIXELS,
    SUMMARY_MODEL,
    SUMMARY_REPETITION_PENALTY,
    SUMMARY_THINKING,
)
from src.logger import get_logger
from src.tables import table_to_markdown

logger = get_logger(__name__)


@dataclass(frozen=True)
class ChunkContent:
    """What one unstructured chunk holds, split by kind.

    Attributes:
        text: The chunk's text.
        tables: Its tables as HTML.
        images: Its figures as base64 JPEG.
    """

    text: str
    tables: list[str] = field(default_factory=list)
    images: list[str] = field(default_factory=list)


def separate_content_types(chunk: Any) -> ChunkContent:
    """Split one unstructured chunk into its text, tables and figures.

    Inspects the ``orig_elements`` attached by Unstructured to find the HTML
    tables and base64-encoded images the chunk was built from.

    Args:
        chunk: An Unstructured chunk with a ``text`` and ``metadata``.

    Returns:
        The chunk's :class:`ChunkContent`.
    """
    tables: list[str] = []
    images: list[str] = []

    for element in getattr(chunk.metadata, "orig_elements", None) or []:
        element_type = type(element).__name__

        if element_type == "Table":
            tables.append(getattr(element.metadata, "text_as_html", element.text))

        elif element_type == "Image":
            img_b64 = getattr(element.metadata, "image_base64", None)
            if img_b64:
                images.append(img_b64)

    return ChunkContent(text=chunk.text, tables=tables, images=images)


class SummaryError(RuntimeError):
    """The summary model failed or returned no text for a chunk."""


def create_summary_client() -> OpenAI:
    """Create the OpenAI-protocol client for the local summary server.

    The client retries timeouts, connection errors, 429 and 5xx responses with
    exponential backoff, and is wrapped with ``wrap_openai`` so LangSmith
    records each call with its images.

    Returns:
        The wrapped client.
    """
    raw = OpenAI(
        api_key=SUMMARY_API_KEY,
        base_url=SUMMARY_BASE_URL,
        timeout=SUMMARY_TIMEOUT_SECONDS,
        max_retries=SUMMARY_MAX_RETRIES,
    )
    return wrap_openai(raw, chat_name="SummaryVisionLLM")


def check_summary_server() -> None:
    """Fail fast, before any PDF is parsed, if the summary server cannot be reached.

    Raises:
        SummaryError: If no server answers at ``SUMMARY_BASE_URL``.
            A server that answers but lists another model only logs a
            warning: mlx_vlm loads the requested model on the first call.
    """
    try:
        served = [m.id for m in create_summary_client().models.list()]
    except APIConnectionError as exc:
        raise SummaryError(
            f"No mlx_vlm server at {SUMMARY_BASE_URL}. Start one with: "
            f"python -m mlx_vlm.server --model {SUMMARY_MODEL} --port 8080"
        ) from exc
    if served and SUMMARY_MODEL not in served:
        logger.warning("The local server lists %s, not %s; it will load the model on first call", served, SUMMARY_MODEL)


# Request fields only mlx_vlm.server understands, sent beside the standard ones.
_MLX_FIELDS = {
    "max_pixels": SUMMARY_MAX_PIXELS,
    "repetition_penalty": SUMMARY_REPETITION_PENALTY,
    "enable_thinking": SUMMARY_THINKING,
}


def _build_summary_prompt(text: str, tables: list[str], document: str = "") -> str:
    """Build the summary prompt for one chunk of ``document``."""
    prompt = "You are writing a search index entry for one chunk of a technical document.\n\n"
    if document:
        prompt += f"DOCUMENT: {document}\n\n"
    prompt += f"CHUNK TEXT:\n{text}\n\n"
    markdown_tables = [markdown for markdown in map(table_to_markdown, tables) if markdown]
    for i, table in enumerate(markdown_tables, start=1):
        prompt += f"TABLE {i}:\n{table}\n\n"
    prompt += (
        "Describe what this chunk contains: its specific facts, numbers and conditions,\n"
        "and what each attached table or figure shows. Name the part number where it\n"
        "helps a search.\n"
        "Do not repeat facts about the whole document (manufacturer, document number,\n"
        "revision dates, the list of part variants) unless this chunk is about them.\n"
        "Use only facts present in the content; do not guess.\n"
        "Then list up to 3 questions this chunk answers and up to 3 other search terms,\n"
        "each specific to this chunk.\n"
        "Plain text, no headings, at most about 200 words."
    )
    return prompt


def write_summary(
    client: OpenAI,
    text: str,
    tables: list[str],
    images: list[str],
    document: str = "",
) -> str:
    """Ask the summary model for a searchable description of one chunk.

    Args:
        client: From :func:`create_summary_client`.
        text: Raw OCR text of the chunk.
        tables: HTML tables of the chunk; the prompt carries them as Markdown.
        images: Base64 JPEG figures of the chunk; at most
            ``SUMMARY_MAX_IMAGES`` are sent (0 = all).
        document: What the chunk belongs to, from
            :func:`src.ingestion.extract.document_context`.

    Returns:
        The summary text. A summary cut off by ``SUMMARY_MAX_TOKENS`` is
        kept, with a warning.

    Raises:
        SummaryError: If the call still fails after the client's retries, or
            the model returns no text.
    """
    sent = images[:SUMMARY_MAX_IMAGES] if SUMMARY_MAX_IMAGES else images
    content: list[dict] = [{"type": "text", "text": _build_summary_prompt(text, tables, document)}]
    content.extend(
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}} for b64 in sent
    )
    try:
        response = client.chat.completions.create(
            model=SUMMARY_MODEL,
            messages=[{"role": "user", "content": content}],
            temperature=SUMMARY_TEMPERATURE,
            max_tokens=SUMMARY_MAX_TOKENS,
            extra_body=_MLX_FIELDS,
        )
    except OpenAIError as exc:
        raise SummaryError(f"summary call failed: {type(exc).__name__}: {exc}") from exc

    choice = response.choices[0]
    summary = (choice.message.content or "").strip()
    if not summary:
        raise SummaryError(f"summary model returned no text (finish_reason={choice.finish_reason})")
    if choice.finish_reason == "length":
        logger.warning("Summary cut off at SUMMARY_MAX_TOKENS=%d", SUMMARY_MAX_TOKENS)
    return summary


@traceable(run_type="chain", name="SummariseChunks")
def summarise_chunks(contents: list[ChunkContent], document: str = "") -> list[str]:
    """Write a searchable summary for every chunk.

    A chunk with tables or images gets a model summary; a text-only chunk
    keeps its text as the summary, with no model call.

    Args:
        contents: Each chunk's content, from :func:`separate_content_types`,
            in document order.
        document: What the chunks belong to; named in every summary prompt.

    Returns:
        One summary per chunk, in the same order.

    Raises:
        SummaryError: If any chunk's summary fails; no partial list is returned.
    """
    client = create_summary_client()
    summaries: list[str] = []
    started = time.monotonic()

    for i, content in enumerate(contents, start=1):
        if content.tables or content.images:
            t0 = time.monotonic()
            summary = write_summary(client, content.text, content.tables, content.images, document)
            logger.info(
                "  Chunk %d/%d: summarised (%d tables, %d images) in %.1fs",
                i, len(contents), len(content.tables), len(content.images), time.monotonic() - t0,
            )
        else:
            summary = content.text
            logger.info("  Chunk %d/%d: text only, kept as is", i, len(contents))
        summaries.append(summary)

    logger.info("Summarised %d chunks with %s in %.0fs", len(summaries), SUMMARY_MODEL, time.monotonic() - started)
    return summaries
