/**
 * Pure functions that read a turn's retrieval and answer and return what the chat shows:
 * citation labels and targets, cited figures and documents, the copyable Markdown, the status line.
 * Nothing here renders; chat-turn.tsx calls these and lays the results out.
 */

import type { CitationTarget } from "./citation";
import type { Turn } from "./use-conversation";

type Chunk = NonNullable<Turn["retrieval"]>["chunks"][number];
type Figure = NonNullable<Turn["answer"]>["figures"][number];

/** Each retrieved chunk's label (C1) by its chunk_id, the number citations and figures refer to it by. */
export function labelsByChunk(turn: Turn): Map<number, string> {
  return new Map((turn.retrieval?.chunks ?? []).map(({ chunk_id, label }) => [chunk_id, label]));
}

/** Write the answer as Markdown, with each cited label resolved to its document. */
export function answerMarkdown(turn: Turn): string {
  const chunks = turn.retrieval?.chunks ?? [];
  const figures = turn.answer?.figures ?? [];
  const cited = new Set(turn.answer?.citations.chunks);
  const citedFigures = new Set(turn.answer?.citations.figures);
  const chunkLabels = labelsByChunk(turn);
  const sources = [
    ...chunks.filter(({ chunk_id }) => cited.has(chunk_id)).map(({ label, source }) => `- [${label}] ${source}`),
    ...figures.filter(({ label }) => citedFigures.has(label))
      .map(({ label, source, chunk_id }) => `- [${label}] ${source}, figure from ${chunkLabels.get(chunk_id)}`),
  ];
  return [
    `**Question:** ${turn.question}`,
    "",
    turn.text.trim(),
    ...(sources.length ? ["", "Sources:", ...sources] : []),
  ].join("\n");
}

/**
 * Name the documents a finished answer cites, each with the first citation that opens it.
 * Nothing is named before then, so what retrieval found but the answer ignored stays hidden.
 */
export function citedDocuments(turn: Turn): { id: string; count: number; first: string }[] {
  const answer = turn.answer;
  if (!answer || turn.stage !== "complete") return [];
  const byId = new Map((turn.retrieval?.chunks ?? []).map((chunk) => [chunk.chunk_id, chunk]));
  const documents = new Map<string, { id: string; count: number; first: string }>();
  for (const id of answer.citations.chunks) {
    const chunk = byId.get(id);
    if (!chunk) continue;
    const entry = documents.get(chunk.source) ?? { id: chunk.source, count: 0, first: chunk.label };
    documents.set(chunk.source, { ...entry, count: entry.count + 1 });
  }
  return [...documents.values()].sort((a, b) => b.count - a.count);
}

/** The labels (C1, IMG1) of every chunk retrieved and every figure the model saw: the ones a citation may name. */
export function validLabels(turn: Turn): Set<string> {
  return new Set([
    ...turn.retrieval?.chunks.map(({ label }) => label) ?? [],
    ...turn.answer?.figures.map(({ label }) => label) ?? [],
  ]);
}

/** The retrieved chunks the finished answer cites, in retrieval order. */
export function citedChunks(turn: Turn): Chunk[] {
  return turn.retrieval?.chunks.filter(({ chunk_id }) => turn.answer?.citations.chunks.includes(chunk_id)) ?? [];
}

/** The figures the answer cites, by label, so the text can show each one where it is cited. */
export function citedFigures(turn: Turn): Map<string, Figure> {
  const cited = new Set(turn.answer?.citations.figures);
  return new Map(turn.answer?.figures.filter(({ label }) => cited.has(label)).map((item) => [item.label, item]));
}

/** What each label opens: a chunk's text, or a figure's image with the label of the chunk it came from. */
export function citationTargets(turn: Turn): Map<string, CitationTarget> {
  const chunkLabels = labelsByChunk(turn);
  return new Map<string, CitationTarget>([
    ...(turn.retrieval?.chunks ?? []).map(({ label, source, raw_text }): [string, CitationTarget] =>
      [label, { kind: "chunk", source, text: raw_text || "A figure or table; open it to see it on the page." }]),
    ...(turn.answer?.figures ?? []).map(({ label, source, url, chunk_id }): [string, CitationTarget] =>
      [label, { kind: "figure", source, url, chunkLabel: chunkLabels.get(chunk_id) ?? "" }]),
  ]);
}

/** The line shown while a request is in flight, or null once there is nothing to say. */
export function statusText(turn: Turn, waking: boolean): string | null {
  if (turn.stage === "searching") {
    return waking ? "Waking the server. The first answer can take up to a minute." : "Searching datasheets…";
  }
  if (turn.stage === "writing") return turn.text ? "Writing answer…" : "Sources found. Waiting for the model…";
  if (turn.stage === "stopped") return "Stopped.";
  return null;
}
