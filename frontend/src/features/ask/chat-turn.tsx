/** Present one query and its answer, with evidence navigation and actual usage. */

import { itemCount } from "@/lib/format";
import { RichText } from "@/features/evidence/rich-text";
import { FigureCard } from "@/features/evidence/figure-card";
import type { EvidenceSelection } from "@/features/evidence/evidence-panel";
import type { Turn } from "./use-conversation";

const number = new Intl.NumberFormat("en-US");

type Props = {
  turn: Turn;
  onEvidence: (selection: EvidenceSelection) => void;
  onRetry: () => void;
};

/** Render a turn in place as retrieval and answer events arrive. */
export function ChatTurn({ turn, onEvidence, onRetry }: Props) {
  const usage = turn.answer?.usage;
  const validLabels = new Set([
    ...turn.retrieval?.chunks.map(({ chunk_id }) => `C${chunk_id}`) ?? [],
    ...turn.answer?.figures.map(({ label }) => label) ?? [],
  ]);
  const unknown = new Set(turn.answer?.citations.unknown);
  const cited = new Set(turn.answer?.citations.figures);
  const images = new Map(turn.answer?.figures.filter(({ label }) => cited.has(label)).map((item) => [item.label, item]));
  const status = turn.stage === "searching" ? "Searching datasheets…" :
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
