"""The project's own chunk type: one stored section of a document.

Every step of the query path passes chunks in this shape: the database reads
build them (``src/db/chunks.py``), retrieval returns them
(``src/retrieval/search.py``), the prompt and the citation check read them
(``src/retrieval/prompt.py``), and the API turns them into response bodies
(``api/responses.py``). Each field is named and typed, so a reader sees what a
chunk holds without knowing which keys a metadata dict happens to carry.

Ingestion uses the same shape: summarising builds chunks without a
``record_id``, the chunk exports in ``exports/`` hold them, and storing gives
each one its id (``src/ingestion/``). LangChain's ``Document`` appears only
in the LangSmith trace, which records chunks in that layout so its UI can
show them.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Chunk:
    """One stored chunk with its original content.

    Attributes:
        record_id: The chunk's primary key in Postgres (a UUID string). Figure
            URLs contain it. None before the chunk is stored (ingestion and
            exports) and in tests.
        source: The document's name, its PDF's file name without ``.pdf``
            (``lm317``).
        chunk_id: Position in the document, counted from 1 at ingestion.
        summary: The vision model's summary; this is the text that was embedded.
        raw_text: The chunk's original text as extracted from the PDF.
        tables_html: The chunk's tables, as HTML.
        image_paths: The chunk's figure files, relative to the repository
            root, in position order. Nothing here reads them.
    """

    record_id: str | None
    source: str
    chunk_id: int
    summary: str
    raw_text: str = ""
    tables_html: list[str] = field(default_factory=list)
    image_paths: list[str] = field(default_factory=list)
