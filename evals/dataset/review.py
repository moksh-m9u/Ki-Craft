"""Review page for the evaluation golden set (``evals/dataset/golden_set.json``).

A local Streamlit tool for the owner to check each drafted question against
its sources and mark it reviewed. For one question at a time it shows the
editable question, expected answer, key facts, pages and notes; the PDF pages
the answer should be on, rendered from ``data/<document>.pdf``; and the stored
chunks the question points to, read from Postgres (``DATABASE_URL``, the
``dev`` branch) with their text, tables, figures and summary. The API does not
serve stored chunks, so this page reads them directly.
Saving writes the question back to the selected dataset in its committed
layout. Expanded evidence shows the local export and its PDF locators.

A selection question compares parts across several documents, so it shows the
pages and chunks of each document in its ``sources``. Its text can be edited
here; its sources are edited in the JSON file.

Run from the repository root (``PYTHONPATH=.`` lets Streamlit import the
project's own modules, since it only puts this file's folder on the path):
    PYTHONPATH=. streamlit run evals/dataset/review.py
    PYTHONPATH=. streamlit run evals/dataset/review.py -- --dataset evals/dataset/golden_set_expanded.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import pypdfium2
import streamlit as st
from PIL import Image
from sqlalchemy import Engine
from sqlalchemy.exc import SQLAlchemyError

from config.settings import DATABASE_URL
from evals.dataset import GOLDEN_SET
from src.chunk import Chunk
from src.db.browse import document_chunks as stored_chunks
from src.db.connection import create_db_engine
from src.figures import figure_file
from src.ingestion.export import read_export

ROOT = Path(__file__).resolve().parents[2]
PDF_DIR = ROOT / "data"


TYPES = ["text", "table", "figure", "not_stated", "selection", "off_topic"]


def load_golden(dataset: Path) -> dict[str, Any]:
    """Read the golden set from disk; read on every run so hand edits show up."""
    return json.loads(dataset.read_text(encoding="utf-8"))


def save_golden(dataset: Path, data: dict[str, Any]) -> None:
    """Write the golden set back in the committed layout (2-space indent, UTF-8, final newline)."""
    dataset.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


@st.cache_data(show_spinner=False)
def pdf_page_count(document: str) -> int:
    """Number of pages in ``data/<document>.pdf``."""
    return len(pypdfium2.PdfDocument(PDF_DIR / f"{document}.pdf"))


@st.cache_data(show_spinner="Rendering the PDF page...")
def render_pdf_page(document: str, page: int) -> Image.Image:
    """Render one 1-based page of ``data/<document>.pdf`` as an image at twice the PDF's size."""
    pdf = pypdfium2.PdfDocument(PDF_DIR / f"{document}.pdf")
    return pdf[page - 1].render(scale=2).to_pil()


@st.cache_resource
def database() -> Engine:
    """One connection pool for the page's whole session."""
    return create_db_engine(DATABASE_URL)


@st.cache_data(show_spinner="Loading the document's chunks from Postgres...", ttl=300)
def document_chunks(document: str) -> dict[int, Chunk]:
    """Every stored chunk of a document, keyed by ``chunk_id``.

    Raises:
        SQLAlchemyError: If the database cannot be reached.
    """
    return {chunk.chunk_id: chunk for chunk in stored_chunks(database(), document)}


@st.cache_data(show_spinner=False)
def exported_chunks(document: str) -> dict[int, Chunk]:
    """Read local exported chunks by position for expanded dataset evidence."""
    export = read_export(ROOT / "exports" / f"{document}.json")
    return {chunk.chunk_id: chunk for chunk in export.chunks}


def parse_ints(text: str) -> list[int]:
    """Turn ``"1, 13"`` into ``[1, 13]``.

    Raises:
        ValueError: If a comma-separated part is not a whole number.
    """
    return [int(part) for part in text.replace(" ", "").split(",") if part]


