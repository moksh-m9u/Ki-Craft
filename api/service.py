"""Backing service for the FastAPI endpoints.

Wraps the retrieval stack (``src.retrieval``) and the corpus reads
(``src/db/browse.py``) behind one service that connects on first use, so
endpoints stay thin. It holds the two heavy objects, created once: the watsonx
embedding client and the Postgres engine (a connection pool to Neon). It
returns project objects (``Chunk``, ``PromptFigure``, ``DocumentSummary``);
the routers turn them into response bodies with ``api/responses.py``. All
blocking work (SQL, embedding calls, LLM calls) runs in a worker thread via
``asyncio.to_thread`` so FastAPI's event loop is never blocked.

Every query goes through ``stream_answer`` to ``answer_query_stream``
(``src/retrieval/generate.py``), whose docstring explains the one generation
path.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Generator
from pathlib import Path
from typing import TYPE_CHECKING

from config.settings import DATABASE_URL
from src.db.browse import DocumentSummary, document_chunks, figure_path, list_documents
from src.chunk import Chunk
from src.db.connection import create_db_engine, ping
from src.db.store import is_stored
from src.models.embed import load_embedding_model
from src.figures import figure_file
from src.pdfs import pdf_link
from src.models.llm import ChosenModel, create_llm, default_llm
from src.logger import get_logger
from src.retrieval.generate import ChunksFound, Finished, FiguresChosen, StreamEvent, Token, answer_query_stream
from src.retrieval.prompt import PromptFigure
from src.retrieval.search import PostgresRetriever, retrieve_chunks
from src.retrieval.usage import Usage

if TYPE_CHECKING:
    from api.schemas import LLMSettings

logger = get_logger(__name__)


class StoreUnavailableError(RuntimeError):
    """The embedding client or the database could not be loaded or reached.

    ``api/main.py`` maps it to HTTP 503: the service cannot answer right now,
    and ``/health`` reports the same.
    """


class RAGService:
    """Lazily connects to the database and exposes retrieve, answer and browse operations."""

    def __init__(self) -> None:
        """Create the service with nothing loaded; ``ensure_ready`` connects."""
        self._engine = None
        self._embedding = None
        self._load_lock = asyncio.Lock()

    async def ensure_ready(self) -> None:
        """Connect on first use; later calls return at once.

        Requests that arrive together while it connects wait on one
        ``asyncio.Lock``, so only one of them connects. The lock guards
        coroutines on the event loop, not threads: call it from async code.

        Raises:
            StoreUnavailableError: If the embedding client cannot be built or
                the database cannot be reached. The next call tries again.
        """
        if self._engine is None:
            async with self._load_lock:
                if self._engine is None:
                    try:
                        await asyncio.to_thread(self._load)
                    except Exception as exc:
                        raise StoreUnavailableError(f"Database unavailable: {exc}") from exc

    def _load(self) -> None:
        """Build the embedding client and the engine, and check the database answers."""
        logger.info("Loading the embedding model and connecting to Postgres...")
        embedding = load_embedding_model()
        engine = create_db_engine(DATABASE_URL)
        ping(engine)
        self._embedding, self._engine = embedding, engine
        logger.info("Postgres ready.")

    def get_retriever(self, top_k: int) -> PostgresRetriever:
        """Return a retriever for ``top_k`` chunks.

        A retriever only holds references to the engine and the embedding
        client, so building one per request costs nothing.
        """
        if self._engine is None:
            raise RuntimeError("The database is not connected")
        return PostgresRetriever(self._engine, self._embedding, k=top_k)

    async def retrieve(self, query: str, top_k: int) -> list[Chunk]:
        """Retrieve the ``top_k`` chunks for a query without generating an answer.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
        """
        await self.ensure_ready()
        return await asyncio.to_thread(retrieve_chunks, self.get_retriever(top_k), query)

    def choose_model(self, llm: LLMSettings | None) -> ChosenModel:
        """Build the model a request asks for, or the default one.

        This is the one place that picks the default model. Cheap (no network
        call), so the routers call it before anything else and an unknown
        model fails fast.

        Args:
            llm: The request's ``llm`` object, or None for the server's
                default model (``src/models/llm.py:default_llm``).

        Returns:
            The chat client with its catalogue ids.

        Raises:
            UnknownModelError: If ``llm`` names a provider or model that is
                not in the catalogue; ``api/main.py`` maps it to 422.
        """
        if llm is None:
            return default_llm()
        return create_llm(
            llm.provider,
            llm.model,
            llm.api_key.get_secret_value(),
            temperature=llm.temperature,
            max_tokens=llm.max_tokens,
        )

    def stream_answer(
        self,
        query: str,
        top_k: int,
        max_images: int,
        model: ChosenModel,
    ) -> Generator[StreamEvent, None, None]:
        """Retrieve chunks and return the answer as a stream of events.

        Blocking: call it from a worker thread, after ``ensure_ready``.

        Args:
            query: The user's question.
            top_k: How many chunks to retrieve.
            max_images: Most images to send to the model (0 = all).
            model: The model to answer with, from :meth:`choose_model`.

        Returns:
            The generator from ``answer_query_stream``: ``ChunksFound``,
            ``FiguresChosen``, a ``Token`` per answer piece, then ``Finished``.
            Nothing runs until it is iterated.
        """
        return answer_query_stream(self.get_retriever(top_k), query, model, max_images=max_images)

    async def answer(
        self,
        query: str,
        top_k: int,
        max_images: int,
        model: ChosenModel,
    ) -> tuple[str, list[Chunk], list[PromptFigure], Usage]:
        """Retrieve chunks and generate a full answer.

        Consumes every event from :meth:`stream_answer`, so the arguments are
        the same and retrieval and generation stay under a single trace.

        Returns:
            A tuple of ``(answer, chunks, figures, usage)`` where ``chunks``
            are the retrieved chunks, ``figures`` the figures the model saw,
            and ``usage`` the token counts, model, latency and cost estimate.
        """
        await self.ensure_ready()

        def _run() -> tuple[str, list[Chunk], list[PromptFigure], Usage]:
            """Consume the event stream and collect each kind of event."""
            chunks: list[Chunk] = []
            figures: list[PromptFigure] = []
            tokens: list[str] = []
            usage = None
            for event in self.stream_answer(query, top_k, max_images, model):
                match event:
                    case ChunksFound(chunks=found):
                        chunks = found
                    case FiguresChosen(figures=chosen):
                        figures = chosen
                    case Token(text=text):
                        tokens.append(text)
                    case Finished(usage=final):
                        usage = final
            return "".join(tokens), chunks, figures, usage

        return await asyncio.to_thread(_run)

    async def image(self, record_id: str, position: int) -> Path | None:
        """Find one figure of a stored record, for ``/v1/images/{record_id}/{position}``.

        The file path is read from the ``images`` table, never taken from the
        caller, and must lie inside ``IMAGES_DIR``.

        Args:
            record_id: The chunk's record id (a UUID string).
            position: 0-based index into the record's figures.

        Returns:
            The figure's file, or None when the record, the position or the
            file does not exist.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
        """
        await self.ensure_ready()
        stored = await asyncio.to_thread(figure_path, self._engine, record_id, position)
        return figure_file(stored) if stored else None

    async def document_pdf_link(self, document_id: str) -> str | None:
        """Sign a short-lived link to a stored document's PDF, for ``/v1/documents/{document_id}/pdf``.

        Only a document the database holds gets a link, so the name in the
        URL never becomes a bucket key unchecked.

        Args:
            document_id: The document's name, such as ``lm317``.

        Returns:
            The signed link, or None when no such document is stored.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
            StorageNotConfiguredError: If the ``STORAGE_*`` settings are missing.
        """
        await self.ensure_ready()
        if not await asyncio.to_thread(is_stored, self._engine, document_id):
            return None
        return pdf_link(document_id)

    async def documents(self) -> list[DocumentSummary]:
        """List every indexed document with its chunk, figure and table counts.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
        """
        await self.ensure_ready()
        return await asyncio.to_thread(list_documents, self._engine)

    async def document_chunks(self, document_id: str, offset: int, limit: int) -> tuple[list[Chunk], int]:
        """Return one page of a document's chunks, in reading order.

        Args:
            document_id: The document's name, such as ``lm317``.
            offset: Chunks to skip from the start of the document.
            limit: Most chunks to return.

        Returns:
            ``(chunks, total)``: the page and the document's chunk count.
            ``total`` is 0 when no document has that name; an offset past the
            end gives an empty page with the real total.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
        """
        await self.ensure_ready()
        return await asyncio.to_thread(document_chunks, self._engine, document_id, offset, limit)

    async def run_db[T](self, operation: Callable[..., T], *args: object) -> T:
        """Run one blocking database function on this service's engine, off the event loop.

        ``api/limits.py`` reads and updates the usage counts (``src/db/quota.py``)
        through this, so the engine stays owned here.

        Args:
            operation: A function taking the engine first, then ``args``.

        Returns:
            What ``operation`` returns.

        Raises:
            StoreUnavailableError: If the store cannot be loaded.
        """
        await self.ensure_ready()
        return await asyncio.to_thread(operation, self._engine, *args)

    def run_db_quietly(self, operation: Callable[..., object], *args: object) -> None:
        """Run one blocking database function in this thread, logging a failure instead of raising.

        For the bookkeeping after an answer, from a worker thread: the answer
        has already been sent or has already failed, and a lost update only
        moves one asker's count by one question.
        """
        try:
            operation(self._engine, *args)
        except Exception:
            logger.exception("Could not update the usage counts (%s)", getattr(operation, "__name__", operation))
