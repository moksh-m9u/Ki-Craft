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

A chunk also records where it sits in its PDF: one :class:`Region` per
element it was built from, so the site can open the PDF at a cited chunk and
draw a box over it.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Region:
    """One element of a chunk, located on its PDF page.

    The box is given as fractions of the page's width and height, from its
    top-left corner, so it scales to whatever size the page is drawn at.

    Attributes:
        page: The PDF page, counted from 1.
        x0: Left edge, 0 to 1 of the page's width.
        y0: Top edge, 0 to 1 of the page's height.
        x1: Right edge.
        y1: Bottom edge.
        kind: The element's type from ``unstructured`` (``NarrativeText``,
            ``Table``, ``Image``, ...).
        text: The element's own text. Stored, but nothing reads it yet and the
            API leaves it out; it is kept so a citation could later be
            narrowed to the line it came from without re-extracting the PDF.
    """

    page: int
    x0: float
    y0: float
    x1: float
    y1: float
    kind: str
    text: str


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
        regions: Where the chunk's elements sit in the PDF, in reading
            order; a chunk can span two pages. Empty when the parser gave no
            box for any of its elements.
    """

    record_id: str | None
    source: str
    chunk_id: int
    summary: str
    raw_text: str = ""
    tables_html: list[str] = field(default_factory=list)
    image_paths: list[str] = field(default_factory=list)
    regions: list[Region] = field(default_factory=list)
