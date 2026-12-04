"""Content-type separation and AI-enhanced summary generation.

Each unstructured chunk is split into its text, tables and images, and a
vision model writes a searchable summary of all three. The model runs on this
machine in ``mlx_vlm.server``, which speaks the OpenAI chat protocol, so the
OpenAI client talks to it. The pipeline (``src/ingestion/pipeline.py``) pairs each
summary with the chunk's text, tables and figures to build a ``Chunk``.
"""

from __future__ import annotations

import time
from typing import Any

from langsmith import traceable
from langsmith.wrappers import wrap_openai
from openai import APIConnectionError, OpenAI, OpenAIError

from config.settings import (
    ENHANCEMENT_MAX_IMAGES,
    ENHANCEMENT_MAX_RETRIES,
    ENHANCEMENT_MAX_TOKENS,
    ENHANCEMENT_TEMPERATURE,
    ENHANCEMENT_TIMEOUT_SECONDS,
    LOCAL_ENHANCEMENT_API_KEY,
    LOCAL_ENHANCEMENT_BASE_URL,
    LOCAL_ENHANCEMENT_MAX_PIXELS,
    LOCAL_ENHANCEMENT_MODEL,
    LOCAL_ENHANCEMENT_REPETITION_PENALTY,
    LOCAL_ENHANCEMENT_THINKING,
)
from src.logger import get_logger
from src.tables import table_to_markdown

logger = get_logger(__name__)


def separate_content_types(chunk: Any) -> dict:
    """Analyse which content types are present in a chunk.

    Inspects the ``orig_elements`` attached by Unstructured to split a chunk
    into its textual content, HTML tables and base64-encoded images.

    Args:
        chunk: An Unstructured chunk with a ``text`` and ``metadata``.

    Returns:
        Dict with keys ``text`` (str), ``tables`` (list[str], HTML) and
        ``images`` (list[str], base64 JPEG).
    """
    content_data: dict = {"text": chunk.text, "tables": [], "images": []}

    orig_elements = getattr(chunk.metadata, "orig_elements", None)
    if orig_elements is None:
        return content_data

    for element in orig_elements:
        element_type = type(element).__name__

        if element_type == "Table":
            table_html = getattr(element.metadata, "text_as_html", element.text)
            content_data["tables"].append(table_html)

        elif element_type == "Image":
            img_b64 = getattr(element.metadata, "image_base64", None)
            if img_b64:
                content_data["images"].append(img_b64)

    return content_data


class SummaryError(RuntimeError):
    """The summary model failed or returned no text for a chunk."""


def create_enhancement_client() -> OpenAI:
    """Create the OpenAI-protocol client for the local summary server.

    The client retries timeouts, connection errors, 429 and 5xx responses with
    exponential backoff, and is wrapped with ``wrap_openai`` so LangSmith
    records each call with its images.

    Returns:
        The wrapped client.
    """
    raw = OpenAI(
        api_key=LOCAL_ENHANCEMENT_API_KEY,
        base_url=LOCAL_ENHANCEMENT_BASE_URL,
        timeout=ENHANCEMENT_TIMEOUT_SECONDS,
        max_retries=ENHANCEMENT_MAX_RETRIES,
    )
    return wrap_openai(raw, chat_name="EnhancementVisionLLM")


def check_enhancement_server() -> None:
    """Fail fast, before any PDF is parsed, if the summary server cannot be reached.

    Raises:
        SummaryError: If no server answers at ``LOCAL_ENHANCEMENT_BASE_URL``.
            A server that answers but lists another model only logs a
            warning: mlx_vlm loads the requested model on the first call.
    """
    try:
        served = [m.id for m in create_enhancement_client().models.list()]
    except APIConnectionError as exc:
        raise SummaryError(
            f"No mlx_vlm server at {LOCAL_ENHANCEMENT_BASE_URL}. Start one with: "
            f"python -m mlx_vlm.server --model {LOCAL_ENHANCEMENT_MODEL} --port 8080"
        ) from exc
    if served and LOCAL_ENHANCEMENT_MODEL not in served:
        logger.warning("The local server lists %s, not %s; it will load the model on first call", served, LOCAL_ENHANCEMENT_MODEL)


# Request fields only mlx_vlm.server understands, sent beside the standard ones.
_MLX_FIELDS = {
    "max_pixels": LOCAL_ENHANCEMENT_MAX_PIXELS,
    "repetition_penalty": LOCAL_ENHANCEMENT_REPETITION_PENALTY,
    "enable_thinking": LOCAL_ENHANCEMENT_THINKING,
}


def _build_enhancement_prompt(text: str, tables: list[str], document: str = "") -> str:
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


def create_ai_enhanced_summary(
    client: OpenAI,
    text: str,
    tables: list[str],
    images: list[str],
    document: str = "",
) -> str:
    """Ask the summary model for a searchable description of one chunk.

    Args:
        client: From :func:`create_enhancement_client`.
        text: Raw OCR text of the chunk.
        tables: HTML tables of the chunk; the prompt carries them as Markdown.
        images: Base64 JPEG figures of the chunk; at most
            ``ENHANCEMENT_MAX_IMAGES`` are sent (0 = all).
        document: What the chunk belongs to, from
            :func:`src.ingestion.extract.document_context`.

    Returns:
        The summary text. A summary cut off by ``ENHANCEMENT_MAX_TOKENS`` is
        kept, with a warning.

    Raises:
        SummaryError: If the call still fails after the client's retries, or
            the model returns no text.
    """
    sent = images[:ENHANCEMENT_MAX_IMAGES] if ENHANCEMENT_MAX_IMAGES else images
    content: list[dict] = [{"type": "text", "text": _build_enhancement_prompt(text, tables, document)}]
    content.extend(
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}} for b64 in sent
    )
    try:
        response = client.chat.completions.create(
            model=LOCAL_ENHANCEMENT_MODEL,
            messages=[{"role": "user", "content": content}],
            temperature=ENHANCEMENT_TEMPERATURE,
            max_tokens=ENHANCEMENT_MAX_TOKENS,
            extra_body=_MLX_FIELDS,
        )
    except OpenAIError as exc:
        raise SummaryError(f"summary call failed: {type(exc).__name__}: {exc}") from exc

    choice = response.choices[0]
    summary = (choice.message.content or "").strip()
    if not summary:
        raise SummaryError(f"summary model returned no text (finish_reason={choice.finish_reason})")
    if choice.finish_reason == "length":
        logger.warning("Summary cut off at ENHANCEMENT_MAX_TOKENS=%d", ENHANCEMENT_MAX_TOKENS)
    return summary


@traceable(run_type="chain", name="SummariseChunks")
def summarise_chunks(contents: list[dict], document: str = "") -> list[str]:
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
    client = create_enhancement_client()
    summaries: list[str] = []
    started = time.monotonic()

    for i, content in enumerate(contents, start=1):
        if content["tables"] or content["images"]:
            t0 = time.monotonic()
            summary = create_ai_enhanced_summary(
                client, content["text"], content["tables"], content["images"], document
            )
            logger.info(
                "  Chunk %d/%d: summarised (%d tables, %d images) in %.1fs",
                i, len(contents), len(content["tables"]), len(content["images"]), time.monotonic() - t0,
            )
        else:
            summary = content["text"]
            logger.info("  Chunk %d/%d: text only, kept as is", i, len(contents))
        summaries.append(summary)

    logger.info("Summarised %d chunks with %s in %.0fs", len(summaries), LOCAL_ENHANCEMENT_MODEL, time.monotonic() - started)
    return summaries
