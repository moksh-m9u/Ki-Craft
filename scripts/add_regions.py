"""Add page regions to documents stored before chunks kept them (run once, then deleted).

The six corpus documents were ingested before ``chunks.regions`` existed.
Their summaries and embeddings stay as they are; this script extracts each PDF
again with hi_res, chunks it the same way, and takes only the boxes
(``src/ingestion/chunking.py:chunk_regions``). It writes them to the stored
chunks (``DATABASE_URL_DIRECT``, the ``dev`` branch) and to the document's
export, so the database can still be rebuilt from ``exports/``.

New chunks are matched to stored ones by position. A document is refused
whole if its chunk count differs. Within it, a chunk gets its regions only if
it has as many figures as the stored one and its text is at least
``MIN_SIMILARITY`` alike (OCR varies by a few characters between runs); any
other chunk keeps no regions and is listed. No model is called.

    python -m scripts.add_regions            all documents in exports/
    python -m scripts.add_regions lm317      one document
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, replace
from difflib import SequenceMatcher
from pathlib import Path

from sqlalchemy import bindparam, func, select, update

from config.settings import DATABASE_URL_DIRECT, EXPORTS_DIR
from src.db.connection import create_db_engine
from src.db.schema import chunks, documents, images
from src.ingestion.chunking import chunk_regions, create_chunks_by_title
from src.ingestion.enrich import separate_content_types
from src.ingestion.export import read_export, write_export
from src.ingestion.extract import partition_document, remove_page_decoration
from src.logger import get_logger

logger = get_logger(__name__)

MIN_SIMILARITY = 0.95


def add_regions(engine, source: str) -> list[int]:
    """Extract ``data/<source>.pdf`` again and store its chunks' regions.

    Args:
        engine: The database holding the document.
        source: The document's name.

    Returns:
        The ``chunk_id`` of every chunk left without regions.

    Raises:
        ValueError: If the new extraction has a different number of chunks;
            nothing is written then.
    """
    figure_count = (
        select(func.count()).select_from(images).where(images.c.chunk_id == chunks.c.id).scalar_subquery()
    )
    query = (
        select(chunks.c.id, chunks.c.chunk_id, chunks.c.raw_text, figure_count.label("figures"))
        .join(documents, chunks.c.document_id == documents.c.id)
        .where(documents.c.source == source)
        .order_by(chunks.c.chunk_id)
    )
    with engine.connect() as connection:
        stored = connection.execute(query).all()

    extracted = create_chunks_by_title(remove_page_decoration(partition_document(f"data/{source}.pdf")))
    if len(extracted) != len(stored):
        raise ValueError(f"{source}: {len(extracted)} chunks now against {len(stored)} stored; nothing written")

    located: dict[int, list] = {}
    skipped: list[int] = []
    for row, chunk in zip(stored, extracted):
        content = separate_content_types(chunk)
        similarity = SequenceMatcher(None, content["text"], row.raw_text).ratio()
        if len(content["images"]) != row.figures or similarity < MIN_SIMILARITY:
            logger.warning(
                "%s chunk %d: %d figures against %d, similarity %.3f; left without regions",
                source, row.chunk_id, len(content["images"]), row.figures, similarity,
            )
            skipped.append(row.chunk_id)
            continue
        located[row.chunk_id] = chunk_regions(chunk)

    updates = [
        {"record_id": row.id, "new_regions": [asdict(region) for region in located[row.chunk_id]]}
        for row in stored
        if row.chunk_id in located
    ]
    with engine.begin() as connection:
        connection.execute(
            update(chunks).where(chunks.c.id == bindparam("record_id")).values(regions=bindparam("new_regions")),
            updates,
        )

    export_path = Path(EXPORTS_DIR) / f"{source}.json"
    exported = [replace(chunk, regions=located.get(chunk.chunk_id, [])) for chunk in read_export(export_path)]
    write_export(exported, export_path)
    logger.info("%s: regions for %d of %d chunks", source, len(located), len(stored))
    return skipped


def main() -> None:
    """Add regions to the named documents, or to every document in ``exports/``."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("sources", nargs="*", help="document names; all exports when omitted")
    sources = parser.parse_args().sources or sorted(path.stem for path in Path(EXPORTS_DIR).glob("*.json"))
    engine = create_db_engine(DATABASE_URL_DIRECT, "DATABASE_URL_DIRECT")
    for source in sources:
        skipped = add_regions(engine, source)
        print(f"{source}: done; left without regions: {skipped or 'none'}")


if __name__ == "__main__":
    main()
