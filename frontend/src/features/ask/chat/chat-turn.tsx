/** Present one query and its answer, with links into its citations. */

import Link from "next/link";
import { useState } from "react";
import { followUpQuestions, partInfo } from "@/lib/content/parts";
import { itemCount } from "@/lib/format";
import { questionHref } from "@/lib/content/questions";
import { RichText } from "@/features/evidence/rich-text";
import { FigureCard } from "@/features/evidence/figure-card";
import type { CitationSelection } from "../layout/citations-panel";
import type { Turn } from "./use-conversation";
import { WorkspaceIcon } from "../workspace-icons";
import { Citation, type CitationTarget } from "./citation";
import { friendlyError } from "./errors";

/** Answers that say the context lacks the fact use this wording, which the answer prompt asks for. */
const notStated = /\b(?:do(?:es)? not (?:state|specify|mention|contain|provide|include)|not (?:stated|specified|mentioned))\b/i;

/** Report whether an answer says the indexed documents do not state what was asked. */
function saysNotStated(answer: string): boolean {
  return notStated.test(answer);
}


type Props = {
  turn: Turn;
  onOpenCitation: (selection: CitationSelection) => void;
  onRetry: () => void;
  /** Ask the same question again in place; only offered on the latest turn. */
  onAskAgain?: () => void;
  onFollowUp: (question: string) => void;
  /** The API has not answered its health check yet, so it is probably starting up. */
  waking: boolean;
};

/** Each retrieved chunk's label (C1) by its chunk_id, the number citations and figures refer to it by. */
function labelsByChunk(turn: Turn): Map<number, string> {
  return new Map((turn.retrieval?.chunks ?? []).map(({ chunk_id, label }) => [chunk_id, label]));
}

/** Write the answer as Markdown, with each cited label resolved to its document. */
function answerMarkdown(turn: Turn): string {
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
  return [`**Question:** ${turn.question}`, "", turn.text.trim(), ...(sources.length ? ["", "Sources:", ...sources] : [])].join("\n");
}

/**
 * Name the documents a finished answer cites, each with the first citation that opens it.
 * Nothing is named before then, so what retrieval found but the answer ignored stays hidden.
 */
function citedDocuments(turn: Turn): { id: string; count: number; first: string }[] {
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

/** Copy text and briefly confirm it on the button that asked. */
function useCopied(): [string | null, (key: string, text: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  return [copied, (key, text) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied((current) => current === key ? null : current), 2000);
    }, () => setCopied(null));
  }];
}

