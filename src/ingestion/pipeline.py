"""Run the PDF-to-Postgres pipeline, and store chunk exports.

Ingestion passes chunks in one shape, :class:`src.chunk.Chunk`, from the
summaries to the database:

    PDF -> elements -> unstructured chunks -> each chunk's text, tables, figures, regions
        -> summaries -> Chunk objects (figure files written) -> exports/<source>.json (with its name, maker, literature)
        -> embed the summaries -> chunks and images rows

:func:`run_complete_ingestion_pipeline` turns one PDF into an export (written
by ``src/ingestion/export.py``) and hands it to :func:`store_export`, which is
the one way new chunks reach the database. An export already on disk is
stored the same way, so the database can be rebuilt without summarising.

The figure bytes stay files on disk (``IMAGES_DIR``); the export and the
database hold their paths.
"""

from __future__ import annotations

import base64
import uuid
from dataclasses import asdict, dataclass
from dataclasses import replace as replace_fields
from pathlib import Path

from langsmith import traceable
from sqlalchemy import Engine

from config.settings import (
    DATABASE_URL_DIRECT,
    IMAGES_DIR,
    EXPORTS_DIR,
)
from src.chunk import Chunk, Region
from src.db.connection import create_db_engine
from src.db.store import DocumentInfo, is_stored, write_document
from src.models.embed import load_embedding_model
from src.ingestion.chunking import chunk_regions, create_chunks_by_title
from src.ingestion.summarise import ChunkContent, separate_content_types, summarise_chunks
from src.ingestion.export import read_export, write_export
from src.ingestion.extract import document_context, partition_document, remove_page_decoration
from src.logger import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True)
class ParsedChunk:
    """One chunk after summarising, before its figures are written to files.

    Attributes:
        content: Its text, tables and base64 figures.
        summary: Its summary.
        regions: Where its elements sit on the PDF pages.
    """

    content: ChunkContent
    summary: str
    regions: list[Region]


def save_figures(source: str, parsed: list[ParsedChunk], images_dir: str | Path) -> list[Chunk]:
    """Write each chunk's figures to files and build the document's chunks.

    Figure ``n`` of chunk ``c`` goes to ``<images_dir>/<source>_c<c>_img<n>.jpg``,
    and its path, as ``images_dir`` was given, goes into ``image_paths``.
    Files of an earlier run of the same document that this run does not
    write are deleted, so the folder holds exactly the figures the export names.

    Args:
        source: The document's name, used in the figure file names.
        parsed: Every chunk's content, summary and regions, in reading order.
        images_dir: Folder the figure files are written to.

    Returns:
        The chunks, numbered from 1, each with ``record_id`` None.
    """
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)
    old_files = set(images_dir.glob(f"{source}_c*_img*.jpg"))
    chunks: list[Chunk] = []
    for chunk_id, part in enumerate(parsed, start=1):
        paths = []
        for position, b64 in enumerate(part.content.images):
            path = images_dir / f"{source}_c{chunk_id}_img{position}.jpg"
            path.write_bytes(base64.b64decode(b64))
            paths.append(path)
        chunks.append(
            Chunk(
                record_id=None,
                source=source,
                chunk_id=chunk_id,
                summary=part.summary,
                raw_text=part.content.text,
                tables_html=list(part.content.tables),
                image_paths=[str(path) for path in paths],
                regions=part.regions,
            )
        )
    written = {Path(path) for chunk in chunks for path in chunk.image_paths}
    for stale in old_files - written:
        stale.unlink()
    return chunks


def rows_from_chunks(chunks: list[Chunk], vectors: list[list[float]]) -> tuple[list[dict], list[dict]]:
    """Build the ``chunks`` and ``images`` rows for a document's chunks.

    Every chunk gets a new random record id; the caller adds ``document_id``.

    Args:
        chunks: The chunks from an export, in reading order.
        vectors: One embedding per chunk, in the same order.

    Returns:
        ``(chunk_rows, image_rows)``, ready to insert.
    """
    chunk_rows: list[dict] = []
    image_rows: list[dict] = []
    for chunk, vector in zip(chunks, vectors, strict=True):
        record_id = uuid.uuid4()
        chunk_rows.append(
            {
                "id": record_id,
                "chunk_id": chunk.chunk_id,
                "raw_text": chunk.raw_text,
                "tables_html": chunk.tables_html,
                "summary": chunk.summary,
                "embedding": vector,
                "regions": [asdict(region) for region in chunk.regions],
            }
        )
        image_rows.extend(
            {"chunk_id": record_id, "position": position, "path": path}
            for position, path in enumerate(chunk.image_paths)
        )
    return chunk_rows, image_rows


