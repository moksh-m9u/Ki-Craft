/** Present one query and its answer, with links into its citations. */

import Link from "next/link";
import { useState } from "react";
import { followUpQuestions } from "@/lib/content/parts";
import { documentName, documentsByPassages, useDocuments } from "@/lib/documents";
import { itemCount } from "@/lib/format";
import { questionHref } from "@/lib/content/questions";
import { RichText } from "@/features/evidence/rich-text";
import { FigureCard } from "@/features/evidence/figure-card";
import type { CitationSelection } from "../layout/citations-panel";
import type { Turn } from "./use-conversation";
import { WorkspaceIcon } from "../workspace-icons";
import {
  answerMarkdown,
  citationTargets,
  citedChunks,
  citedDocuments,
  citedFigures,
  labelsByChunk,
  statusText,
  validLabels,
} from "./answer-citations";
import { Citation } from "./citation";
import { DocumentBadge } from "./document-badge";
import { friendlyError } from "./errors";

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
  const documents = useDocuments();
  const chunkLabels = labelsByChunk(turn);
  const labels = validLabels(turn);
  const targets = citationTargets(turn);
  const images = citedFigures(turn);
  const unknown = new Set(turn.answer?.citations.unknown);
  const complete = turn.stage === "complete" && turn.mode === "answer" && turn.text.length > 0;
  const citedSources = citedChunks(turn);
  const notStated = complete && Boolean(turn.answer?.citations.not_stated);
  const followUps = complete ? followUpQuestions(
    (citedSources.length ? citedSources : turn.retrieval?.chunks ?? []).flatMap(({ source }) => source ? [source] : []),
    turn.question,
  ) : [];
  const failure = turn.error ? friendlyError(turn.error) : null;
  const sources = citedDocuments(turn);
  const status = statusText(turn, waking);
  // While the answer is written, name the PDFs the retrieved passages come from, most passages first.
  const found = turn.stage === "writing" ? documentsByPassages(turn.retrieval?.chunks ?? []) : [];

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
        {status && (
          <p className="request-status" role="status">
            {found.length > 0 && (
              <span className="found-in">
                Found in {found.map((source) => <DocumentBadge key={source} source={source} />)}
                <span className="sr-only">.</span>
              </span>
            )}
            {status}
          </p>
        )}
        {sources.length > 0 && (
          <p className="answer-sources">
            <span>From</span>
            {sources.map(({ id, count, first }) => (
              <button
                key={id}
                type="button"
                className="source-chip"
                onClick={() => onOpenCitation({ label: first, view: "pdf" })}
              >
                {documentName(documents?.find((document) => document.id === id), id)}
                <span>{count} {count === 1 ? "citation" : "citations"}</span>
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
        {turn.text && <RichText text={turn.text} cite={(label) => labels.has(label) && targets.has(label)
          ? <Citation label={label} target={targets.get(label)!} onOpen={() => onOpenCitation({ label, view: "pdf" })} />
          : unknown.has(label) ? <span className="unknown-citation">[{label}]</span> : null}
          figure={images.size ? (label) => {
            const image = images.get(label);
            return image && {
              url: image.url,
              element: (
                <FigureCard
                  path={image.url}
                  label={label}
                  caption={`${image.source} · ${chunkLabels.get(image.chunk_id)}`}
                />
              ),
            };
          } : undefined} />}
        {turn.stage === "complete" && turn.mode === "retrieve" && (
          <p>Retrieved {itemCount(turn.retrieval?.num_chunks ?? 0, "source chunk")}.</p>
        )}
        {failure && (
          <div className="answer-error" role="alert">
            <p>{failure.message}</p>
            {failure.message !== turn.error?.message && (
              <details><summary>Details</summary><p>{turn.error?.message}</p></details>
            )}
          </div>
        )}
        {unknown.size > 0 && <p className="answer-error">Unmatched citations {Array.from(unknown).join(", ")}.</p>}
        <div className="turn-actions">
          {(turn.mode === "retrieve" ? turn.stage === "complete" : sources.length > 0) && (
            <button type="button" className="button" onClick={() => onOpenCitation({ view: "pdf" })}>
              {turn.mode === "retrieve" ? "View sources" : "View citations"} <span aria-hidden="true">↗</span>
            </button>
          )}
          {onAskAgain && (turn.stage === "stopped" || (turn.stage === "error" && failure?.retry)) && (
            <button type="button" className="button retry-button" onClick={onAskAgain}>Retry</button>
          )}
          {(turn.stage === "error" || turn.stage === "stopped") && (
            <button type="button" className="button" onClick={onRetry}>Edit question</button>
          )}
        </div>
        {complete && (
          <div className="message-actions">
            <button
              type="button"
              className="icon-action"
              aria-label="Copy answer"
              data-done={copied === "answer" || undefined}
              title={copied === "answer" ? "Copied" : "Copy answer"}
              onClick={() => copy("answer", answerMarkdown(turn))}
            >
              <WorkspaceIcon name={copied === "answer" ? "check" : "copy"} />
            </button>
            <button
              type="button"
              className="icon-action"
              aria-label="Copy a link to this question"
              data-done={copied === "link" || undefined}
              title={copied === "link" ? "Link copied" : "Share question"}
              onClick={() => copy("link", new URL(questionHref(turn.question), location.origin).href)}
            >
              <WorkspaceIcon name={copied === "link" ? "check" : "share"} />
            </button>
          </div>
        )}
        {copied && <span className="sr-only" role="status">{copied === "answer" ? "Answer copied" : "Link copied"}</span>}
        {followUps.length > 0 && (
          <div className="follow-ups" aria-label="Follow-up questions">
            <span>Ask next</span>
            {followUps.map((question) => (
              <button key={question} type="button" onClick={() => onFollowUp(question)}>{question}</button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
