/** Figures for the search sections: the strategy grid, method and query-variant numbers, intervals, and the worked hybrid example. */

"use client";

import { useState, type CSSProperties } from "react";
import {
  chunkName,
  data,
  formatInterval,
  methodLabel,
  methods,
  questionTypes,
  strategy,
  variantLabel,
  variants,
  type QuestionType,
} from "../data";
import { methodTone, ToneLegend, Bars } from "./shared";

/** Shade a percentage cell on a five-step blue scale (evaluation.css, --heat-1 to --heat-5), so the best strategies stand out. */
function shade(value: number): CSSProperties {
  // Steps of 10 points from 55%, where almost every strategy lies, so 63% (MMR) and 76% (similarity) look different.
  const step = value < 55 ? 1 : value < 65 ? 2 : value < 75 ? 3 : value < 85 ? 4 : 5;
  return { background: `var(--heat-${step})`, color: `var(--heat-ink-${step})` };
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
    <figure className="eval-figure" id="retrieval-matrix">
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
        Share of questions whose answer chunks are among the {data.retrieval.final_k} the model receives. Outlined: MMR, the old live
                search, and the best with no
        model call. &ldquo;Similarity, 8 chunks&rdquo; gives the model 8 chunks, so it is not a fair match for the others. Not stated
                and selection have 13 and 6
        questions, so one question moves them by 8 and 17 points.
      </figcaption>
    </figure>
  );
}

/** Retrieval hit rate at 5 for every search method, searching with the question as typed, lowest first. */
export function MethodOverview() {
  const rows = methods
    .map((m) => ({ label: m.label, value: strategy(m.key, "question").all, tone: methodTone(m.key) }))
    .sort((a, b) => a.value - b.value);
  return (
    <figure className="eval-figure eval-overview">
      <h3>Retrieval hit rate at 5, by search method</h3>
      <ToneLegend tones={[["hybrid", "Hybrid search"], ["baseline", "MMR, the old live search"], ["other", "Other methods"]]} />
      <Bars rows={rows} />
      <figcaption>
              Share of the {data.golden_set.questions} questions whose answer chunk is among the {data.retrieval.final_k} chunks
              the model receives, searching with the question as typed.
            </figcaption>
    </figure>
  );
}

/** One method's hit rate per question type, searched with the question as typed. */
export function MethodNumbers({ method }: { method: string }) {
  const row = strategy(method, "question");
  const baseline = strategy("mmr 0.5 (live)", "question");
  return (
    <div className="eval-numbers">
      <h3>Answer chunk reaches the model</h3>
      <Bars rows={[
        { label: "All questions", value: row.all, strong: true },
        ...questionTypes.map(({ key, label }) => ({ label, value: row.by_type[key] ?? 0 })),
      ]} />
      {method !== "mmr 0.5 (live)" && <p className="eval-note">MMR baseline hit rate is {baseline.all}% on all questions.</p>}
    </div>
  );
}

/** One query variant against the question as typed, for every method. */
export function VariantNumbers({ variant }: { variant: string }) {
  return (
    <div className="eval-numbers">
      <h3>{variantLabel(variant)} against the question as typed</h3>
      <table className="eval-table">
        <thead>
                  <tr>
                    <th scope="col">Method</th>
                    <th scope="col">Question</th>
                    <th scope="col">{variantLabel(variant)}</th>
                    <th scope="col">Change</th>
                  </tr>
                </thead>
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
      <thead>
                <tr>
                  <th scope="col">Against MMR (old live search)</th>
                  <th scope="col">All {data.golden_set.questions}</th>
                  <th scope="col">Held out ({data.retrieval.held_out.questions})</th>
                </tr>
              </thead>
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
        <ol>
                  {dense.map((c) => (
                    <li key={chunkName(c)} data-relevant={c.relevant || undefined}>
                      <span>{chunkName(c)}</span>
                      <small>{c.similarity.toFixed(3)}</small>
                    </li>
                  ))}
                </ol>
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
      <thead>
              <tr>
                <th scope="col">Chunk</th>
                <th scope="col">Embedding rank</th>
                <th scope="col">BM25 rank</th>
                <th scope="col">Score</th>
              </tr>
            </thead>
      <tbody>
        {data.retrieval.example.hybrid.map((c) => (
          <tr key={chunkName(c)} data-relevant={c.relevant || undefined}>
            <th scope="row">{chunkName(c)}</th><td>{c.dense_rank ?? "-"}</td><td>{c.keyword_rank ?? "-"}</td>
            <td>
              {[c.dense_rank, c.keyword_rank].filter((r): r is number => r !== null).map((r) => `1/(60+${r})`).join(" + ")}{" "}
                            = {c.rrf.toFixed(4)}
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
