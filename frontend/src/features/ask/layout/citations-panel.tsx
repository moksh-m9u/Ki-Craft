/**
 * The Citations pane on the Ask page: where each cited passage sits in its original PDF.
 *
 * It never lists what retrieval found. As soon as retrieval answers, the PDFs of the retrieved
 * documents start downloading (``pdf-store.ts``) and the document most of the passages come
 * from opens, so the page is ready while the model writes. When the answer arrives, its
 * citations become a row of cards under the PDF; the first is selected and the PDF glides to
 * it and highlights it. A passage cited both as text (C2) and through its figure (IMG1) is one
 * card. The Text view shows the selected passage's original text and tables instead.
 */

"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { documentName, useDocuments } from "@/lib/documents";
import type { Answer, Retrieval } from "@/lib/rag/types";
import { ChunkContent } from "@/features/evidence/chunk-content";
import { loadPdf } from "@/features/evidence/pdf-store";
import { bodyRegions, focusOf } from "@/features/evidence/regions";

type View = "pdf" | "text";
/** The citation in focus (``C2`` or ``IMG1``) and whether it is shown on its PDF page or as text. */
export type CitationSelection = { label?: string; view: View };

type Chunk = Retrieval["chunks"][number];
/** One cited passage: every label the answer used for it (``C2``, then ``IMG1`` for its figure), and the chunk. */
type Cited = { label: string; labels: string[]; chunk: Chunk };

// pdf.js is large and runs only in the browser, so it loads the first time a PDF is shown.
const PdfViewer = dynamic(() => import("@/features/evidence/pdf-viewer").then((module) => module.PdfViewer), {
  ssr: false,
  loading: () => <div className="pdf-skeleton" aria-label="Opening the PDF" />,
});

type Props = {
  result: Retrieval | null;
  answer: Answer | null;
  /** Retrieve-only questions have no answer, so every retrieved passage counts as a citation. */
  retrieveOnly: boolean;
  waiting: boolean;
  selected: CitationSelection;
  onSelect: (selection: CitationSelection) => void;
  actions: ReactNode;
};

