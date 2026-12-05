"""Write and read chunk exports: one document's summarised chunks, and what people call it, as JSON.

An export (``exports/<source>.json``) is an object with two keys:

* ``document``: what people call the document, ``name``, ``maker`` and
  ``literature`` (:class:`src.db.store.DocumentInfo`), each null when unknown;
* ``chunks``: one entry per chunk, holding the fields of
  :class:`src.chunk.Chunk` except ``record_id``, which a chunk gets only when
  it is stored: ``source``, ``chunk_id``, ``summary``, ``raw_text``,
  ``tables_html``, ``image_paths`` and ``regions``.

Figures are not inside the export; ``image_paths`` names their files under the
images folder. Everything the database holds about a document, apart from its
embeddings and record ids, is in its export, so the database can be rebuilt
from ``exports/`` alone.

Summarising is the slow, paid step, so the export keeps its result: the
pipeline writes it before storing (``src/ingestion/pipeline.py``), and it can
rebuild the database without summarising again
(``python -m scripts.ingest exports/<source>.json``).
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, fields
from pathlib import Path

from src.chunk import Chunk, Region
from src.db.store import DocumentInfo
from src.figures import stored_path_file
from src.logger import get_logger

logger = get_logger(__name__)

_FIELDS = {field.name for field in fields(Chunk)} - {"record_id"}
_INFO_FIELDS = {field.name for field in fields(DocumentInfo)}


@dataclass(frozen=True)
class Export:
    """One document as its export holds it.

    Attributes:
        info: What people call the document; fields are None when unknown.
        chunks: Its chunks in reading order, each with ``record_id`` None.
    """

    info: DocumentInfo
    chunks: list[Chunk]


def write_export(chunks: list[Chunk], path: str | Path, info: DocumentInfo = DocumentInfo()) -> None:
    """Write one document's chunks, and what people call it, to ``path`` as an export.

    Args:
        chunks: The document's chunks in reading order, not yet stored.
        path: The export file, ``exports/<source>.json`` in the pipeline.
        info: The document's name, maker and literature number; unknown fields are written as null.
    """
    entries = [{key: value for key, value in asdict(chunk).items() if key != "record_id"} for chunk in chunks]
    export = {"document": asdict(info), "chunks": entries}
    Path(path).write_text(json.dumps(export, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    logger.info("Exported %d chunks to %s", len(entries), path)


def read_export(path: str | Path) -> Export:
    """Read an export back, checking it is safe to store.

    The document's name is the file name without ``.json``, and every chunk
    must carry it.

    Args:
        path: A ``<source>.json`` export, as :func:`write_export` writes it.

    Returns:
        The document's info and its chunks in reading order.

    Raises:
        ValueError: If the export is not an object with exactly ``document``
            and ``chunks``, ``document`` has other fields or a value that is
            not text or null, there are no chunks, a chunk has other fields or
            another ``source``, a region has other fields, the chunk ids are
            not 1 to n in order, a summary is empty, or a figure file is missing.
    """
    source = Path(path).stem
    export = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(export, dict) or set(export) != {"document", "chunks"}:
        raise ValueError(f"{source}: the export is not an object with exactly the keys document and chunks")
    document = export["document"]
    if not isinstance(document, dict) or set(document) != _INFO_FIELDS:
        raise ValueError(f"{source}: document does not have exactly the fields {sorted(_INFO_FIELDS)}")
    if not all(value is None or isinstance(value, str) for value in document.values()):
        raise ValueError(f"{source}: document's fields must be text or null")
    entries = export["chunks"]
    if not isinstance(entries, list) or not entries:
        raise ValueError(f"{source}: the export holds no chunks")
    chunks: list[Chunk] = []
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != _FIELDS:
            raise ValueError(f"{source}: an entry does not have exactly the fields {sorted(_FIELDS)}")
        try:
            regions = [Region(**region) for region in entry["regions"]]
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
        missing = [figure for figure in chunk.image_paths if not stored_path_file(figure).is_file()]
        if missing:
            raise ValueError(f"{source}: chunk {chunk.chunk_id} names missing figure files {missing}")
    return Export(DocumentInfo(**document), chunks)
