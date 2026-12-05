"""Tests for src/ingestion/pipeline.py and export.py: chunks become an export, then stored chunks.

The two functions that run SQL (``is_stored``, ``write_document``) are
replaced by an in-memory database, so no test needs Postgres; their SQL is
checked live (see docs/HISTORY.md, Checkpoint 6)."""

import base64
import json
import uuid

import langsmith
import pytest

from src import figures
from src.chunk import Chunk, Region
from src.ingestion import pipeline
from src.ingestion.export import Export, read_export, write_export
from src.db.store import DocumentInfo
from src.ingestion.pipeline import ParsedChunk, rows_from_chunks, run_complete_ingestion_pipeline, save_figures
from src.ingestion.summarise import ChunkContent

JPEG = b"\xff\xd8\xff\xe0fig"


@pytest.fixture(autouse=True)
def _no_tracing():
    """The pipeline functions are traceable; keep them off the network."""
    langsmith.configure(enabled=False)
    yield
    langsmith.configure(enabled=None)


def _contents() -> list[ChunkContent]:
    """Two chunks' content as ``separate_content_types`` returns it."""
    return [
        ChunkContent("text one"),
        ChunkContent(
            "text two", ["<table/>"],
            [base64.b64encode(JPEG).decode(), base64.b64encode(b"second").decode()],
        ),
    ]


_REGION = Region(page=4, x0=0.1, y0=0.2, x1=0.9, y1=0.3, kind="Table", text="Device Comparison Table")


def _chunks(images_dir) -> list[Chunk]:
    """The two chunks with their figures written to ``images_dir``; the second has a region."""
    parsed = [
        ParsedChunk(content, summary, regions)
        for content, summary, regions in zip(_contents(), ["summary one", "summary two"], [[], [_REGION]])
    ]
    return save_figures("ne555", parsed, images_dir)


def test_save_figures_writes_files_and_builds_chunks(tmp_path):
    images_dir = tmp_path / "images"
    chunks = _chunks(images_dir)
    assert chunks[1] == Chunk(
        record_id=None, source="ne555", chunk_id=2, summary="summary two", raw_text="text two",
        tables_html=["<table/>"],
        image_paths=[str(images_dir / "ne555_c2_img0.jpg"), str(images_dir / "ne555_c2_img1.jpg")],
        regions=[_REGION],
    )
    assert chunks[0].chunk_id == 1 and chunks[0].image_paths == [] and chunks[0].regions == []
    assert (images_dir / "ne555_c2_img0.jpg").read_bytes() == JPEG


def test_save_figures_removes_only_this_documents_stale_files(tmp_path):
    (tmp_path / "ne555_c9_img0.jpg").write_bytes(b"figure of a chunk that no longer exists")
    (tmp_path / "lm555_c1_img0.jpg").write_bytes(b"another document")
    _chunks(tmp_path)
    assert not (tmp_path / "ne555_c9_img0.jpg").exists()
    assert (tmp_path / "lm555_c1_img0.jpg").exists()


def test_stored_paths_keep_the_images_dir_as_given(tmp_path, monkeypatch):
    """A relative images folder gives repo-relative paths, like the shipped figures."""
    monkeypatch.chdir(tmp_path)
    assert _chunks("dbv2/images")[1].image_paths[0] == "dbv2/images/ne555_c2_img0.jpg"


def test_export_round_trip_holds_paths_regions_and_names_not_bytes(tmp_path):
    chunks = _chunks(tmp_path / "img")
    info = DocumentInfo("NE555", "Texas Instruments", None)
    write_export(chunks, tmp_path / "ne555.json", info)
    export = json.loads((tmp_path / "ne555.json").read_text())
    assert export["document"] == {"name": "NE555", "maker": "Texas Instruments", "literature": None}
    entries = export["chunks"]
    assert set(entries[1]) == {"source", "chunk_id", "summary", "raw_text", "tables_html", "image_paths", "regions"}
    assert entries[1]["regions"] == [{"page": 4, "x0": 0.1, "y0": 0.2, "x1": 0.9, "y1": 0.3, "kind": "Table",
                                      "text": "Device Comparison Table"}]
    assert read_export(tmp_path / "ne555.json") == Export(info, chunks)


