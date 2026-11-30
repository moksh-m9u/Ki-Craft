"""Token counts and cost of one answer.

Generation (``src/retrieval/generate.py``) streams the answer and hands each
streamed piece to :func:`capture_usage`, which adds up the tokens the provider
reports; when the stream ends, :func:`estimate_cost` prices those tokens with
the model's catalogue prices (``config/providers.py``). The totals are kept in
a :class:`Usage`, which the API sends as the ``usage`` object of ``/v1/query``
and of the stream's ``done`` event. Nothing here calls a model.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from config.providers import get_model


@dataclass
class Usage:
    """Token counts, timing and prompt size of one answer.

    Generation creates it before the model call and fills it in as the
    answer streams, so it is mutable. The fields match ``UsageMetadata`` in
    ``api/schemas.py``, which documents each one for the API.

    Attributes:
        model: The catalogue id of the model that answered.
        input_tokens: Input tokens, as the provider reports them.
        output_tokens: Output tokens, reasoning included.
        total_tokens: Input plus output tokens.
        latency_ms: Time spent streaming the answer; None until it ends.
        prompt_chars: Characters of text in the prompt.
        prompt_images: Figures sent in the prompt.
        chunks_used: Chunks sent in the prompt.
        estimated_cost_usd: The cost at catalogue prices; None when unknown.
    """

    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    latency_ms: float | None = None
    prompt_chars: int = 0
    prompt_images: int = 0
    chunks_used: int = 0
    estimated_cost_usd: float | None = None


def capture_usage(chunk: Any, usage: Usage) -> None:
    """Add the token counts on one streamed chunk to the totals in ``usage``.

    LangChain gives every chunk's ``usage_metadata`` as the tokens added by
    that chunk, so the totals are the sum over the stream. Gemini reports
    running totals, which ``ChatGoogleGenerativeAI`` turns into these
    differences; OpenAI-style APIs send the whole count once, on a final
    chunk with no text, and nothing on the others.

    Args:
        chunk: One streamed message chunk from the chat model.
        usage: The running totals, updated in place.
    """
    counts = getattr(chunk, "usage_metadata", None) or {}
    for key in ("input_tokens", "output_tokens", "total_tokens"):
        if isinstance(counts.get(key), int):
            setattr(usage, key, getattr(usage, key) + counts[key])


def estimate_cost(provider_id: str, model_id: str, usage: Usage) -> float | None:
    """Estimate the answer's cost in USD from its token counts and the model's prices.

    Args:
        provider_id: The model's catalogue provider.
        model_id: The model's catalogue id.
        usage: The answer's token totals.

    Returns:
        The cost rounded to 6 decimals, or None when the model is not in the
        catalogue or both its prices are 0, which the catalogue uses for
        "unknown", so an unknown price is never shown as $0.
    """
    model = get_model(provider_id, model_id)
    if model is None or not (model.input_price_per_1m or model.output_price_per_1m):
        return None
    cost = (
        usage.input_tokens / 1_000_000 * model.input_price_per_1m
        + usage.output_tokens / 1_000_000 * model.output_price_per_1m
    )
    return round(cost, 6)
