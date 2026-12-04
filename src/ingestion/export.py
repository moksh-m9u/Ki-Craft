"""Write and read chunk exports: one document's summarised chunks as JSON.

An export (``exports/<source>.json``) is a list with one entry per chunk, holding
the fields of :class:`src.chunk.Chunk` except ``record_id``, which a chunk gets
only when it is stored: ``source``, ``chunk_id``, ``summary``, ``raw_text``,
``tables_html``, ``image_paths`` and ``regions``. An export written before
chunks kept their positions has no ``regions``; it reads as an empty list. Figures are not inside the export;
``image_paths`` names their files under the images folder.

Summarising is the slow, paid step, so the export keeps its result: the
pipeline writes it before storing (``src/ingestion/pipeline.py``), and it can
rebuild the database without summarising again
(``python -m scripts.ingest exports/<source>.json``).
"""

from __future__ import annotations

import json
from dataclasses import asdict, fields
from pathlib import Path

from src.chunk import Chunk, Region
from src.logger import get_logger

logger = get_logger(__name__)

_FIELDS = {field.name for field in fields(Chunk)} - {"record_id"}


def write_export(chunks: list[Chunk], path: str | Path) -> None:
    """Write one document's chunks to ``path`` as an export.

    Args:
        chunks: The document's chunks in reading order, not yet stored.
        path: The export file, ``exports/<source>.json`` in the pipeline.
    """
    entries = [{key: value for key, value in asdict(chunk).items() if key != "record_id"} for chunk in chunks]
    Path(path).write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    logger.info("Exported %d chunks to %s", len(entries), path)


def read_export(path: str | Path) -> list[Chunk]:
    """Read an export back as chunks, checking it is safe to store.

    The document's name is the file name without ``.json``, and every entry
    must carry it.

    Args:
        path: A ``<source>.json`` export, as :func:`write_export` writes it.

    Returns:
        The chunks in reading order, each with ``record_id`` None.

    Raises:
        ValueError: If the export is empty, an entry has other fields or
            another ``source``, a region has other fields, the chunk ids are not 1 to n in order, a
            summary is empty, or a figure file is missing.
    """
    source = Path(path).stem
    entries = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(entries, list) or not entries:
        raise ValueError(f"{source}: the export holds no chunks")
    chunks: list[Chunk] = []
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) not in (_FIELDS, _FIELDS - {"regions"}):
            raise ValueError(f"{source}: an entry does not have exactly the fields {sorted(_FIELDS)}")
        try:
            regions = [Region(**region) for region in entry.get("regions", [])]
        except TypeError as error:
            raise ValueError(f"{source}: chunk {entry.get('chunk_id')} has a malformed region: {error}") from error
        chunks.append(Chunk(record_id=None, **{**entry, "regions": regions}))
    if [chunk.chunk_id for chunk in chunks] != list(range(1, len(chunks) + 1)):
        raise ValueError(f"{source}: chunk ids are not 1..{len(chunks)} in order")
    for chunk in chunks:
        if chunk.source != source:
            raise ValueError(f"{source}: chunk {chunk.chunk_id} belongs to {chunk.source}")
        if not chunk.summary.strip():
            raise ValueError(f"{source}: chunk {chunk.chunk_id} has no summary")
        missing = [figure for figure in chunk.image_paths if not Path(figure).is_file()]
        if missing:
            raise ValueError(f"{source}: chunk {chunk.chunk_id} names missing figure files {missing}")
    return chunks
