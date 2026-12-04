/** The first and last sections: what the evaluation measured, and what shipped and what is next. */

import { data, strategy } from "../data";
import { StrategyGrid, IntervalList } from "../figures/retrieval";
import type { Section } from "./types";

const pct = (method: string, variant = "question") => `${strategy(method, variant).all}%`;
const live = data.answers.runs[0];
const hybridRun = data.answers.runs[1];
const counts = data.golden_set.by_type;

export const startHere: Section[] = [
  {
    id: "overview", group: "Start here", title: "What we measured", status: "method",
    ask: "How do you know which search works best?",
    verdict: `Across the full library, hybrid search raised answer correctness from ${live.correct}% to ${hybridRun.correct}% ` +
      `and retrieval hit rate at 5 from ${pct("mmr 0.5 (live)")} to ${pct("hybrid")}.`,
    body: <>
      <p>
        Every idea on this page was measured on the same <strong>golden set</strong>: {data.golden_set.questions} questions about the six
        datasheets in the library, each with its expected answer and the chunks of the datasheet that hold it. They cover {counts.text} text
        questions, {counts.table} answered from tables, {counts.figure} from figures, {counts.not_stated} whose honest answer is
        &ldquo;the datasheet does not say&rdquo;, and {counts.selection} that ask which part to choose. The owner reviewed
                every question, and an
        audit checked them against the PDFs.
      </p>
      <p>
        Search is scored without any model: a question is a <strong>hit</strong> when a chunk holding its answer is among the 5
                chunks the model
        receives. A selection question needs one from every candidate datasheet, and an answer split across chunks needs all of them.
        Answers are recorded through the real answer path and graded against the expected answer.
      </p>
      <p>
              The grid shows every search method (rows) with every way of phrasing the search (columns). Pick a question type to
              see where each one wins.
            </p>
      <StrategyGrid />
    </>,
    numbers: <div className="eval-numbers" id="retrieval-gains">
      <h3>Which gains are real</h3>
      <p className="eval-note">Each gain is paired: the same questions, before and after. The interval is the range of gains a
        different but similar set of questions would likely show; when it stays above zero, the gain is not luck. Held out: the
        questions the rewriting prompts were never tried on.</p>
      <IntervalList />
    </div>,
  },
];

export const whereItLeads: Section[] = [
  {
    id: "next", group: "Where it leads", title: "What shipped, and what is next", status: "kept",
    ask: "So what changed in KiCraft?",
    verdict: "Hybrid search inside Postgres is the live search since 3 December 2026, with no extra model call per question. " +
        "Keeping it to the datasheets the user chose comes next.",
    body: <>
      <p>
        On 3 December 2026 the live search moved from MMR to hybrid search inside the database: pgvector for the embedding half, and the
        BM25 formula written in SQL for the keyword half, over each chunk&rsquo;s words stored in a column Postgres keeps up
                to date. The two
        rankings are merged with RRF. Before it went live it was run on this same golden set: it finds the answer for{" "}
        {pct("hybrid")} of questions, exactly as measured here, with the same top 5 chunks on 81 of 82 questions.
      </p>
      <p>
        Next is keeping the search to the datasheets the user chose ({pct("hybrid, chosen docs")} here), which needs queries scoped to
        documents, part of uploading your own PDFs.
      </p>
      <p>
        Query rewriting and HyDE are not worth a model call per question here. Figures are the next limit: the figure cap cuts some
        found figures, and figure questions stay near half even when search succeeds.
      </p>
      <p>See the <a href="#retrieval-gains">retrieval gains over MMR</a> and their confidence intervals.</p>
    </>,
  },
];
