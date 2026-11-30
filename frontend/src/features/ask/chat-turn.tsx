/** Present one query and its answer, with evidence navigation and actual usage. */

import Link from "next/link";
import { useState } from "react";
import { itemCount } from "@/lib/format";
import { followUpQuestions, questionHref, saysNotStated } from "@/lib/questions";
import { RichText } from "@/features/evidence/rich-text";
import { FigureCard } from "@/features/evidence/figure-card";
import type { EvidenceSelection } from "@/features/evidence/evidence-panel";
import type { Turn } from "./use-conversation";
import { WorkspaceIcon } from "./workspace-icons";

const number = new Intl.NumberFormat("en-US");

type Props = {
  turn: Turn;
  onEvidence: (selection: EvidenceSelection) => void;
  onRetry: () => void;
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
export function ChatTurn({ turn, onEvidence, onRetry, onFollowUp, waking }: Props) {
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
        {notStated && (
          <p className="not-stated">
            <strong>{citedSources.length ? "Partly in the indexed datasheets" : "Not in the indexed datasheets"}</strong>
            <span>KiCraft says so instead of guessing. <Link href="/library" prefetch={false}>See what is indexed</Link></span>
          </p>
        )}
        {turn.text && <RichText text={turn.text} cite={(label) => validLabels.has(label)
          ? <button className="source-tag citation" type="button" aria-label={`Open citation ${label}`} onClick={() => onEvidence({ tab: label.startsWith("IMG") ? "figures" : "chunks", label })}>{label}</button>
          : unknown.has(label) ? <span className="unknown-citation">[{label}]</span> : null}
          figure={images.size ? (label) => {
            const image = images.get(label);
            return image && {
              url: image.url,
              element: <FigureCard path={image.url} label={label} caption={`${image.source} · C${image.chunk_id}`} />,
            };
          } : undefined} />}
        {turn.stage === "complete" && turn.mode === "retrieve" && <p>Retrieved {itemCount(turn.retrieval?.num_chunks ?? 0, "source chunk")}.</p>}
        {turn.error && <p className="answer-error" role="alert">{turn.error}</p>}
        {unknown.size > 0 && <p className="answer-error">Unmatched citations {Array.from(unknown).join(", ")}.</p>}
        <div className="turn-actions">
          {turn.retrieval && <button type="button" className="button" onClick={() => onEvidence({ tab: "chunks" })}>View {itemCount(turn.retrieval.num_chunks, "source")} <span aria-hidden="true">↗</span></button>}
          {turn.answer?.citations.figures.length ? <button type="button" className="button" onClick={() => onEvidence({ tab: "figures", label: turn.answer?.citations.figures[0] })}>View cited figures <span aria-hidden="true">↗</span></button> : null}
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
