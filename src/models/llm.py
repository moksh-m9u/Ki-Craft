"""Chat model factory: builds the LangChain client for a catalogue model.

Generation asks for a model by provider id and model id, both default
(:func:`default_llm`, used by ``api/service.py``) and user-chosen (the ``llm``
object of ``POST /v1/query``, in ``api/routers/query.py``).
This module looks both up in ``config/providers.py`` and returns a
:class:`ChosenModel`: the ready chat client with its catalogue ids. The
provider's ``protocol``, not the shape of the model's name, decides which
client class is used, and anything not in the catalogue is rejected.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal, get_args

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_openai import ChatOpenAI

from config.providers import get_model, get_provider
from config.settings import (
    GEMINI_API_KEY,
    GENERATION_MAX_TOKENS,
    GENERATION_MODEL,
    GENERATION_PROVIDER,
    GENERATION_TEMPERATURE,
)
from src.logger import get_logger

logger = get_logger(__name__)


class UnknownModelError(ValueError):
    """The provider or model asked for is not in ``config/providers.py``."""


# Every code an LLMProviderError carries, for clients to act on; api/error_codes.py
# adds them to the API's own codes.
ProviderErrorCode = Literal[
    "provider_rate_limited",
    "provider_key_rejected",
    "provider_unavailable",
    "provider_timeout",
    "output_budget_spent",
    "empty_answer",
    "provider_failed",
]
PROVIDER_ERROR_CODES: tuple[str, ...] = get_args(ProviderErrorCode)


class LLMProviderError(RuntimeError):
    """The model provider failed, or returned no answer text.

    Raised during generation (``src/retrieval/generate.py``), built by :func:`provider_failure`. The API maps it
    to HTTP 502: the provider is the upstream server and it did not deliver.

    Attributes:
        code: What kind of failure, for clients to act on: one of ``ProviderErrorCode``.
    """

    def __init__(self, message: str, code: ProviderErrorCode = "provider_failed") -> None:
        super().__init__(message)
        self.code = code


# How each kind of provider failure is recognised: words in the exception's
# class names and messages, or its HTTP status, through its chain of causes.
# A status counts only from a status attribute or where a message names one
# ("Error code: 429", "429 RESOURCE_EXHAUSTED"), never from any number in the
# text, so "max 500 tokens" is not a server error. The message itself never
# reaches the client: it can carry account details, request ids or URLs. Each
# kind has a code clients act on and a sentence.
_FAILURE_KINDS: list[tuple[re.Pattern[str], set[int], ProviderErrorCode, str]] = [
    (re.compile(r"\b(quota|rate.?limit|resource.?exhausted|too many requests)\b"), {429}, "provider_rate_limited",
     "The model provider refused the request: rate limit or quota exceeded (429)."),
    (re.compile(r"\b(api.?key|unauthenticated|permission.?denied|authenticationerror)\b"), {401, 403},
     "provider_key_rejected", "The model provider rejected the API key."),
    (re.compile(r"\b(overloaded|unavailable|serviceunavailable|internalservererror|high demand)\b"), {500, 502, 503},
     "provider_unavailable", "The model provider is unavailable or overloaded (503); try again shortly."),
    (re.compile(r"\b(timeout|timed out|deadline.?exceeded|apitimeouterror)\b"), set(), "provider_timeout",
     "The model provider timed out; try again shortly."),
]

# A status a message names: after "error code", "status" or "HTTP", or before
# an upper-case status name, as Google's and OpenAI's clients write them.
_STATUS_IN_TEXT = re.compile(r"(?i:\b(?:error code|status code|status|http)\W{0,3})(\d{3})\b|\b(\d{3}) [A-Z][A-Z_]{2,}\b")


def provider_failure(exc: BaseException) -> LLMProviderError:
    """Classify a provider exception into an error that is safe to show a client.

    Args:
        exc: What the provider's client raised; its chain of causes is searched too.

    Returns:
        An :class:`LLMProviderError` carrying the matching kind's code and
        sentence, never the provider's own message.
    """
    words: list[str] = []
    statuses: set[int] = set()
    current: BaseException | None = exc
    while current is not None:
        status = getattr(current, "status_code", None) or getattr(current, "code", None)
        if isinstance(status, int):
            statuses.add(status)
        statuses.update(int(a or b) for a, b in _STATUS_IN_TEXT.findall(str(current)))
        words += [type(current).__name__, str(current)]
        current = current.__cause__ or current.__context__
    text = " ".join(words).lower()
    for pattern, codes, code, message in _FAILURE_KINDS:
        if statuses & codes or pattern.search(text):
            return LLMProviderError(message, code)
    return LLMProviderError("The model provider failed.")


@dataclass(frozen=True)
class ChosenModel:
    """A chat client together with the catalogue entry it was built from.

    Generation needs all three: the client to stream from, the provider and
    model ids to label and price the answer, and whether the model reads
    images. They always travel together, so they are one object.

    Attributes:
        client: The LangChain chat model; it holds the API key, so it is
            never logged or recorded in a trace (``repr`` leaves it out).
        provider_id: The catalogue provider, such as ``gemini``.
        model_id: The catalogue model id, such as ``gemini-3.5-flash-lite``.
        reads_images: The model's ``supports_vision`` flag; a text-only model
            is sent no figures.
    """

    client: BaseChatModel = field(repr=False)
    provider_id: str
    model_id: str
    reads_images: bool


def create_llm(
    provider_id: str,
    model_id: str,
    api_key: str,
    *,
    temperature: float = 0.0,
    max_tokens: int | None = None,
) -> ChosenModel:
    """Build the chat model for one provider and model from the catalogue.

    Args:
        provider_id: A provider id from ``config/providers.py`` (``gemini``,
            ``groq``, ``huggingface``, ``openai``).
        model_id: A model id listed under that provider.
        api_key: The key to authenticate with. Never logged.
        temperature: Sampling temperature. Sent only when the model's
            catalogue entry accepts it; otherwise the provider default applies.
        max_tokens: Maximum output tokens, reasoning included. None uses the
            model's ``default_max_tokens`` from the catalogue.

    Returns:
        The chat client, ready for ``stream``, with its catalogue ids and
        whether it reads images.

    Raises:
        UnknownModelError: If the provider or the model is not in the
            catalogue.
    """
    provider = get_provider(provider_id)
    if provider is None:
        raise UnknownModelError(f"Unknown provider {provider_id}")
    model = get_model(provider_id, model_id)
    if model is None:
        raise UnknownModelError(f"Model {model_id} not found for provider {provider_id}")

    # Some models reject a temperature (OpenAI o-series) or ignore it with a
    # warning (Gemini fixed-sampling models), so it is sent only when accepted.
    sampling = {"temperature": temperature} if model.accepts_temperature else {}
    if max_tokens is None:
        max_tokens = model.default_max_tokens
    logger.info("Creating chat model %s/%s (max_tokens=%d)", provider_id, model_id, max_tokens)

    if provider.protocol == "gemini":
        client: BaseChatModel = ChatGoogleGenerativeAI(
            model=model_id,
            google_api_key=api_key,
            max_output_tokens=max_tokens,
            **sampling,
        )
    else:
        # ChatOpenAI asks for token counts in a stream (stream_options.include_usage)
        # only when it talks to api.openai.com itself, so with Groq's and Hugging
        # Face's base_url a streamed answer would report no tokens.
        client = ChatOpenAI(
            model=model_id,
            api_key=api_key,
            base_url=provider.base_url,
            max_tokens=max_tokens,
            stream_usage=True,
            **sampling,
        )
    return ChosenModel(client, provider_id, model_id, model.supports_vision)


def default_llm() -> ChosenModel:
    """Create the default chat model configured in ``config/settings.py``."""
    return create_llm(
        GENERATION_PROVIDER,
        GENERATION_MODEL,
        GEMINI_API_KEY,
        temperature=GENERATION_TEMPERATURE,
        max_tokens=GENERATION_MAX_TOKENS,
    )