/** Render a turn in place as retrieval and answer events arrive. */
export function ChatTurn({ turn, onOpenCitation, onRetry, onAskAgain, onFollowUp, waking }: Props) {
  const [copied, copy] = useCopied();
  const chunkLabels = labelsByChunk(turn);
  const validLabels = new Set([
    ...turn.retrieval?.chunks.map(({ label }) => label) ?? [],
    ...turn.answer?.figures.map(({ label }) => label) ?? [],
  ]);
  const unknown = new Set(turn.answer?.citations.unknown);
  const cited = new Set(turn.answer?.citations.figures);
  const images = new Map(turn.answer?.figures.filter(({ label }) => cited.has(label)).map((item) => [item.label, item]));
  const complete = turn.stage === "complete" && turn.mode === "answer" && turn.text.length > 0;
  const citedSources = turn.retrieval?.chunks.filter(({ chunk_id }) => turn.answer?.citations.chunks.includes(chunk_id)) ?? [];
  const notStated = complete && saysNotStated(turn.text);
  const followUps = complete ? followUpQuestions(
    (citedSources.length ? citedSources : turn.retrieval?.chunks ?? []).flatMap(({ source }) => source ? [source] : []),
    turn.question,
  ) : [];
  const failure = turn.error ? friendlyError(turn.errorStatus ?? 0, turn.error, turn.errorRetryAt) : null;
  const targets = new Map<string, CitationTarget>([
    ...(turn.retrieval?.chunks ?? []).map(({ label, source, raw_text }): [string, CitationTarget] =>
      [label, { kind: "chunk", source, text: raw_text || "A figure or table; open it to see it on the page." }]),
    ...(turn.answer?.figures ?? []).map(({ label, source, url, chunk_id }): [string, CitationTarget] =>
      [label, { kind: "figure", source, url, chunkLabel: chunkLabels.get(chunk_id) ?? "" }]),
  ]);
  const sources = citedDocuments(turn);
  const status = turn.stage === "searching" ? waking ? "Waking the server. The first answer can take up to a minute." : "Searching datasheets…" :
    turn.stage === "writing" ? turn.text ? "Writing answer…" : "Sources found. Waiting for the model…" :
    turn.stage === "stopped" ? "Stopped." : null;

  return (
    <article className="chat-turn" id={`question-${turn.id}`}>
      <h2 className="sr-only">Question</h2>
      <p className="user-message">{turn.question}</p>
      <div className="assistant-message">
        <div className="assistant-name">
          <img src="/kicraft/kicraft-mark.svg" alt="" width="25" height="25" />
          <strong>KiCraft</strong>
          {turn.stage === "complete" && turn.seconds !== null && <span>{turn.seconds.toFixed(1)} s</span>}
        </div>
        {status && <p className="request-status" role="status">{status}</p>}
        {sources.length > 0 && (
          <p className="answer-sources">
            <span>From</span>
            {sources.map(({ id, count, first }) => (
              <button key={id} type="button" className="source-chip" onClick={() => onOpenCitation({ label: first, view: "pdf" })}>
                {partInfo(id)?.name ?? id}<span>{count} {count === 1 ? "citation" : "citations"}</span>
              </button>
            ))}
          </p>
        )}
        {notStated && (
          <p className="not-stated">
            <strong>{citedSources.length ? "Partly in the indexed datasheets" : "Not in the indexed datasheets"}</strong>
            <span>KiCraft says so instead of guessing. <Link href="/library" prefetch={false}>See what is indexed</Link></span>
          </p>
        )}
        {turn.text && <RichText text={turn.text} cite={(label) => validLabels.has(label) && targets.has(label)
          ? <Citation label={label} target={targets.get(label)!} onOpen={() => onOpenCitation({ label, view: "pdf" })} />
          : unknown.has(label) ? <span className="unknown-citation">[{label}]</span> : null}
          figure={images.size ? (label) => {
            const image = images.get(label);
            return image && {
              url: image.url,
              element: <FigureCard path={image.url} label={label} caption={`${image.source} · ${chunkLabels.get(image.chunk_id)}`} />,
            };
          } : undefined} />}
        {turn.stage === "complete" && turn.mode === "retrieve" && <p>Retrieved {itemCount(turn.retrieval?.num_chunks ?? 0, "source chunk")}.</p>}
        {failure && (
          <div className="answer-error" role="alert">
            <p>{failure.message}</p>
            {failure.message !== turn.error && <details><summary>Details</summary><p>{turn.error}</p></details>}
          </div>
        )}
        {unknown.size > 0 && <p className="answer-error">Unmatched citations {Array.from(unknown).join(", ")}.</p>}
        <div className="turn-actions">
          {(turn.mode === "retrieve" ? turn.stage === "complete" : sources.length > 0) && (
            <button type="button" className="button" onClick={() => onOpenCitation({ view: "pdf" })}>
              {turn.mode === "retrieve" ? "View sources" : "View citations"} <span aria-hidden="true">↗</span>
            </button>
          )}
          {onAskAgain && (turn.stage === "stopped" || (turn.stage === "error" && failure?.retry)) && <button type="button" className="button retry-button" onClick={onAskAgain}>Retry</button>}
          {(turn.stage === "error" || turn.stage === "stopped") && <button type="button" className="button" onClick={onRetry}>Edit question</button>}
        </div>
        {complete && (
          <div className="message-actions">
            <button type="button" className="icon-action" aria-label="Copy answer" data-done={copied === "answer" || undefined} title={copied === "answer" ? "Copied" : "Copy answer"}
              onClick={() => copy("answer", answerMarkdown(turn))}><WorkspaceIcon name={copied === "answer" ? "check" : "copy"} /></button>
            <button type="button" className="icon-action" aria-label="Copy a link to this question" data-done={copied === "link" || undefined} title={copied === "link" ? "Link copied" : "Share question"}
              onClick={() => copy("link", new URL(questionHref(turn.question), location.origin).href)}><WorkspaceIcon name={copied === "link" ? "check" : "share"} /></button>
          </div>
        )}
        {copied && <span className="sr-only" role="status">{copied === "answer" ? "Answer copied" : "Link copied"}</span>}
        {followUps.length > 0 && (
          <div className="follow-ups" aria-label="Follow-up questions">
            <span>Ask next</span>
            {followUps.map((question) => <button key={question} type="button" onClick={() => onFollowUp(question)}>{question}</button>)}
          </div>
        )}
      </div>
    </article>
  );
}
