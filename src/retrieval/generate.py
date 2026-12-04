"""Answer generation: retrieve, build the prompt, stream the model's answer.

The query path's last step. ``answer_query_stream`` retrieves chunks
(``src/retrieval/search.py``), chooses figures and builds the messages
(``src/retrieval/prompt.py``), then streams the answer from the chat model
it is given; ``src/retrieval/usage.py`` counts its tokens and prices it.
Retrieval and generation run under one LangSmith trace, so a query shows up
as one run.
"""

from __future__ import annotations

import re
import time
from collections.abc import Generator, Iterator, Sequence
from dataclasses import asdict
from typing import Any

from langsmith import traceable

from config.settings import GENERATION_MAX_IMAGES
from src.chunk import Chunk
from src.models.llm import ChosenModel, LLMProviderError
from src.logger import get_logger
from src.retrieval.prompt import PromptFigure, build_messages, prompt_stats, select_figures
from src.retrieval.search import Retriever, retrieve_chunks
from src.retrieval.usage import Usage, capture_usage, estimate_cost

logger = get_logger(__name__)

# One item from answer_query_stream: ("chunks", list[Chunk]),
# ("figures", list[PromptFigure]), ("token", str) or ("usage", Usage).
StreamEvent = tuple[str, Any]


def _extract_text(content: Any) -> str:
    """Extract plain text from LLM response content (string or list of parts)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            part.get("text", "") if isinstance(part, dict) else str(part)
            for part in content
        )
    return str(content)


# Words that identify a provider failure, checked against the exception's
# class names, its message and its HTTP status, through its chain of causes.
# The message itself never reaches the client: it can carry account details,
# request ids or URLs. Each kind has a code clients act on and a sentence.
_FAILURE_KINDS: list[tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"\b(429|quota|rate.?limit|resourceexhausted|too many requests)\b"), "provider_rate_limited",
     "The model provider refused the request: rate limit or quota exceeded (429)."),
    (re.compile(r"\b(401|403|api.?key|unauthenticated|permissiondenied|authenticationerror|permission denied)\b"),
     "provider_key_rejected", "The model provider rejected the API key."),
    (re.compile(r"\b(500|502|503|overloaded|unavailable|serviceunavailable|internalservererror|high demand)\b"),
     "provider_unavailable", "The model provider is unavailable or overloaded (503); try again shortly."),
    (re.compile(r"\b(timeout|timed out|deadlineexceeded|apitimeouterror)\b"), "provider_timeout",
     "The model provider timed out; try again shortly."),
]


def _provider_failure(exc: BaseException) -> LLMProviderError:
    """A safe error for a provider failure: its kind's code and sentence, never the provider's own message."""
    clues: list[str] = []
    current: BaseException | None = exc
    while current is not None:
        status = getattr(current, "status_code", None) or getattr(current, "code", None)
        clues += [type(current).__name__, str(current), str(status) if isinstance(status, int) else ""]
        current = current.__cause__ or current.__context__
    text = " ".join(clues).lower()
    for pattern, code, message in _FAILURE_KINDS:
        if pattern.search(text):
            return LLMProviderError(message, code)
    return LLMProviderError("The model provider failed.")


# What providers report when a reply stopped at max_tokens: OpenAI-style
# APIs (OpenAI, Groq, Hugging Face) say "length", Gemini says "MAX_TOKENS".
_OUT_OF_BUDGET = {"length", "MAX_TOKENS"}


def _empty_answer_error(finish_reason: str | None, usage: Usage) -> LLMProviderError:
    """Explain why the model returned no answer text."""
    if finish_reason in _OUT_OF_BUDGET:
        return LLMProviderError(
            f"The model used its whole output budget ({usage.output_tokens} "
            "tokens, reasoning included) before writing any answer text. "
            "Raise max_tokens and try again.",
            "output_budget_spent",
        )
    return LLMProviderError(
        f"The model returned no answer text (finish_reason: {finish_reason or 'not reported'}).", "empty_answer"
    )


def _record_prompt(messages: list, chunks: list[Chunk], usage: Usage) -> None:
    """Record the prompt's size on ``usage`` and log it."""
    prompt_chars, prompt_images = prompt_stats(messages[1].content)
    prompt_chars += len(messages[0].content)
    usage.prompt_chars, usage.prompt_images, usage.chunks_used = prompt_chars, prompt_images, len(chunks)
    logger.info("Prompt: %d chunks, %d figures, %d characters of text", len(chunks), prompt_images, prompt_chars)


def _attach_figures_to_trace(run_tree, figures: list[PromptFigure]) -> None:
    """Attach the figures sent to the model to ``run_tree``, named by label."""
    if run_tree is None or not figures:
        return
    run_tree.attachments = {
        figure.label: ("image/jpeg", figure.path.read_bytes()) for figure in figures
    }


