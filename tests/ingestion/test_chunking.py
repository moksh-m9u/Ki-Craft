"""Tests for src/ingestion/chunking.py: chunks keep where their elements sit on the page.

The elements are real unstructured elements with hi_res-style pixel boxes,
chunked by the real ``chunk_by_title``, so no PDF and no model is needed.
"""

from unstructured.documents.coordinates import PixelSpace
from unstructured.documents.elements import CoordinatesMetadata, Image, NarrativeText, Table, Title

from src.chunk import Region
from src.ingestion.chunking import chunk_regions, create_chunks_by_title


def _at(element, page: int, box: tuple[float, float, float, float], size: tuple[int, int] = (2000, 4000)):
    """Place ``element`` on ``page`` with ``box`` (left, top, right, bottom) in pixels of a ``size`` image."""
    left, top, right, bottom = box
    element.metadata.page_number = page
    element.metadata.coordinates = CoordinatesMetadata(
        points=((left, top), (left, bottom), (right, bottom), (right, top)), system=PixelSpace(*size)
    )
    return element


def test_each_element_becomes_a_region_as_fractions_of_its_page():
    elements = [
        _at(Title("4 Device Comparison Table"), 4, (200, 400, 1000, 440)),
        _at(Table("PARAMETER LM317 LM317A"), 4, (200, 500, 1800, 900)),
        _at(NarrativeText("continued on the next page"), 5, (200, 100, 1800, 200)),
    ]
    [chunk] = create_chunks_by_title(elements)
    assert chunk_regions(chunk) == [
        Region(page=4, x0=0.1, y0=0.1, x1=0.5, y1=0.11, kind="Title", text="4 Device Comparison Table"),
        Region(page=4, x0=0.1, y0=0.125, x1=0.9, y1=0.225, kind="Table", text="PARAMETER LM317 LM317A"),
        Region(page=5, x0=0.1, y0=0.025, x1=0.9, y1=0.05, kind="NarrativeText", text="continued on the next page"),
    ]


def test_a_landscape_page_is_divided_by_its_own_size():
    [chunk] = create_chunks_by_title([_at(Image("Figure 3"), 7, (409.3, 289.4, 4093, 2894), size=(4093, 2894))])
    [region] = chunk_regions(chunk)
    assert (region.x0, region.y0, region.x1, region.y1) == (0.1, 0.1, 1.0, 1.0)


def test_a_box_past_the_page_edge_is_kept_on_the_page():
    [chunk] = create_chunks_by_title([_at(NarrativeText("bleeds off the page"), 1, (-20, 3900, 2100, 4100))])
    [region] = chunk_regions(chunk)
    assert (region.x0, region.y0, region.x1, region.y1) == (0.0, 0.975, 1.0, 1.0)


def test_elements_without_a_box_are_left_out():
    """The fast strategy gives no coordinates; such a chunk simply has no regions."""
    no_box = NarrativeText("text from the fast strategy")
    no_box.metadata.page_number = 2
    [chunk] = create_chunks_by_title([no_box])
    assert chunk_regions(chunk) == []
