/** The Ask inspector presents chunks as soon as retrieval finishes, then keeps only the cited ones. */

"use client";

import { itemCount } from "@/lib/format";
import { useEffect, useRef, type ReactNode } from "react";
import { Tabs } from "@/components/tabs";
import type { Answer, Figure, Retrieval } from "@/lib/rag/types";
import { ChunkContent } from "@/features/evidence/chunk-content";
import { FigureCard } from "@/features/evidence/figure-card";

type EvidenceTab = "chunks" | "figures";
export type EvidenceSelection = { tab: EvidenceTab; label?: string };

type Props = {
  result: Retrieval | null;
  answer: Answer | null;
  waiting: boolean;
  selected: EvidenceSelection;
  onSelect: (selection: EvidenceSelection) => void;
  actions: ReactNode;
  navigation: { label?: string } | null;
};

type FigureEntry = { figure: Figure; labels: string[] };

/** Group aliases under one figure, preferring the first cited label. */
function makeFigureGroups(answer: Answer | null): { cited: FigureEntry[]; other: FigureEntry[] } {
  const figures = answer?.figures ?? [];
  const byLabel = new Map(figures.map((figure) => [figure.label, figure]));
  const cited: FigureEntry[] = [];
  const other: FigureEntry[] = [];
  const byUrl = new Map<string, FigureEntry>();

  function add(figure: Figure, group: FigureEntry[]): void {
    const found = byUrl.get(figure.url);
    if (found) {
      if (!found.labels.includes(figure.label)) found.labels.push(figure.label);
      return;
    }
    const entry = { figure, labels: [figure.label] };
    byUrl.set(figure.url, entry);
    group.push(entry);
  }
  for (const label of answer?.citations.figures ?? []) {
    const figure = byLabel.get(label);
    if (figure) add(figure, cited);
  }
  for (const figure of figures) add(figure, other);
  return { cited, other };
}

/**
 * The chunks to list: every retrieved one until the answer arrives (and in retrieve-only mode),
 * then only those the answer cites, in the order it first cites them.
 */
function listedChunks(result: Retrieval | null, answer: Answer | null): Retrieval["chunks"] {
  const chunks = result?.chunks ?? [];
  if (!answer) return chunks;
  const byId = new Map(chunks.map((chunk) => [chunk.chunk_id, chunk]));
  return answer.citations.chunks.flatMap((id) => byId.get(id) ?? []);
}

/** Follow a source citation without losing the question or the answers in the chat. */
export function EvidencePanel({ result, answer, waiting, selected, onSelect, actions, navigation }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const retrieved = result?.chunks.length ?? 0;
  const chunks = listedChunks(result, answer);
  const figures = makeFigureGroups(answer);

  useEffect(() => {
    if (!navigation) return;
    const match = Array.from(items.current?.querySelectorAll<HTMLElement>("[data-source-label]") ?? [])
      .find((item) => item.dataset.sourceLabel === navigation.label ||
        item.dataset.figureLabels?.split(" ").some((label) => label === navigation.label));
    if (match) {
      match.focus({ preventScroll: true });
      match.scrollIntoView({ block: "nearest" });
    } else {
      heading.current?.focus({ preventScroll: true });
    }
  }, [navigation]);

  return (
    <aside className="evidence-panel" id="evidence-panel" aria-labelledby="evidence-title" ref={items}>
      <header className="evidence-header">
        <div>
          <h2 id="evidence-title" tabIndex={-1} ref={heading}>Evidence</h2>
          {result && <p>{retrieved} retrieved{answer && ` · ${chunks.length} cited`}</p>}
        </div>
        {actions}
      </header>
      <div className="evidence-scroll">
        <Tabs<EvidenceTab>
          label="Evidence type"
          active={selected.tab}
          onChange={(tab) => onSelect({ tab })}
          tabs={[
            { id: "chunks", label: `Chunks${result ? ` (${chunks.length})` : ""}` },
            { id: "figures", label: `Figures${answer ? ` (${figures.cited.length + figures.other.length})` : ""}` },
          ]}
        >
          {selected.tab === "chunks" ? (
            chunks.length ? <div className="evidence-chunks">
              {chunks.map((chunk) => {
                const label = `C${chunk.chunk_id}`;
                const open = selected.label === label;
                return (
                  <article className="evidence-chunk" key={label} data-open={open}>
                    <button
                      className="chunk-trigger"
                      type="button"
                      aria-expanded={open}
                      aria-controls={`evidence-chunk-${chunk.chunk_id}`}
                      data-source-label={label}
                      onClick={() => onSelect({ tab: "chunks", label: open ? undefined : label })}
                    >
                      <span className="source-tag">{label}</span>
                      <span className="chunk-trigger-copy">
                        <strong>{chunk.source}</strong>
                        <small>{itemCount(chunk.image_urls.length, "figure")} · {itemCount(chunk.tables_html.length, "table")}</small>
                      </span>
                      <span className="chunk-caret" aria-hidden="true">{open ? "−" : "+"}</span>
                    </button>
                    <div id={`evidence-chunk-${chunk.chunk_id}`} hidden={!open}>{open && <ChunkContent chunk={chunk} />}</div>
                  </article>
                );
              })}
            </div> : <p className="empty-state evidence-empty">{answer ? "The answer cites no passage." : result ? "The search returned no chunks." : waiting ? "Searching the indexed documents…" : "Retrieved passages appear here when you ask a question."}</p>
          ) : (
            answer?.figures.length ? <div className="evidence-figures">
              {([{ title: "Cited figures", items: figures.cited }, { title: "Other figures the model saw", items: figures.other }]).map(({ title, items: list }) => list.length > 0 && (
                <section key={title} aria-label={title}>
                  <h3>{title}</h3>
                  <div className="source-figures">
                    {list.map(({ figure, labels }) => (
                      <div key={figure.url} data-source-label={figure.label} data-figure-labels={labels.join(" ")} tabIndex={-1}>
                        <FigureCard path={figure.url} label={labels.join(", ")} caption={`${figure.source} · C${figure.chunk_id}`} active={selected.label !== undefined && labels.includes(selected.label)} />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div> : <p className="empty-state evidence-empty">{answer ? "The model received no figures for this answer." : "Figures sent to the model appear here with the finished answer."}</p>
          )}
        </Tabs>
      </div>
    </aside>
  );
}
