/** The answer sections: how answers were recorded and graded. */

import { data, formatInterval } from "../data";
import { AnswerComparison, AnswerNumbers } from "../figures/answers";
import type { Section } from "./types";

const live = data.answers.runs[0];
const hybridRun = data.answers.runs[1];

export const answers: Section[] = [
  {
    id: "recording", group: "Answers", title: "Recording answers", status: "method",
    ask: "Does better search actually give better answers?",
    verdict: `Yes. On the same ${data.answers.questions} questions, answers graded correct rose from ${live.correct}% to ` +
      `${hybridRun.correct}%: ${formatInterval(hybridRun.gain!)}.`,
    body: <>
      <p>
        Finding the right chunk is only useful if the answer improves, so every question was answered three times through the real answer
        path: MMR (then the live search), hybrid search, and hybrid search on the named datasheets, with Gemini 3.5 Flash-Lite
                writing each answer from
        the 5 chunks and up to 3 of their figures. Every answer is saved with the chunks and figures the model saw, its
                citations and its token
        counts.
      </p>
      <p>The example question, answered both ways:</p>
      <AnswerComparison />
      <p>
        MMR never gave the model chunk 8, so the model honestly said the value is not stated; hybrid search gave it chunk 8 and it
        answered. Tables gain most (from {live.by_type.table}% to {hybridRun.by_type.table}%). Figure questions stay near half: in{" "}
        {hybridRun.figure_cut.join(" and ")}, search found the right chunk but it ranked 4th or 5th, and the 3-figure limit, which takes
        figures in chunk order, cut its figure.
      </p>
    </>,
    numbers: <AnswerNumbers />,
  },
  {
    id: "grading", group: "Answers", title: "Grading answers", status: "method",
    ask: "Who decides whether an answer is correct?",
    verdict: "A small local model grades each answer against the expected one, a plain code check looks for the key values, " +
        "and a person reads every case where they disagree.",
    body: <>
      <p>
        Two checks run on every answer. Neither is trusted alone:
      </p>
      <ul>
        <li>
          <strong>A model grader.</strong> Qwen3.5-4B runs on a laptop with Apple&rsquo;s MLX and grades each answer correct, partial or
          incorrect against the expected answer, with a one-sentence reason. It is asked only &ldquo;does this agree with the
          reference?&rdquo;, which a small model does well, and it gives the same grade on every run.
        </li>
        <li>
          <strong>A key-fact check</strong> in plain code. Each question lists the values a correct answer must contain, such as
          {data.answers.example.key_facts.map((fact) => `“${fact}”`).join(", ")}. The check normalises units, LaTeX and spacing,
                    matches only whole
          values (24 is not found inside 240), and accepts 0.8 A as 800 mA.
        </li>
      </ul>
      <p>
        Where the fact check is decisive (all facts found, or none), the two agree on {hybridRun.agreement.agree} of{" "}
        {hybridRun.agreement.decisive} hybrid answers. Each catches mistakes the other cannot: string matching cannot tell that a value
        belongs to the wrong part, and the model sometimes credits a value the answer never states. The disagreements are
                what a person reads.
      </p>
      <p>
        Every saved grade carries a fingerprint of its exact prompt and grader, so a grade is redone whenever the answer, the
                question or the
        grader changes, and every recorded answer carries a fingerprint of the whole library, so a corrected datasheet means the answers
        are recorded again.
      </p>
      <p>See the <a href="#answer-results">answer results</a> for correctness, key facts and grader agreement across runs.</p>
    </>,
  },
];