@traceable(run_type="chain", name="StoreExport")
def store_export(
    export_path: str | Path, replace: bool = False, engine: Engine | None = None, info: DocumentInfo = DocumentInfo()
) -> int:
    """Add one chunk export to the database: embed its summaries and write its rows.

    The document's name (``source``) is the export's file name without
    ``.json``. The export is checked and every summary is embedded (the
    network call) before anything is written, then the old document is
    replaced in one transaction, so a failure leaves the stored document as
    it was. Figure files are not touched: the export names files already on disk.

    What people call the document comes from the export. Fields given in
    ``info`` replace the export's, and are written back into the export once
    the document is stored, so a later rebuild from ``exports/`` keeps them.

    Args:
        export_path: A ``<source>.json`` export, as ``write_export`` writes it.
        replace: Replace the document if the database already holds it. Its
            chunks get new record ids, so its old figure URLs return 404.
        engine: The database to write to; ``DATABASE_URL_DIRECT`` when omitted.
        info: Corrections to the export's name, maker and literature number;
            fields left None keep the export's value. A field that is None in
            both keeps what the database already holds.

    Returns:
        The number of chunks stored.

    Raises:
        ValueError: If the export is broken (see ``read_export``); nothing is changed.
        FileExistsError: If the database already holds ``source`` and
            ``replace`` is false; nothing is changed.
    """
    source = Path(export_path).stem
    export = read_export(export_path)
    chunks = export.chunks
    merged = replace_fields(export.info, **info.given())

    engine = engine or create_db_engine(DATABASE_URL_DIRECT, "DATABASE_URL_DIRECT")
    if is_stored(engine, source) and not replace:
        raise FileExistsError(f"the database already holds {source}; pass --replace to replace it")

    vectors = load_embedding_model().embed_documents([chunk.summary for chunk in chunks])
    chunk_rows, image_rows = rows_from_chunks(chunks, vectors)
    write_document(engine, source, chunk_rows, image_rows, merged)
    if merged != export.info:
        write_export(chunks, export_path, merged)
    logger.info("Stored %d chunks and %d figures from %s", len(chunk_rows), len(image_rows), export_path)
    return len(chunk_rows)


@traceable(run_type="chain", name="FullIngestionPipeline")
def run_complete_ingestion_pipeline(
    pdf_path: str | Path,
    images_dir: str | Path = IMAGES_DIR,
    export_dir: str | Path = EXPORTS_DIR,
    engine: Engine | None = None,
    info: DocumentInfo = DocumentInfo(),
) -> int:
    """Ingest one PDF: partition, drop page decoration, chunk, summarise, export, store.

    The document's name (``source``) is the PDF file name without its suffix.
    Both refusals come before any paid work. Figure files are written only
    once every summary has succeeded, then the export, which
    :func:`store_export` stores. If storing fails, the export stays on disk,
    so the slow summaries are not lost: store it with
    ``python -m scripts.ingest exports/<source>.json``.

    Args:
        pdf_path: The PDF to ingest.
        images_dir: Folder the figure files are written to.
        export_dir: Folder the chunk export ``<source>.json`` is written to.
        engine: The database to write to; ``DATABASE_URL_DIRECT`` when omitted.
        info: The document's name, maker and literature number, written into the export and stored.

    Returns:
        The number of chunks stored.

    Raises:
        FileExistsError: If ``<export_dir>/<source>.json`` already exists, which
            means the document was ingested before, or the database already
            holds ``source``.
        SummaryError: If a chunk's summary fails; nothing is written then.
    """
    source = Path(pdf_path).stem
    export_path = Path(export_dir) / f"{source}.json"
    if export_path.exists():
        raise FileExistsError(f"{export_path} exists; {source} looks ingested already")
    engine = engine or create_db_engine(DATABASE_URL_DIRECT, "DATABASE_URL_DIRECT")
    if is_stored(engine, source):
        raise FileExistsError(f"the database already holds {source}")

    elements = partition_document(pdf_path)
    document = document_context(elements, source)
    unstructured_chunks = create_chunks_by_title(remove_page_decoration(elements))
    contents = [separate_content_types(chunk) for chunk in unstructured_chunks]
    # Regions are read before the slow summaries, so a parsing problem fails first.
    regions = [chunk_regions(chunk) for chunk in unstructured_chunks]
    summaries = summarise_chunks(contents, document)
    parsed = [ParsedChunk(*parts) for parts in zip(contents, summaries, regions, strict=True)]
    chunks = save_figures(source, parsed, images_dir)
    export_path.parent.mkdir(parents=True, exist_ok=True)
    write_export(chunks, export_path, info)
    return store_export(export_path, engine=engine)
