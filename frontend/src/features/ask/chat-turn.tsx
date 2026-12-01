/** Present one query and its answer, with evidence navigation and actual usage. */

import Link from "next/link";
import { useState } from "react";
import { followUpQuestions, partInfo } from "@/lib/parts";
import { itemCount } from "@/lib/format";
import { questionHref } from "@/lib/questions";
import { RichText } from "@/features/evidence/rich-text";
import { FigureCard } from "@/features/evidence/figure-card";
import type { EvidenceSelection } from "./evidence-panel";
import type { Turn } from "./use-conversation";
import { WorkspaceIcon } from "./workspace-icons";
import { Citation, type CitationTarget } from "./citation";
import { friendlyError } from "./errors";

/** Answers that say the context lacks the fact use this wording, which the answer prompt asks for. */
const notStated = /\b(?:do(?:es)? not (?:state|specify|mention|contain|provide|include)|not (?:stated|specified|mentioned))\b/i;

/** Report whether an answer says the indexed documents do not state what was asked. */
function saysNotStated(answer: string): boolean {
  return notStated.test(answer);
}

const number = new Intl.NumberFormat("en-US");

type Props = {
  turn: Turn;
  onEvidence: (selection: EvidenceSelection) => void;
  onRetry: () => void;
  /** Ask the same question again in place; only offered on the latest turn. */
  onAskAgain?: () => void;
  onFollowUp: (question: string) => void;
  /** The API has not answered its health check yet, so it is probably starting up. */
  waking: boolean;
};

/** Write the answer as Markdown, with each cited label resolved to its document. */
function answerMarkdown(turn: Turn): string {
  const chunks = turn.retrieval?.chunks ?? [];
  const figures = turn.answer?.figures ?? [];
  const cited = new Set(turn.answer?.citations.chunks);
  const citedFigures = new Set(turn.answer?.citations.figures);
  const sources = [
    ...chunks.filter(({ chunk_id }) => cited.has(chunk_id)).map(({ chunk_id, source }) => `- [C${chunk_id}] ${source ?? "Unknown document"}`),
    ...figures.filter(({ label }) => citedFigures.has(label)).map(({ label, source, chunk_id }) => `- [${label}] ${source}, figure from C${chunk_id}`),
  ];
  return [`**Question:** ${turn.question}`, "", turn.text.trim(), ...(sources.length ? ["", "Sources:", ...sources] : [])].join("\n");
}

/**
 * Name the documents an answer drew on: the cited ones once it is finished, or every
 * retrieved one while it is still being written (or when it cites none).
 */
function sourceSummary(turn: Turn): { label: string; documents: { id: string; count: number }[]; figures: number } | null {
  const chunks = turn.retrieval?.chunks ?? [];
  if (!chunks.length || turn.mode !== "answer" || turn.stage === "error") return null;
  const cited = new Set(turn.answer?.citations.chunks);
  const useCited = turn.stage === "complete" && cited.size > 0;
  const counts = new Map<string, number>();
  for (const { chunk_id, source } of chunks) {
    if (useCited && !cited.has(chunk_id)) continue;
    const id = source ?? "Unknown";
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return {
    label: useCited ? "From" : turn.stage === "complete" ? "Searched" : "Reading",
    documents: [...counts].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, count })),
    figures: useCited ? turn.answer?.citations.figures.length ?? 0 : 0,
  };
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
export function ChatTurn({ turn, onEvidence, onRetry, onAskAgain, onFollowUp, waking }: Props) {
  const [copied, copy] = useCopied();
  const usage = turn.answer?.usage;
  const validLabels = new Set([
    ...turn.retrieval?.chunks.map(({ chunk_id }) => `C${chunk_id}`) ?? [],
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
  const failure = turn.error ? friendlyError(turn.errorStatus ?? 0, turn.error) : null;
  const targets = new Map<string, CitationTarget>([
    ...(turn.retrieval?.chunks ?? []).map(({ chunk_id, source, raw_text, enhanced_content }): [string, CitationTarget] =>
      [`C${chunk_id}`, { kind: "chunk", source, text: raw_text || enhanced_content }]),
    ...(turn.answer?.figures ?? []).map(({ label, source, url, chunk_id }): [string, CitationTarget] =>
      [label, { kind: "figure", source, url, chunkId: chunk_id }]),
  ]);
  const sources = sourceSummary(turn);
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
        {sources && (
          <p className="answer-sources">
            <span>{sources.label}</span>
            {sources.documents.map(({ id, count }) => (
              <button key={id} type="button" className="source-chip" onClick={() => onEvidence({ tab: "chunks" })}>
                {partInfo(id)?.name ?? id}<span>{count} {count === 1 ? "passage" : "passages"}</span>
              </button>
            ))}
            {sources.figures > 0 && <button type="button" className="source-chip" onClick={() => onEvidence({ tab: "figures", label: turn.answer?.citations.figures[0] })}>
              {sources.figures} {sources.figures === 1 ? "figure" : "figures"}
            </button>}
          </p>
        )}
        {notStated && (
          <p className="not-stated">
            <strong>{citedSources.length ? "Partly in the indexed datasheets" : "Not in the indexed datasheets"}</strong>
            <span>KiCraft says so instead of guessing. <Link href="/library" prefetch={false}>See what is indexed</Link></span>
          </p>
        )}
        {turn.text && <RichText text={turn.text} cite={(label) => validLabels.has(label) && targets.has(label)
          ? <Citation label={label} target={targets.get(label)!} onOpen={() => onEvidence({ tab: label.startsWith("IMG") ? "figures" : "chunks", label })} />
          : unknown.has(label) ? <span className="unknown-citation">[{label}]</span> : null}
          figure={images.size ? (label) => {
            const image = images.get(label);
            return image && {
              url: image.url,
              element: <FigureCard path={image.url} label={label} caption={`${image.source} · C${image.chunk_id}`} />,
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
          {turn.retrieval && <button type="button" className="button" onClick={() => onEvidence({ tab: "chunks" })}>View {itemCount(turn.retrieval.num_chunks, "source")} <span aria-hidden="true">↗</span></button>}
          {turn.answer?.citations.figures.length ? <button type="button" className="button" onClick={() => onEvidence({ tab: "figures", label: turn.answer?.citations.figures[0] })}>View cited figures <span aria-hidden="true">↗</span></button> : null}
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
        {usage && (
          <details className="usage">
            <summary>Response usage <span>{number.format(usage.total_tokens)} tokens</span></summary>
            <dl>
              <div><dt>Model</dt><dd>{usage.model}</dd></div>
              <div><dt>Tokens in / out</dt><dd>{number.format(usage.input_tokens)} / {number.format(usage.output_tokens)}</dd></div>
              <div><dt>Figures sent</dt><dd>{usage.prompt_images}</dd></div>
              <div><dt>Model latency</dt><dd>{usage.latency_ms === null ? "—" : `${(usage.latency_ms / 1000).toFixed(1)} s`}</dd></div>
              <div><dt>Estimated cost</dt><dd>{usage.estimated_cost_usd === null ? "—" : `$${usage.estimated_cost_usd.toFixed(5)}`}</dd></div>
            </dl>
          </details>
        )}
      </div>
    </article>
  );
}