/** The documents of the retrieved passages, the one most of them come from first. */
function documentsByPassages(result: Retrieval | null): string[] {
  const counts = new Map<string, number>();
  for (const { source } of result?.chunks ?? []) counts.set(source, (counts.get(source) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([source]) => source);
}

/**
 * The answer's cited passages in the order it first cites them, one per chunk: a figure citation
 * points at its chunk, and joins that chunk's text citation when the answer cites both.
 */
function citations(result: Retrieval | null, answer: Answer | null, retrieveOnly: boolean): Cited[] {
  const chunks = result?.chunks ?? [];
  if (retrieveOnly) return chunks.map((chunk) => ({ label: chunk.label, labels: [chunk.label], chunk }));
  if (!answer) return [];
  const byId = new Map(chunks.map((chunk) => [chunk.chunk_id, chunk]));
  const figures = new Map(answer.figures.map((figure) => [figure.label, figure.chunk_id]));
  const cited = new Map<number, Cited>();
  const cite = (id: number | undefined, label: string): void => {
    const chunk = byId.get(id ?? -1);
    if (!chunk) return;
    const known = cited.get(chunk.chunk_id);
    if (known) known.labels.push(label);
    else cited.set(chunk.chunk_id, { label, labels: [label], chunk });
  };
  for (const id of answer.citations.chunks) cite(id, byId.get(id)?.label ?? "");
  for (const label of answer.citations.figures) cite(figures.get(label), label);
  return [...cited.values()];
}

/** The page most of a passage is on, as the PDF shows it; ``null`` when its place is unknown. */
function mainPage(chunk: Chunk): number | null {
  return focusOf(bodyRegions(chunk.regions))?.main.startPage ?? null;
}

/** The first words of a passage, on one line, for its card. */
function snippet(chunk: Chunk): string {
  return chunk.raw_text.replace(/\s+/g, " ").trim().slice(0, 160);
}

/** Show each cited passage on its PDF page, or as its original text. */
export function CitationsPanel({ result, answer, retrieveOnly, waiting, selected, onSelect, actions }: Props) {
  const documents = useMemo(() => documentsByPassages(result), [result]);
  const indexed = useDocuments();
  /** The name printed on a document, from the API's list. */
  const nameOf = (id: string): string => documentName(indexed?.find((document) => document.id === id), id);
  const cited = useMemo(() => citations(result, answer, retrieveOnly), [result, answer, retrieveOnly]);
  // The chat may select any of a passage's labels, such as IMG1 for a figure of C2.
  const index = Math.max(0, cited.findIndex((item) => item.labels.includes(selected.label ?? "")));
  const current = cited[index];
  const source = current?.chunk.source ?? documents[0];
  // A new target for every selection, even a click on the card already selected, so the PDF pans back to it.
  const target = useMemo(
    () => (current?.chunk.regions.length ? { key: current.label, regions: current.chunk.regions } : undefined),
    [current, selected],
  );
  const placeKnown = !current || current.chunk.regions.length > 0;
  const view: View = placeKnown ? selected.view : "text";
  const answered = Boolean(answer) || retrieveOnly;
  const rail = useRef<HTMLDivElement>(null);

  // Start every retrieved document's download while the model is still writing.
  useEffect(() => {
    for (const document of documents) loadPdf(document).catch(() => undefined);
  }, [documents]);

  // Keep the selected card in sight when the previous and next buttons move past the row's edge.
  useEffect(() => {
    const row = rail.current;
    const card = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !card) return;
    const left = card.offsetLeft;
    if (left < row.scrollLeft || left + card.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: left - 12, behavior: "smooth" });
    }
  }, [current?.label]);

  function select(label: string | undefined, next: View = selected.view): void {
    onSelect({ label, view: next });
  }

  return (
    <aside className="citations-panel" id="citations-panel" aria-labelledby="citations-title">
      <header className="citations-header">
        <div className="citations-title">
          <h2 id="citations-title" tabIndex={-1}>Citations</h2>
          {cited.length > 0 && <span className="citations-count">{cited.length}</span>}
        </div>
        <div className="citations-tools">
          {source && (
            <div className="view-switch" role="group" aria-label="Citation view">
              <button
                type="button"
                aria-pressed={view === "pdf"}
                disabled={!placeKnown}
                onClick={() => select(current?.label, "pdf")}
              >
                PDF
              </button>
              <button
                type="button"
                aria-pressed={view === "text"}
                disabled={!current}
                onClick={() => select(current?.label, "text")}
              >
                Text
              </button>
            </div>
          )}
          {actions}
        </div>
      </header>

      <div className="citations-stage">
        {!source ? (
          <div className="citations-empty">
            <p className="citations-empty-title">{waiting ? "Searching the datasheets…" : "No citations yet"}</p>
            {!waiting && <p>Ask a question and each passage the answer cites opens here, highlighted on its original PDF page.</p>}
          </div>
        ) : answered && !cited.length ? (
          <div className="citations-empty">
            <p className="citations-empty-title">Nothing cited</p>
            <p>The answer cites no passage from the datasheets.</p>
          </div>
        ) : view === "pdf" ? (
          <PdfViewer
            key={source}
            source={source}
            target={target}
            status={!answered ? <span className="citations-status"><span aria-hidden="true" />Waiting for citations</span> : undefined}
          />
        ) : current ? (
          <div className="citations-text">
            <div className="citations-text-bar">
              <span><strong>{current.labels.join(" · ")}</strong> {nameOf(current.chunk.source)}
                {mainPage(current.chunk) && <> · p. {mainPage(current.chunk)}</>}</span>
            </div>
            {!placeKnown && <p className="citations-note">This passage&apos;s place in the PDF is not known, so it is shown as text.</p>}
            <ChunkContent chunk={current.chunk} />
          </div>
        ) : (
          <div className="citations-empty">
            <p className="citations-empty-title">Waiting for the answer</p>
            <p>The text of the cited passages appears when the answer is ready.</p>
          </div>
        )}
      </div>

      {cited.length > 0 ? (
        <div className="citation-dock">
          <button
            type="button"
            className="citation-arrow"
            aria-label="Previous citation"
            disabled={index === 0}
            onClick={() => select(cited[index - 1]?.label)}
          >
            <Chevron direction="left" />
          </button>
          <div className="citation-rail" ref={rail} role="group" aria-label="Cited passages">
            {cited.map(({ label, labels, chunk }) => (
              <button
                key={label}
                type="button"
                className="citation-card"
                aria-pressed={label === current?.label}
                onClick={() => select(label)}
              >
                <span className="citation-card-head">
                  {labels.map((name) => <span key={name} className="citation-label">{name}</span>)}
                  <strong>{nameOf(chunk.source)}</strong>
                  {mainPage(chunk) && <span className="citation-page">p. {mainPage(chunk)}</span>}
                </span>
                <span className="citation-snippet">{snippet(chunk)}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="citation-arrow"
            aria-label="Next citation"
            disabled={index === cited.length - 1}
            onClick={() => select(cited[index + 1]?.label)}
          >
            <Chevron direction="right" />
          </button>
        </div>
      ) : waiting || (source && !answered) ? (
        <div className="citation-dock citation-rail" aria-hidden="true">
          <span className="citation-card citation-card-skeleton" />
          <span className="citation-card citation-card-skeleton" />
          <span className="citation-card citation-card-skeleton" />
        </div>
      ) : null}
    </aside>
  );
}

/** A small arrow for the previous and next buttons. */
function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={direction === "left" ? "M10 3.5 5.5 8l4.5 4.5" : "M6 3.5 10.5 8 6 12.5"} />
    </svg>
  );
}