def test_rows_carry_the_chunks_and_figure_paths(tmp_path):
    chunks = _chunks(tmp_path)
    chunk_rows, image_rows = rows_from_chunks(chunks, [[1.0], [2.0]])
    assert [r["summary"] for r in chunk_rows] == ["summary one", "summary two"]
    assert [r["chunk_id"] for r in chunk_rows] == [1, 2]
    assert [r["embedding"] for r in chunk_rows] == [[1.0], [2.0]]
    assert chunk_rows[1]["tables_html"] == ["<table/>"] and chunk_rows[1]["raw_text"] == "text two"
    assert chunk_rows[0]["regions"] == [] and chunk_rows[1]["regions"] == [
        {"page": 4, "x0": 0.1, "y0": 0.2, "x1": 0.9, "y1": 0.3, "kind": "Table", "text": "Device Comparison Table"}
    ]
    assert all(isinstance(r["id"], uuid.UUID) for r in chunk_rows)
    assert image_rows == [
        {"chunk_id": chunk_rows[1]["id"], "position": 0, "path": chunks[1].image_paths[0]},
        {"chunk_id": chunk_rows[1]["id"], "position": 1, "path": chunks[1].image_paths[1]},
    ]


def test_existing_export_stops_before_any_work(tmp_path, monkeypatch):
    (tmp_path / "ne555.json").write_text("[]")
    monkeypatch.setattr(pipeline, "partition_document", lambda path: pytest.fail("no step should run"))
    with pytest.raises(FileExistsError):
        run_complete_ingestion_pipeline("data/ne555.pdf", export_dir=tmp_path, engine="fake-engine")


def test_stored_document_stops_before_any_paid_work(tmp_path, monkeypatch, database):
    database.documents["ne555"] = {"chunks": [], "images": []}
    monkeypatch.setattr(pipeline, "partition_document", lambda path: pytest.fail("no step should run"))
    with pytest.raises(FileExistsError, match="already holds"):
        run_complete_ingestion_pipeline("data/ne555.pdf", export_dir=tmp_path, engine="fake-engine")


def test_pipeline_writes_figures_and_export_then_stores_it(tmp_path, monkeypatch, database):
    """A PDF is stored through store_export, the same path as an existing export."""
    seen = {}
    monkeypatch.setattr(pipeline, "partition_document", lambda path: ["element"])
    monkeypatch.setattr(pipeline, "create_chunks_by_title", lambda elements: ["chunk one", "chunk two"])
    monkeypatch.setattr(pipeline, "document_context", lambda elements, source: f"{source}: header")
    monkeypatch.setattr(pipeline, "remove_page_decoration", lambda elements: elements)
    contents = iter(_contents())
    monkeypatch.setattr(pipeline, "separate_content_types", lambda chunk: next(contents))
    monkeypatch.setattr(pipeline, "chunk_regions", lambda chunk: [_REGION] if chunk == "chunk two" else [])
    monkeypatch.setattr(
        pipeline, "summarise_chunks",
        lambda contents, document: seen.update(document=document) or ["summary one", "summary two"],
    )
    monkeypatch.setattr(pipeline, "load_embedding_model", _Embedder)

    info = DocumentInfo("NE555", "Texas Instruments", "SLFS022K")
    run_complete_ingestion_pipeline(
        "data/ne555.pdf", images_dir=tmp_path / "img", export_dir=tmp_path / "exports", engine="fake-engine", info=info
    )
    assert seen["document"] == "ne555: header"
    export = read_export(tmp_path / "exports" / "ne555.json")
    assert export.info == database.documents["ne555"]["info"] == info, "the names reach the export and the database"
    exported = export.chunks
    assert [c.summary for c in exported] == ["summary one", "summary two"]
    assert [c.regions for c in exported] == [[], [_REGION]]
    assert [r["summary"] for r in database.documents["ne555"]["chunks"]] == ["summary one", "summary two"]
    assert (tmp_path / "img" / "ne555_c2_img0.jpg").read_bytes() == JPEG