def _trace_inputs(inputs: dict) -> dict:
    """Choose what LangSmith records as a generation run's inputs.

    The retriever, the chunks and the chosen model are left out: they
    serialise to long reprs, and the model's client carries the caller's key.
    The question is the only text input, so the LangSmith runs table previews
    it; the provider and model ids go into run metadata instead (see
    :func:`answer_query_stream`).
    """
    recorded = {"question": inputs.get("query")}
    if "max_images" in inputs:
        recorded["max_images"] = inputs["max_images"]
    if "chunks" in inputs:
        recorded["num_chunks"] = len(inputs["chunks"])
    if "figures" in inputs:
        recorded["figures"] = [figure.label for figure in inputs["figures"]]
    return recorded


def _answer_output(tokens: list[str]) -> dict:
    """Turn the tokens a generation run yielded into its recorded output."""
    return {"answer": "".join(tokens)}


def _query_output(events: list[StreamEvent]) -> dict:
    """Turn the events a query run yielded into its recorded output.

    The chunks are left out: the nested ``RetrieveChunks`` run records them.
    """
    usage = next((value for kind, value in events if kind == "usage"), None)
    return {
        "answer": "".join(value for kind, value in events if kind == "token"),
        "usage": asdict(usage) if usage else {},
    }


@traceable(
    run_type="chain",
    name="AnswerQuery",
    process_inputs=_trace_inputs,
    reduce_fn=_query_output,
    dangerously_allow_filesystem=True,
)
def answer_query_stream(
    retriever: Retriever,
    query: str,
    model: ChosenModel,
    *,
    max_images: int = GENERATION_MAX_IMAGES,
    run_tree=None,
) -> Generator[StreamEvent, None, None]:
    """Retrieve chunks then stream an answer under a single LangSmith trace.

    This is the one generation path: the default model and a user-chosen
    model both come through here, differing only in the ``model`` passed in.
    It is a generator, so LangSmith keeps the ``AnswerQuery`` run open until
    the last event and records the full answer as its output. ``run_tree`` is
    injected by LangSmith.

    Args:
        retriever: Finds the chunks for the question, usually a ``PostgresRetriever``.
        query: The user's question.
        model: The chat model to answer with and its catalogue ids
            (``src/models/llm.py``). A model that does not read images is sent none.
        max_images: Most images to send to the model (0 = all).

    Yields:
        ``("chunks", list[Chunk])`` once, as soon as retrieval finishes;
        ``("figures", list[PromptFigure])`` once, the figures the prompt
        carries (empty for a text-only model); then ``("token", str)`` for
        each piece of the answer; then
        ``("usage", Usage)`` once, with token counts, latency and prompt size.

    Raises:
        LLMProviderError: From ``generate_answer_stream``, if the provider
            fails or writes no answer text.
    """
    if run_tree is not None:
        run_tree.add_metadata({"provider": model.provider_id, "model": model.model_id})
    chunks = retrieve_chunks(retriever, query)
    yield "chunks", chunks
    figures = select_figures(chunks, max_images) if model.reads_images else []
    _attach_figures_to_trace(run_tree, figures)
    yield "figures", figures

    usage = Usage(model=model.model_id)
    for token in generate_answer_stream(chunks, query, model, usage=usage, figures=figures):
        yield "token", token
    yield "usage", usage


@traceable(
    run_type="chain",
    name="GenerateAnswerStream",
    process_inputs=_trace_inputs,
    reduce_fn=_answer_output,
)
def generate_answer_stream(
    chunks: list[Chunk],
    query: str,
    model: ChosenModel,
    *,
    usage: Usage,
    figures: Sequence[PromptFigure] = (),
) -> Iterator[str]:
    """Stream an answer from ``model`` for already retrieved chunks.

    Traced as a ``chain`` run that stays open until the last token. The model
    call itself appears under it as LangChain's own ``llm`` run, which carries
    the provider, model name and token counts.

    Args:
        chunks: Retrieved document chunks.
        query: The original user query.
        model: The chat model to answer with and its catalogue ids.
        usage: Filled in place with token counts, latency and prompt size
            as the stream runs, so the caller can read it after the last
            token.
        figures: The figures to send, from :func:`select_figures`; none
            for a text-only model.

    Yields:
        Answer token strings.

    Raises:
        LLMProviderError: If the provider call fails, or the model finishes
            without writing any answer text (for example, it spent its whole
            ``max_tokens`` budget on reasoning).
    """
    messages = build_messages(chunks, query, list(figures))
    _record_prompt(messages, chunks, usage)

    start = time.perf_counter()
    wrote_text = False
    finish_reason = None
    try:
        for chunk in model.client.stream(messages):
            token_text = _extract_text(chunk.content)
            if token_text:
                wrote_text = True
                yield token_text
            capture_usage(chunk, usage)
            finish_reason = (chunk.response_metadata or {}).get("finish_reason") or finish_reason
    except Exception as exc:
        error = _provider_failure(exc)
        logger.warning("Model provider failed (%s): %s", type(exc).__name__, error)
        raise error from exc
    usage.latency_ms = round((time.perf_counter() - start) * 1000, 1)
    usage.estimated_cost_usd = estimate_cost(model.provider_id, model.model_id, usage)

    if not wrote_text:
        raise _empty_answer_error(finish_reason, usage)