def apply_edits(question: dict[str, Any], chunks: dict[int, Chunk] | None) -> list[str]:
    """Copy the form's values for ``question`` from session state into it.

    The record ids are looked up from the chunk ids, so the two lists cannot
    drift apart. Returns the problems found; when there are any, the question
    is left unchanged.
    """
    key = question["id"]
    if "sources" in question or "evidence" in question:
        _apply_text_edits(question)
        return []
    problems: list[str] = []
    try:
        pages = parse_ints(st.session_state[f"{key}-pages"])
        chunk_ids = parse_ints(st.session_state[f"{key}-chunks"])
    except ValueError:
        return ["Pages and chunk ids must be whole numbers separated by commas."]
    page_count = pdf_page_count(question["document"])
    if not pages or any(not 1 <= p <= page_count for p in pages):
        problems.append(f"Pages must be between 1 and {page_count}.")
    if not chunk_ids:
        problems.append("List at least one relevant chunk id.")
    if chunks is None and chunk_ids != question["relevant_chunk_ids"]:
        problems.append("The database is not reachable, so chunk ids cannot be changed now.")
    elif chunks is not None and (missing := [c for c in chunk_ids if c not in chunks]):
        problems.append(f"{question['document']} has no chunk {missing}.")
    if problems:
        return problems

    question["type"] = st.session_state[f"{key}-type"]
    _apply_text_edits(question)
    question["pages"] = pages
    if chunks is not None:
        question["relevant_record_ids"] = [chunks[c].record_id for c in chunk_ids]
    question["relevant_chunk_ids"] = chunk_ids
    return []


def _apply_text_edits(question: dict[str, Any]) -> None:
    """Copy the question, expected answer, key facts and notes from the form into ``question``."""
    key = question["id"]
    question["question"] = st.session_state[f"{key}-question"].strip()
    question["expected_answer"] = st.session_state[f"{key}-answer"].strip()
    question["key_facts"] = [f.strip() for f in st.session_state[f"{key}-facts"].splitlines() if f.strip()]
    question["notes"] = st.session_state[f"{key}-notes"].strip() or None


def render_chunk(chunk: Chunk) -> None:
    """Show one stored chunk: its original text, tables, figures and summary."""
    tabs = st.tabs(["Text", f"Tables ({len(chunk.tables_html)})", f"Figures ({len(chunk.image_paths)})", "Summary"])
    with tabs[0]:
        st.text(chunk.raw_text or "(no text)")
    with tabs[1]:
        for table in chunk.tables_html:
            st.html(table)
        if not chunk.tables_html:
            st.caption("No tables.")
    with tabs[2]:
        for path in chunk.image_paths:
            if file := figure_file(path):
                st.image(str(file))
            else:
                st.caption(f"Missing figure file: {path}")
        if not chunk.image_paths:
            st.caption("No figures.")
    with tabs[3]:
        st.write(chunk.summary)


