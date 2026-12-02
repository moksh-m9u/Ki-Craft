/** The evaluation page's figures: the strategy grid, bar charts, the worked hybrid example, answers, and the part selector. */

"use client";

import { useState, type CSSProperties } from "react";
import { RichText } from "@/features/evidence/rich-text";
import {
  chunkName, data, formatInterval, methodLabel, methods, questionTypes, strategy, variantLabel, variants,
  type QuestionType,
} from "./data";

/** Shade a percentage cell: stronger accent for higher values, so the best strategies stand out at a glance. */
function shade(value: number): CSSProperties {
  const strength = Math.max(6, Math.min(100, ((value - 30) / 70) * 100));
  return {
    background: `color-mix(in srgb, var(--accent) ${Math.round(strength * 0.8)}%, var(--bg))`,
    color: strength > 62 ? "var(--accent-ink)" : "var(--text)",
  };
}

/** Every search method against every query variant, for all questions or one question type. */
export function StrategyGrid() {
  const [type, setType] = useState<QuestionType | "all">("all");
  const counts = data.golden_set.by_type;
  const value = (method: string, variant: string) => {
    const row = strategy(method, variant);
    return type === "all" ? row.all : row.by_type[type];
  };
  return (
    <figure className="eval-figure">
      <div className="eval-segments" role="group" aria-label="Question type">
        <button type="button" aria-pressed={type === "all"} onClick={() => setType("all")}>All {data.golden_set.questions}</button>
        {questionTypes.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={type === key} onClick={() => setType(key)}>{label} {counts[key]}</button>
        ))}
      </div>
      <div className="eval-grid-scroll">
        <table className="eval-grid">
          <caption className="sr-only">Share of questions whose answer chunks reach the model, by search method and query variant</caption>
          <thead>
            <tr><th scope="col">Method</th>{variants.map((v) => <th key={v.key} scope="col">{v.label}</th>)}</tr>
          </thead>
          <tbody>
            {methods.map((m) => (
              <tr key={m.key}>
                <th scope="row">{m.label}</th>
                {variants.map((v) => {
                  const cell = value(m.key, v.key);
                  const marked = v.key === "question" && (m.key === "mmr 0.5 (live)" || m.key === "hybrid, chosen docs");
                  return (
                    <td key={v.key} style={cell === undefined ? undefined : shade(cell)} data-marked={marked || undefined}
                      title={`${m.label}, ${v.label}: ${cell ?? "-"}%`}>{cell ?? "-"}</td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption>
        Share of questions whose answer chunks are among the {data.retrieval.final_k} the model receives. Outlined: MMR, the old live search, and the best with no
        model call. &ldquo;Similarity, 8 chunks&rdquo; gives the model 8 chunks, so it is not a fair match for the others. Not stated and selection have 13 and 6
        questions, so one question moves them by 8 and 17 points.
      </figcaption>
    </figure>
  );
}

/** Horizontal bars, one per row, with the value printed beside each. */
export function Bars({ rows, max = 100, unit = "%" }: { rows: { label: string; value: number; strong?: boolean }[]; max?: number; unit?: string }) {
  return (
    <ul className="eval-bars">
      {rows.map(({ label, value, strong }) => (
        <li key={label} data-strong={strong || undefined}>
          <span className="eval-bar-label">{label}</span>
          <span className="eval-bar-track"><span style={{ width: `${(value / max) * 100}%` }} /></span>
          <span className="eval-bar-value">{value}{unit}</span>
        </li>
      ))}
    </ul>
  );
}

/** One method's hit rate per question type, searched with the question as typed. */
export function MethodNumbers({ method }: { method: string }) {
  const row = strategy(method, "question");
  const live = strategy("mmr 0.5 (live)", "question");
  return (
    <div className="eval-numbers">
      <h3>Answer chunk reaches the model</h3>
      <Bars rows={[
        { label: "All questions", value: row.all, strong: true },
        ...questionTypes.map(({ key, label }) => ({ label, value: row.by_type[key] ?? 0 })),
      ]} />
      {method !== "mmr 0.5 (live)" && <p className="eval-note">Live search today: {live.all}% on all questions.</p>}
      <h3>With each query variant</h3>
      <Bars rows={variants.map((v) => ({ label: v.label, value: strategy(method, v.key).all, strong: v.key === "question" }))} />
    </div>
  );
}

/** One query variant against the question as typed, for every method. */
export function VariantNumbers({ variant }: { variant: string }) {
  return (
    <div className="eval-numbers">
      <h3>{variantLabel(variant)} against the question as typed</h3>
      <table className="eval-table">
        <thead><tr><th scope="col">Method</th><th scope="col">Question</th><th scope="col">{variantLabel(variant)}</th><th scope="col">Change</th></tr></thead>
        <tbody>
          {methods.map((m) => {
            const base = strategy(m.key, "question").all;
            const other = strategy(m.key, variant).all;
            const change = other - base;
            return (
              <tr key={m.key}>
                <th scope="row">{m.label}</th><td>{base}%</td><td>{other}%</td>
                <td data-sign={change > 0 ? "up" : change < 0 ? "down" : undefined}>{change > 0 ? `+${change}` : change}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The highlighted strategies against the live search, with paired 95% intervals, on all and held-out questions. */
export function IntervalList() {
  const heldOut = new Map(data.retrieval.held_out.against_live.map((row) => [`${row.method}/${row.variant}`, row]));
  return (
    <table className="eval-table">
      <thead><tr><th scope="col">Against MMR (old live search)</th><th scope="col">All {data.golden_set.questions}</th><th scope="col">Held out ({data.retrieval.held_out.questions})</th></tr></thead>
      <tbody>
        {data.retrieval.against_live.map((row) => {
          const other = heldOut.get(`${row.method}/${row.variant}`);
          return (
            <tr key={`${row.method}/${row.variant}`}>
              <th scope="row">{methodLabel(row.method)}{row.variant !== "question" && `, ${variantLabel(row.variant)}`}</th>
              <td>{formatInterval(row)}</td>
              <td>{other ? formatInterval(other) : "-"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The worked example: the embedding ranking, the BM25 ranking, and their RRF merge. */
export function RankedLists() {
  const { dense, keyword, hybrid } = data.retrieval.example;
  return (
    <div className="eval-rankings">
      <section>
        <h4>Embedding search (meaning)</h4>
        <ol>{dense.map((c) => <li key={chunkName(c)} data-relevant={c.relevant || undefined}><span>{chunkName(c)}</span><small>{c.similarity.toFixed(3)}</small></li>)}</ol>
        <p>Cosine similarity. The answer chunk is 6th, one place too low.</p>
      </section>
      <section>
        <h4>BM25 (exact words)</h4>
        <ol>{keyword.map((c) => <li key={chunkName(c)} data-relevant={c.relevant || undefined}><span>{chunkName(c)}</span></li>)}</ol>
        <p>Rare words such as &ldquo;RB&rdquo; carry it to 3rd.</p>
      </section>
      <section>
        <h4>Hybrid (RRF merge)</h4>
        <ol>{hybrid.map((c) => (
          <li key={chunkName(c)} data-relevant={c.relevant || undefined}>
            <span>{chunkName(c)}</span><small>{c.dense_rank ?? "-"} + {c.keyword_rank ?? "-"}</small>
          </li>
        ))}</ol>
        <p>Ranks in both lists. Good in both beats first in one.</p>
      </section>
    </div>
  );
}

/** How much each word of the example question counts in BM25. */
export function WordWeights() {
  const words = data.retrieval.example.words;
  const most = Math.max(...words.map((w) => w.idf));
  return (
    <ul className="eval-words">
      {words.map(({ word, chunks, idf }) => (
        <li key={word}>
          <code>{word}</code>
          <span className="eval-bar-track"><span style={{ width: `${(idf / most) * 100}%` }} /></span>
          <small>{idf.toFixed(2)} &middot; in {chunks} of 310 chunks</small>
        </li>
      ))}
    </ul>
  );
}

/** The RRF score of the merged top 5, computed in the open. */
export function RrfArithmetic() {
  return (
    <table className="eval-table">
      <thead><tr><th scope="col">Chunk</th><th scope="col">Embedding rank</th><th scope="col">BM25 rank</th><th scope="col">Score</th></tr></thead>
      <tbody>
        {data.retrieval.example.hybrid.map((c) => (
          <tr key={chunkName(c)} data-relevant={c.relevant || undefined}>
            <th scope="row">{chunkName(c)}</th><td>{c.dense_rank ?? "-"}</td><td>{c.keyword_rank ?? "-"}</td>
            <td>
              {[c.dense_rank, c.keyword_rank].filter((r): r is number => r !== null).map((r) => `1/(60+${r})`).join(" + ")} = {c.rrf.toFixed(4)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One generated search text, quoted the way a chat message would be. */
export function SearchText({ label, text }: { label: string; text: string }) {
  return (
    <div className="eval-search-text">
      <span>{label}</span>
      <p>{text}</p>
    </div>
  );
}

/** The example question's recorded answers from the live search and from hybrid search, with their grades. */
export function AnswerComparison() {
  const example = data.answers.example;
  return (
    <div className="eval-answers">
      {example.runs.map((run) => (
        <article key={run.run} className="eval-answer" data-grade={run.grade}>
          <header>
            <strong>{run.label}</strong>
            <span className="eval-grade">{run.grade}</span>
          </header>
          <p className="eval-chunks">Chunks given: {run.chunks.join(", ")}</p>
          <div className="eval-answer-text"><RichText text={run.answer} /></div>
          <p className="eval-reason">Grader: {run.reason}</p>
        </article>
      ))}
    </div>
  );
}

/** Graded-correct share per question type for every recorded run. */
export function AnswerNumbers() {
  const runs = data.answers.runs;
  return (
    <div className="eval-numbers">
      <h3>Graded correct</h3>
      <Bars rows={runs.map((r) => ({ label: r.label, value: r.correct, strong: r.run !== "mmr" }))} />
      {runs.filter((r) => r.gain).map((r) => <p key={r.run} className="eval-note">{r.label} against MMR: {formatInterval(r.gain!)}</p>)}
      <h3>By question type</h3>
      <table className="eval-table">
        <thead><tr><th scope="col">Type</th>{runs.map((r) => <th key={r.run} scope="col">{r.label}</th>)}</tr></thead>
        <tbody>
          {questionTypes.map(({ key, label }) => (
            <tr key={key}><th scope="row">{label}</th>{runs.map((r) => <td key={r.run}>{r.by_type[key]}%</td>)}</tr>
          ))}
        </tbody>
      </table>
      <h3>Every run</h3>
      <table className="eval-table">
        <thead><tr><th scope="col"></th>{runs.map((r) => <th key={r.run} scope="col">{r.label}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Answer chunks reached the model</th>{runs.map((r) => <td key={r.run}>{r.retrieval}%</td>)}</tr>
          <tr><th scope="row">Key facts found</th>{runs.map((r) => <td key={r.run}>{r.key_facts}%</td>)}</tr>
          <tr><th scope="row">Grader agrees with fact check</th>{runs.map((r) => <td key={r.run}>{r.agreement.agree} of {r.agreement.decisive}</td>)}</tr>
          <tr><th scope="row">Input tokens per answer</th>{runs.map((r) => <td key={r.run}>{r.input_tokens.toLocaleString("en-US")}</td>)}</tr>
          <tr><th scope="row">Figures sent, cited</th>{runs.map((r) => <td key={r.run}>{r.figures_sent}, {r.figures_cited}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

const cardFields: [string, string][] = [
  ["vin_min_v", "Vin min"], ["vin_max_v", "Vin max"], ["vout_min_v", "Vout min"], ["vout_max_v", "Vout max"],
  ["iout_max_a", "Iout max (A)"], ["headroom_v", "Headroom (V)"], ["temp_min_c", "Min °C"], ["temp_max_c", "Max °C"],
];

/** The TLV1117's spec card: one row per version, each value with the chunk it came from. */
export function SpecCard() {
  const { card } = data.selection;
  return (
    <div className="eval-grid-scroll">
      <table className="eval-table eval-card">
        <caption>{card.part} spec card ({card.kind}); hover a value to see the chunk it came from</caption>
        <thead><tr><th scope="col">Version</th>{cardFields.map(([, label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {card.variants.map((variant) => {
            const name = String(variant.name);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                {cardFields.map(([field]) => {
                  const source = card.evidence[`${name}.${field}`];
                  return <td key={field} title={source === undefined ? "Not stated" : `From chunk ${source}`}>{variant[field] ?? "-"}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The need extracted from one selection question, and the checks every version went through. */
export function SelectionWalkthrough() {
  const { example } = data.selection;
  const need = example.need;
  const output = need.vout_min_v === need.vout_max_v ? `${need.vout_min_v} V` : `${need.vout_min_v} to ${need.vout_max_v} V`;
  return (
    <>
      <div className="eval-need">
        <span>Need</span>
        <p>Regulator, Vin {need.vin_v} V, Vout {output}, {need.iout_a} A{need.prefer ? `, prefer ${need.prefer}` : ""}</p>
      </div>
      <ul className="eval-verdicts">
        {example.verdicts.map((v) => (
          <li key={v.name} data-passes={v.passes}>
            <strong>{v.passes ? "Pass" : "Fail"}</strong>
            <span>{v.name}</span>
            <small>{v.reasons.join("; ") || `fits; about ${v.heat_w} W of heat`}</small>
          </li>
        ))}
      </ul>
      <p className="eval-note">Chosen: {example.chosen.join(", ")}.</p>
    </>
  );
}

/** Whether the selector chose the expected parts on each selection question. */
export function SelectionNumbers() {
  const { outcomes } = data.selection;
  return (
    <div className="eval-numbers">
      <h3>Right on {outcomes.filter((o) => o.right).length} of {outcomes.length} selection questions</h3>
      <ul className="eval-outcomes">
        {outcomes.map((o) => (
          <li key={o.id} data-right={o.right}>
            <p>{o.question}</p>
            <small>Chose {o.chosen.join(", ")}; expected {o.expected.join(", ")}</small>
          </li>
        ))}
      </ul>
      <p className="eval-note">Hybrid search on the chosen datasheets gets every candidate&rsquo;s deciding chunk into the top 5 on only {strategy("hybrid, chosen docs", "question").by_type.selection}% of these.</p>
    </div>
  );
}
