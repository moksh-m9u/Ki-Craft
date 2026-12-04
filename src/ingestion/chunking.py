"""Title-based chunking of unstructured elements.

Groups the extracted PDF elements into semantic chunks that follow the
document's heading structure, so downstream steps (enrichment, embedding)
operate on coherent units of text. :func:`chunk_regions` then reads, for
each chunk, where on its PDF page every element it was built from sits, so a
cited chunk can be highlighted in the PDF.
"""

from __future__ import annotations

from unstructured.chunking.title import chunk_by_title

from config.settings import (
    CHUNK_COMBINE_UNDER_N_CHARS,
    CHUNK_ISOLATE_TABLES,
    CHUNK_MAX_CHARACTERS,
    CHUNK_NEW_AFTER_N_CHARS,
)
from src.chunk import Region
from src.logger import get_logger

logger = get_logger(__name__)


def create_chunks_by_title(elements: list) -> list:
    """Group elements into chunks, starting a new chunk at each title.

    Args:
        elements: Parsed PDF elements from :func:`partition_document`.

    Returns:
        List of unstructured chunks grouped by document heading.
    """
    logger.info("Chunking by title...")

    chunks = chunk_by_title(
        elements,
        max_characters=CHUNK_MAX_CHARACTERS,
        new_after_n_chars=CHUNK_NEW_AFTER_N_CHARS,
        combine_text_under_n_chars=CHUNK_COMBINE_UNDER_N_CHARS,
        isolate_table=CHUNK_ISOLATE_TABLES,
    )

    logger.info("Created %d chunks", len(chunks))
    return chunks


def chunk_regions(chunk) -> list[Region]:
    """Locate each element of one chunk on its PDF page.

    ``chunk_by_title`` keeps the elements a chunk was built from in
    ``metadata.orig_elements``. hi_res gives each one a page number and the
    corners of its box in pixels of the page image it rendered
    (``metadata.coordinates``, origin at the top-left), together with that
    image's size. Dividing by the size turns the box into fractions of the
    page, which do not depend on the image's resolution.

    Args:
        chunk: An unstructured chunk from :func:`create_chunks_by_title`.

    Returns:
        One region per element, in reading order. Elements without a page or
        a box (the fast strategy gives none) are left out.
    """
    regions: list[Region] = []
    for element in getattr(chunk.metadata, "orig_elements", None) or []:
        page = element.metadata.page_number
        coordinates = element.metadata.coordinates
        if page is None or coordinates is None or not coordinates.points:
            continue
        width, height = coordinates.system.width, coordinates.system.height
        xs = [x for x, _ in coordinates.points]
        ys = [y for _, y in coordinates.points]
        regions.append(
            Region(
                page=page,
                x0=_fraction(min(xs), width),
                y0=_fraction(min(ys), height),
                x1=_fraction(max(xs), width),
                y1=_fraction(max(ys), height),
                kind=type(element).__name__,
                text=element.text,
            )
        )
    return regions


def _fraction(value: float, size: float) -> float:
    """``value`` as a fraction of ``size``, kept on the page and rounded to 4 places."""
    return round(min(max(value / size, 0.0), 1.0), 4)