def test_failed_summary_writes_no_figures(tmp_path, monkeypatch, database):
    monkeypatch.setattr(pipeline, "partition_document", lambda path: ["element"])
    monkeypatch.setattr(pipeline, "create_chunks_by_title", lambda elements: ["chunk"])
    monkeypatch.setattr(pipeline, "document_context", lambda elements, source: "")
    monkeypatch.setattr(pipeline, "remove_page_decoration", lambda elements: elements)
    monkeypatch.setattr(pipeline, "separate_content_types", lambda chunk: _contents()[1])
    monkeypatch.setattr(pipeline, "chunk_regions", lambda chunk: [])

    def failing(*args):
        raise RuntimeError("summary model down")

    monkeypatch.setattr(pipeline, "summarise_chunks", failing)
    with pytest.raises(RuntimeError):
        run_complete_ingestion_pipeline(
            "data/ne555.pdf", images_dir=tmp_path / "img", export_dir=tmp_path / "exports", engine="fake-engine"
        )
    assert not (tmp_path / "img").exists() and not (tmp_path / "exports").exists()


class _Embedder:
    """An offline embedder; can be told to fail."""

    def __init__(self, fail: bool = False):
        self.fail = fail
        self.calls = 0

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        self.calls += 1
        if self.fail:
            raise RuntimeError("embedding service down")
        return [[float(len(text)), 1.0, 0.0] for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return [float(len(text)), 1.0, 0.0]


class _Database:
    """An in-memory stand-in for ``is_stored`` and ``write_document``."""

    def __init__(self, monkeypatch):
        self.documents: dict[str, dict] = {}
        monkeypatch.setattr(pipeline, "is_stored", lambda engine, source: source in self.documents)
        monkeypatch.setattr(pipeline, "write_document", self.write)

    def write(self, engine, source, chunk_rows, image_rows, info=DocumentInfo()):
        """Replace the document, as one transaction would."""
        self.documents[source] = {"chunks": chunk_rows, "images": image_rows, "info": info}

    def ids(self, source: str = "ne555") -> list:
        """The stored record ids of one document."""
        return [r["id"] for r in self.documents.get(source, {}).get("chunks", [])]


@pytest.fixture
def database(monkeypatch) -> _Database:
    """An empty in-memory database."""
    return _Database(monkeypatch)


def _put(
    tmp_path, monkeypatch, replace: bool = False, embedder: _Embedder | None = None, info: DocumentInfo = DocumentInfo()
) -> int:
    """Write the two-chunk export (once) and store it with an offline embedder."""
    monkeypatch.setattr(pipeline, "load_embedding_model", lambda: embedder or _Embedder())
    export = tmp_path / "ne555.json"
    if not export.exists():
        write_export(_chunks(tmp_path / "img"), export)
    return pipeline.store_export(export, replace=replace, engine="fake-engine", info=info)


def test_store_export_stores_what_people_call_the_document(tmp_path, monkeypatch, database):
    info = DocumentInfo("NE555", "Texas Instruments", "SLFS022K")
    write_export(_chunks(tmp_path / "img"), tmp_path / "ne555.json", info)
    _put(tmp_path, monkeypatch)
    assert database.documents["ne555"]["info"] == info


def test_given_names_correct_the_export_and_stay_in_it(tmp_path, monkeypatch, database):
    """Names given for an export replace its own and are written back, so a rebuild from exports keeps them."""
    write_export(_chunks(tmp_path / "img"), tmp_path / "ne555.json", DocumentInfo("NE555", None, "SLFS022J"))
    _put(tmp_path, monkeypatch, info=DocumentInfo(maker="Texas Instruments", literature="SLFS022K"))
    expected = DocumentInfo("NE555", "Texas Instruments", "SLFS022K")
    assert database.documents["ne555"]["info"] == expected
    assert read_export(tmp_path / "ne555.json").info == expected


def test_a_refused_export_is_not_rewritten(tmp_path, monkeypatch, database):
    _put(tmp_path, monkeypatch)
    before = (tmp_path / "ne555.json").read_text()
    with pytest.raises(FileExistsError):
        _put(tmp_path, monkeypatch, info=DocumentInfo(name="NE555"))
    assert (tmp_path / "ne555.json").read_text() == before


def test_store_export_adds_its_chunks_without_summarising(tmp_path, monkeypatch, database):
    monkeypatch.setattr(pipeline, "summarise_chunks", lambda *a: pytest.fail("no summarising"))
    embedder = _Embedder()
    assert _put(tmp_path, monkeypatch, embedder=embedder) == 2
    stored = database.documents["ne555"]
    assert [r["summary"] for r in stored["chunks"]] == ["summary one", "summary two"]
    assert [r["embedding"] for r in stored["chunks"]] == [[11.0, 1.0, 0.0], [11.0, 1.0, 0.0]]
    assert [r["path"] for r in stored["images"]] == [str(tmp_path / "img" / f"ne555_c2_img{n}.jpg") for n in (0, 1)]
    assert embedder.calls == 1, "every summary is embedded once"


def test_store_export_refuses_a_document_already_stored(tmp_path, monkeypatch, database):
    _put(tmp_path, monkeypatch)
    before = database.ids()
    embedder = _Embedder()
    with pytest.raises(FileExistsError, match="--replace"):
        _put(tmp_path, monkeypatch, embedder=embedder)
    assert database.ids() == before
    assert embedder.calls == 0, "refused before the embedding call"


def test_replace_swaps_the_chunks_and_keeps_the_figure_files(tmp_path, monkeypatch, database):
    _put(tmp_path, monkeypatch)
    old_ids = set(database.ids())
    _put(tmp_path, monkeypatch, replace=True)
    assert len(database.ids()) == 2
    assert not old_ids & set(database.ids()), "replaced chunks get new record ids"
    assert (tmp_path / "img" / "ne555_c2_img0.jpg").read_bytes() == JPEG


def test_failed_embedding_leaves_the_stored_document_as_it_was(tmp_path, monkeypatch, database):
    """Embedding runs before anything is written."""
    _put(tmp_path, monkeypatch)
    before = database.ids()
    with pytest.raises(RuntimeError, match="embedding service down"):
        _put(tmp_path, monkeypatch, replace=True, embedder=_Embedder(fail=True))
    assert database.ids() == before


@pytest.mark.parametrize(
    "broken, message",
    [
        (lambda e: e[1].update(chunk_id=5), "chunk ids"),
        (lambda e: e[0].update(summary=" "), "no summary"),
        (lambda e: e[1].update(source="lm555"), "belongs to lm555"),
        (lambda e: e[1].update(image_paths=["dbv2/images/missing.jpg"]), "missing figure"),
        (lambda e: e[0].update(images_base64=[]), "exactly the fields"),
        (lambda e: e[0].update(regions=[{"page": 1}]), "malformed region"),
        (lambda e: e[0].pop("regions"), "exactly the fields"),
    ],
)
def test_a_broken_chunk_is_rejected_before_any_change(tmp_path, monkeypatch, database, broken, message):
    write_export(_chunks(tmp_path / "img"), tmp_path / "ne555.json")
    export = json.loads((tmp_path / "ne555.json").read_text())
    broken(export["chunks"])
    (tmp_path / "ne555.json").write_text(json.dumps(export))
    embedder = _Embedder()
    monkeypatch.setattr(pipeline, "load_embedding_model", lambda: embedder)
    with pytest.raises(ValueError, match=message):
        pipeline.store_export(tmp_path / "ne555.json", engine="fake-engine")
    assert embedder.calls == 0
    assert database.documents == {}


def test_export_figures_are_found_from_the_repository_root_wherever_it_runs(tmp_path, monkeypatch):
    """Stored figure paths are repository-relative, so reading an export must not depend on the working directory."""
    monkeypatch.setattr(figures, "_PROJECT_ROOT", tmp_path)
    (tmp_path / "img").mkdir()
    (tmp_path / "img" / "ne555_c1_img0.jpg").write_bytes(JPEG)
    chunk = Chunk(record_id=None, source="ne555", chunk_id=1, summary="A figure.", image_paths=["img/ne555_c1_img0.jpg"])
    write_export([chunk], tmp_path / "ne555.json")
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    assert read_export(tmp_path / "ne555.json").chunks == [chunk]


@pytest.mark.parametrize(
    "export, message",
    [
        ([], "exactly the keys"),
        ({"chunks": []}, "exactly the keys"),
        ({"document": {"name": "NE555"}, "chunks": []}, "document does not have exactly"),
        ({"document": {"name": 555, "maker": None, "literature": None}, "chunks": []}, "text or null"),
        ({"document": {"name": None, "maker": None, "literature": None}, "chunks": []}, "no chunks"),
    ],
)
def test_a_malformed_export_is_rejected(tmp_path, export, message):
    (tmp_path / "ne555.json").write_text(json.dumps(export))
    with pytest.raises(ValueError, match=message):
        read_export(tmp_path / "ne555.json")
