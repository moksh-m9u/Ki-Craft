"""Embedding client: IBM Granite 278M, served by our Hugging Face Space.

Provides the one embedding client used by both the ingestion pipeline (to
embed each chunk's summary before it is written to Postgres) and the
retrieval path (to embed the question), so both sides get vectors from the
same model.

The model is ``ibm-granite/granite-embedding-278m-multilingual``, the one the
corpus was embedded with on IBM watsonx.ai until December 2026. It now runs in
a private Hugging Face Space on free ZeroGPU hardware (``EMBEDDING_SPACE_URL``)
that loads the model with sentence-transformers: the first token's vector,
scaled to length 1, inputs cut at 512 tokens. Checked against 20 stored
vectors: cosine similarity 0.99998 or more, so the stored corpus needs no
re-embedding. A different model would: vectors from different models are not
comparable.

The Space is a Gradio app, and a Gradio call takes two requests: a POST that
queues the job and returns an event id, then a GET that streams the job's
events (Server-Sent Events) until one says ``complete`` or ``error``.
"""

from __future__ import annotations

import json
from collections.abc import Iterable

import httpx
from langchain_core.embeddings import Embeddings

from config.settings import EMBEDDING_BATCH_SIZE, EMBEDDING_SPACE_URL, EMBEDDING_TIMEOUT_SECONDS, HF_TOKEN
from src.logger import get_logger

logger = get_logger(__name__)


class EmbeddingError(RuntimeError):
    """The embedding Space refused the request or returned no vectors."""


class SpaceEmbeddings(Embeddings):
    """Embeds texts by calling the Space's ``embed`` endpoint.

    Subclasses LangChain's ``Embeddings`` interface, so it has the two methods
    the rest of the code calls: ``embed_documents`` and ``embed_query``.
    """

    def __init__(self, url: str, token: str, batch_size: int, timeout: float) -> None:
        """Store the Space address and the token that may call it.

        Args:
            url: The Space's address, such as ``https://owner-name.hf.space``.
            token: A Hugging Face token of the account that owns the private Space.
            batch_size: Most texts sent in one call; ingestion sends hundreds.
            timeout: Seconds one call may take, including a Space waking from sleep.
        """
        self.url = url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {token}"}
        self.batch_size = batch_size
        self.timeout = timeout

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """Return one 768-number vector per text, in order.

        Raises:
            EmbeddingError: If the Space refuses a call or returns the wrong count.
            httpx.HTTPError: If the Space cannot be reached.
        """
        vectors: list[list[float]] = []
        for start in range(0, len(texts), self.batch_size):
            vectors.extend(self._call(texts[start:start + self.batch_size]))
        return vectors

    def embed_query(self, text: str) -> list[float]:
        """Return the vector for one question."""
        return self._call([text])[0]

    def _call(self, texts: list[str]) -> list[list[float]]:
        """Queue one Gradio job for ``texts``, then read its result from the event stream."""
        endpoint = f"{self.url}/gradio_api/call/embed"
        with httpx.Client(headers=self.headers, timeout=self.timeout) as client:
            queued = client.post(endpoint, json={"data": [json.dumps(texts)]})
            if queued.status_code == 404:
                # A private Space answers 404, not 401, to a token that may not see it.
                raise EmbeddingError("Embedding Space not found: check EMBEDDING_SPACE_URL and that HF_TOKEN owns it")
            queued.raise_for_status()
            event_id = queued.json()["event_id"]
            with client.stream("GET", f"{endpoint}/{event_id}") as stream:
                stream.raise_for_status()
                vectors = _read_result(stream.iter_lines())
        if len(vectors) != len(texts):
            raise EmbeddingError(f"Embedding Space returned {len(vectors)} vectors for {len(texts)} texts")
        return vectors


def _read_result(lines: Iterable[str]) -> list[list[float]]:
    """Return the vectors from a Gradio event stream, or raise on its ``error`` event."""
    event = None
    for line in lines:
        if line.startswith("event:"):
            event = line.removeprefix("event:").strip()
        elif line.startswith("data:") and event == "complete":
            return json.loads(line.removeprefix("data:"))[0]
        elif line.startswith("data:") and event == "error":
            # Gradio sends null here unless the app raised gr.Error; the ZeroGPU
            # daily allowance running out lands here too.
            raise EmbeddingError(f"Embedding Space failed: {line.removeprefix('data:').strip()}")
    raise EmbeddingError("Embedding Space closed the stream without a result")


def load_embedding_model() -> SpaceEmbeddings:
    """Create the embedding client configured in settings.

    Returns:
        A :class:`SpaceEmbeddings` ready to embed chunks or questions. It
        makes no network call until it is used.

    Raises:
        RuntimeError: If ``HF_TOKEN`` is not set, so the failure names the
            missing variable instead of surfacing as a 404 from the Space.
    """
    if not HF_TOKEN:
        raise RuntimeError("Missing HF_TOKEN: the Hugging Face token that may call the embedding Space")
    logger.info("Embedding with the Space at %s", EMBEDDING_SPACE_URL)
    return SpaceEmbeddings(EMBEDDING_SPACE_URL, HF_TOKEN, EMBEDDING_BATCH_SIZE, EMBEDDING_TIMEOUT_SECONDS)