def select_question(questions: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Draw the sidebar filters and picker; return the chosen question, or None when none match."""
    st.sidebar.title("Golden set review")
    reviewed = sum(q["reviewed"] for q in questions)
    st.sidebar.progress(reviewed / len(questions), text=f"{reviewed} of {len(questions)} reviewed")

    documents = sorted({q["document"] for q in questions})
    chosen_docs = st.sidebar.multiselect("Documents", documents, default=documents)
    chosen_types = st.sidebar.multiselect("Types", TYPES, default=TYPES)
    status = st.sidebar.radio("Status", ["Unreviewed", "Reviewed", "All"], horizontal=True)
    shown = [
        q for q in questions
        if q["document"] in chosen_docs and q["type"] in chosen_types
        and (status == "All" or q["reviewed"] == (status == "Reviewed"))
    ]
    if not shown:
        st.sidebar.info("No questions match these filters.")
        return None

    ids = [q["id"] for q in shown]
    if st.session_state.get("current_id") not in ids:
        st.session_state["current_id"] = ids[0]

    def step(offset: int) -> None:
        """Move the picker ``offset`` places, wrapping at either end."""
        position = ids.index(st.session_state["current_id"])
        st.session_state["current_id"] = ids[(position + offset) % len(ids)]

    left, right = st.sidebar.columns(2)
    left.button("Previous", on_click=step, args=(-1,), width="stretch")
    right.button("Next", on_click=step, args=(1,), width="stretch")
    st.sidebar.radio(
        "Question",
        ids,
        key="current_id",
        format_func=lambda i: f"{'[x]' if next(q for q in shown if q['id'] == i)['reviewed'] else '[ ]'} {i}",
    )
    return next(q for q in shown if q["id"] == st.session_state["current_id"])


def render_form(question: dict[str, Any]) -> None:
    """Draw the editable fields for ``question``; each widget is keyed by the question id."""
    key = question["id"]
    if "sources" not in question and "evidence" not in question:
        edit_types = TYPES[:4]
        st.selectbox("Type", edit_types, index=edit_types.index(question["type"]), key=f"{key}-type")
    st.text_area("Question", question["question"], key=f"{key}-question", height=80)
    st.text_area("Expected answer", question["expected_answer"], key=f"{key}-answer", height=140)
    st.text_area(
        "Key facts (one per line; empty for not_stated)",
        "\n".join(question["key_facts"]),
        key=f"{key}-facts",
        height=110,
    )
    if "evidence" in question:
        st.caption("Edit evidence locators and case labels in the dataset JSON.")
    elif "sources" in question:
        st.caption("Sources: " + "; ".join(f"{s['document']} chunks {s['chunk_ids']}" for s in question["sources"]) + " (edit in golden_set.json).")
    else:
        pages_col, chunks_col = st.columns(2)
        pages_col.text_input("PDF pages", ", ".join(map(str, question["pages"])), key=f"{key}-pages")
        chunks_col.text_input("Relevant chunk ids (best first)", ", ".join(map(str, question["relevant_chunk_ids"])), key=f"{key}-chunks")
    st.text_area("Notes", question["notes"] or "", key=f"{key}-notes", height=90)


def main() -> None:
    """Run one pass of the review page."""
    parser = argparse.ArgumentParser(description="Review a golden-set JSON file.")
    parser.add_argument("--dataset", type=Path, default=GOLDEN_SET)
    dataset = parser.parse_args().dataset
    st.set_page_config(page_title="Golden Set Review", layout="wide")
    data = load_golden(dataset)
    questions = data["questions"]
    question = select_question(questions)
    if question is None:
        return

    expanded = "evidence" in question
    if expanded:
        sources = question["evidence"]
    else:
        sources = question.get("sources") or [
            {"document": question["document"], "pages": question["pages"], "chunk_ids": question["relevant_chunk_ids"]}
        ]
    try:
        reader = exported_chunks if expanded else document_chunks
        loaded = {document: reader(document) for document in {source["document"] for source in sources}}
    except SQLAlchemyError as exc:
        loaded = None
        st.warning(f"Could not read chunks from Postgres ({type(exc).__name__}). Check DATABASE_URL in .env.")
    chunks = loaded.get(question["document"]) if loaded else None

    status = "reviewed" if question["reviewed"] else "not reviewed"
    st.subheader(f"{question['id']} · {question['document']} · {question['type']} · {status}")
    if expanded:
        st.caption(question["case"].replace("_", " "))

    form_col, evidence_col = st.columns([2, 3], gap="large")
    with form_col:
        render_form(question)
        save_col, approve_col, reopen_col = st.columns(3)
        save = save_col.button("Save", width="stretch")
        approve = approve_col.button("Approve", type="primary", width="stretch", help="Save the edits and mark the question reviewed.")
        reopen = reopen_col.button("Reopen", width="stretch", disabled=not question["reviewed"], help="Save the edits and mark the question not reviewed.")
        if save or approve or reopen:
            problems = apply_edits(question, chunks)
            if problems:
                for problem in problems:
                    st.error(problem)
            else:
                if approve:
                    question["reviewed"] = True
                if reopen:
                    question["reviewed"] = False
                save_golden(dataset, data)
                st.toast(f"Saved {question['id']}.")
                st.rerun()

    with evidence_col:
        if not sources:
            st.info("This question is outside the source documents.")
            return
        page_tab, chunk_tab = st.tabs(["PDF pages", "Exported chunks" if expanded else "Stored chunks"])
        for source in sources:
            document = source["document"]
            with page_tab:
                if source.get("locator"):
                    st.caption(source["locator"])
                for page in source["pages"]:
                    st.caption(f"data/{document}.pdf, page {page}")
                    st.image(render_pdf_page(document, page), width="stretch")
            with chunk_tab:
                if source.get("ingestion_gap"):
                    st.info("The PDF evidence is missing from these exported chunks.")
                for path in source.get("figure_paths", []):
                    st.caption(f"Expected figure: {Path(path).name}")
                if loaded is None:
                    st.info("The chunks appear here once the database is reachable.")
                    continue
                for chunk_id in source["chunk_ids"]:
                    st.markdown(f"**{document}, chunk {chunk_id}**")
                    if chunk_id in loaded[document]:
                        with st.container(height=520, border=True):
                            render_chunk(loaded[document][chunk_id])
                    else:
                        st.error(f"{document} has no chunk {chunk_id}.")


main()
