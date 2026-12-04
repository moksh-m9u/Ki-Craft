/**
 * Figures for the answer sections: the answer overview, one question's answers compared, the runs' numbers, and the
 * reference-free judge's ROC.
 */

"use client";

import { RichText } from "@/features/evidence/rich-text";
import { data, formatInterval, questionTypes, type QuestionType } from "../data";
import { methodTone, ToneLegend, Bars } from "./shared";

/** Answer correctness by question type for MMR and hybrid search, the two runs over the whole library. */
export function AnswerOverview() {
  const runs = data.answers.runs.filter(({ run }) => run === "mmr" || run === "hybrid");
  const groups: { key: QuestionType | "all"; label: string; count: number }[] = [
    { key: "all", label: "All questions", count: data.answers.questions },
    ...questionTypes.map(({ key, label }) => ({ key, label, count: data.golden_set.by_type[key] })),
  ];
  return (
    <figure className="eval-figure eval-overview">
      <h3>Answer correctness, by question type</h3>
      <ToneLegend tones={[["baseline", "MMR, the old live search"], ["hybrid", "Hybrid search"]]} />
      {groups.map(({ key, label, count }) => (
        <div key={key} className="eval-overview-group">
          <h4>{label} <span>({count})</span></h4>
          <Bars rows={runs.map((r) => ({
            label: r.run === "mmr" ? "MMR" : "Hybrid", value: key === "all" ? r.correct : r.by_type[key], tone: methodTone(r.run),
          }))} />
        </div>
      ))}
      <figcaption>
              Real answers graded correct against the expected answer by {data.answers.grader}, with each search over the whole
              library.
            </figcaption>
    </figure>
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
    <div className="eval-numbers" id="answer-results">
      <h3>Answer correctness</h3>
      <Bars rows={runs.map((r) => ({ label: r.label, value: r.correct, tone: methodTone(r.run) }))} />
      {runs.filter((r) => r.gain).map((r) => <p key={r.run} className="eval-note">{r.label} against MMR: {formatInterval(r.gain!)}</p>)}
      <p className="eval-note">By question type: see <a href="#results">results at a glance</a> at the top of the page.</p>
      <h3>Every run</h3>
      <table className="eval-table">
        <thead><tr><th scope="col"></th>{runs.map((r) => <th key={r.run} scope="col">{r.label}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Answer chunks reached the model</th>{runs.map((r) => <td key={r.run}>{r.retrieval}%</td>)}</tr>
          <tr><th scope="row">Key facts found</th>{runs.map((r) => <td key={r.run}>{r.key_facts}%</td>)}</tr>
          <tr>
                      <th scope="row">Grader agrees with fact check</th>
                      {runs.map((r) => (
                        <td key={r.run}>
                          {r.agreement.agree} of {r.agreement.decisive}
                        </td>
                      ))}
                    </tr>
          <tr>
                      <th scope="row">Input tokens per answer</th>
                      {runs.map((r) => (
                        <td key={r.run}>{r.input_tokens.toLocaleString("en-US")}</td>
                      ))}
                    </tr>
          <tr><th scope="row">Figures sent, cited</th>{runs.map((r) => <td key={r.run}>{r.figures_sent}, {r.figures_cited}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * ROC points of the reference-free judge (kaushik-harsh-99/Qwen3.5-2B-RAG-Decision, revision bd32c68), as
 * [false positive rate, true positive rate].
 *
 * Its scores of the 81 recorded MMR answers (results file removed in commit 1357b31, still in 009f313) against labels made
 * on 3 December 2026: each answer re-graded by the current reference-based grader, and each retrieval hit recomputed with today's rules.
 */
const judgeRoc = {
  relevance: [
    [0, 0], [0, 0.098], [0.133, 0.471], [0.167, 0.569], [0.2, 0.667], [0.3, 0.765], [0.3, 0.863], [0.333, 0.902],
    [0.367, 0.922], [0.467, 0.941], [0.9, 0.98], [0.967, 1], [1, 1],
  ],
  correctness: [
    [0, 0], [0, 0.08], [0.032, 0.1], [0.065, 0.14], [0.065, 0.24], [0.097, 0.3], [0.097, 0.32], [0.129, 0.34],
    [0.226, 0.36], [0.226, 0.4], [0.258, 0.42], [0.258, 0.5], [0.29, 0.5], [0.29, 0.52], [0.355, 0.66], [0.419, 0.72],
    [0.452, 0.74], [0.516, 0.76], [0.548, 0.8], [0.742, 0.86], [0.774, 0.88], [0.806, 0.88], [0.968, 0.96], [1, 0.96],
    [1, 1],
  ],
};

/** The judge's two ROC curves: how well its context-relevance and answer-correctness scores separate what they should. */
export function JudgeRoc() {
  const size = 240, left = 54, top = 12;
  const point = ([x, y]: number[]) => `${left + x * size},${top + (1 - y) * size}`;
  const line = (points: number[][]) => points.map(point).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <figure className="eval-figure eval-overview">
      <h3>ROC curves of the reference-free judge</h3>
      <ul className="eval-chart-legend eval-roc-legend">
        <li data-line="relevance">Context relevance score, against &ldquo;search found the evidence&rdquo;: AUC 0.82</li>
        <li data-line="correctness">Answer correctness score, against &ldquo;the answer was right&rdquo;: AUC 0.67</li>
        <li data-line="chance">Chance: AUC 0.50</li>
      </ul>
      <svg className="eval-roc" viewBox={`0 0 ${left + size + 16} ${top + size + 44}`} role="img"
        aria-label={
                  "ROC curves: the context relevance score separates retrieval hits from misses with AUC 0.82; the answer correctness " +
                  "score separates right from wrong answers with AUC 0.67; chance is 0.50."
                }>
        {ticks.map((t) => <g key={t}>
          <line className="eval-roc-grid" x1={left} x2={left + size} y1={top + (1 - t) * size} y2={top + (1 - t) * size} />
          <line className="eval-roc-grid" x1={left + t * size} x2={left + t * size} y1={top} y2={top + size} />
          <text className="eval-roc-tick" x={left - 6} y={top + (1 - t) * size + 4} textAnchor="end">{t * 100}%</text>
          <text className="eval-roc-tick" x={left + t * size} y={top + size + 16} textAnchor="middle">{t * 100}%</text>
        </g>)}
        <polygon className="eval-roc-area" points={`${line(judgeRoc.relevance)} ${point([1, 0])}`} />
        <line className="eval-roc-chance" x1={left} y1={top + size} x2={left + size} y2={top} />
        <polyline className="eval-roc-correctness" points={line(judgeRoc.correctness)} />
        <polyline className="eval-roc-relevance" points={line(judgeRoc.relevance)} />
        <text className="eval-roc-axis" x={left + size / 2} y={top + size + 36} textAnchor="middle">
                  False positive rate: bad cases it passes
                </text>
        <text className="eval-roc-axis" transform={`translate(12 ${top + size / 2}) rotate(-90)`} textAnchor="middle">
                  True positive rate: good cases it passes
                </text>
      </svg>
      <figcaption>
        Each curve moves the judge&rsquo;s cutoff from strict (bottom left) to lenient (top right). The shaded area under the
                blue curve is its
        AUC: the chance that a random good case scores above a random bad one. 81 answers from the old MMR search; labels from the current
        grader and today&rsquo;s hit rule.
      </figcaption>
    </figure>
  );
}
