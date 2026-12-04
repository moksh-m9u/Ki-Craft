/** Approaches tried and dropped: a judge with no reference, and learned weights. */

import { data } from "../data";
import { JudgeRoc } from "../figures/answers";
import type { Section } from "./types";


export const dropped: Section[] = [
  {
    id: "dropped-judge", group: "Tried and dropped", title: "A judge with no reference", status: "dropped",
    ask: "Why not let a fine-tuned model judge answers on its own?",
    verdict: "Its correctness score told right answers from wrong ones only a little better than chance (AUC 0.67), " +
        "though it did tell when search had missed the evidence (AUC 0.82).",
    body: <>
      <p>
        <strong>The model.</strong> <code>kaushik-harsh-99/Qwen3.5-2B-RAG-Decision</code>, built by Harsh Kaushik, is
                Qwen3.5-2B fine-tuned to
        grade multimodal RAG answers. It reads the question, the retrieved evidence (text and figures) and the answer, and in
                one pass returns
        a score from 0 to 1 for up to 26 criteria, among them context relevance, faithfulness, answer correctness,
                citation accuracy and visual
        grounding. It needs no expected answer and runs on a laptop.
      </p>
      <p>
        <strong>Why it looked promising.</strong> A judge that needs no reference can score any answer, including questions from real users
        that nobody has written an expected answer for, at no API cost, and it reads figures as well as text. If it
                worked, every live answer
        could be checked, not only the {data.golden_set.questions} in the golden set.
      </p>
      <p>
        <strong>How it was tested.</strong> It scored the answers recorded with the old MMR search, using its own prompt layout and
        calibration. Each score was then compared with a label already trusted: whether the reference-based grader marked the
                answer correct,
        and whether search had found a chunk holding the answer. The ROC curve below shows how well a score separates the two sides of a
        label at every cutoff, and the AUC sums it up: the chance a random good case scores above a random bad one, where
                0.5 is a coin toss.
      </p>
      <p>
        <strong>Why it was dropped.</strong> Its correctness score reached an AUC of only 0.67 (95% interval 0.54 to 0.78),
                while its context
        relevance score reached 0.82 against the evidence being found. Without a reference it cannot know the true value, so it reads the
        signs it can see: an answer that hedges or says the datasheet does not state the value looks unsupported, and those are mostly
        the answers whose evidence search missed. A confident answer with the wrong value or the wrong part looks fine. It
                learned to judge the
        evidence, not the answer. The golden set already holds a reference for every question, so a small model comparing the answer with it
        grades correctness far better, and replaced the judge.
      </p>
    </>,
    numbers: <JudgeRoc />,
  },
  {
    id: "dropped-weights", group: "Tried and dropped", title: "Learned weights", status: "dropped",
    ask: "Could a learned blend of every ranking beat plain hybrid search?",
    verdict: "No. Weights tuned on these questions looked 2 to 5 points better, but on questions they had not seen they " +
        "matched or trailed plain hybrid.",
    body: <>
      <p>
        <strong>The idea.</strong> Every phrasing (the question, rewrite, HyDE, summary HyDE, and the three &ldquo;Q + &rdquo;
                texts) was searched
        both ways, by embedding and by BM25, giving 14 rankings per question. Hybrid search merges two of them with equal
                weight in the RRF sum.
        Here each of the 14 got its own weight, found two ways: a search over weights from 0 to 3, and logistic regression, which learns
        weights from labelled examples (chunks that hold the answer against chunks that do not).
      </p>
      <p>
        <strong>Why it looked promising.</strong> No single phrasing wins everywhere: in the grid above, different query variants lead on
        different question types. A learned blend could take each ranking where it is strong and ignore it where it is weak, and weighted
        fusion of this kind is a standard step in production search.
      </p>
      <p>
        <strong>How it was tested.</strong> Weights fitted on all {data.golden_set.questions} questions and scored on the same
                ones always look
        good, because they learn these particular questions. So each was fitted on four fifths of the questions and scored on the
                fifth it never
        saw, rotating until every question had been held out (cross-validation, repeated four times).
      </p>
      <p>
        <strong>Why it was dropped.</strong> Tuned and scored on the same questions, the weights reached 90 to 92%. On unseen questions they
        matched or fell below plain hybrid, logistic regression clearly so, and the &ldquo;best&rdquo; weights changed completely from one
        setting to the next, which is what fitting noise looks like. With about 100 labelled answer chunks, 14 weights cannot be learned
        reliably. The idea is worth trying again once the question set is far larger.
      </p>
    </>,
    numbers: <div className="eval-numbers">
      <h3>Hit rate on unseen questions</h3>
      <table className="eval-table">
        <thead><tr><th scope="col"></th><th scope="col">All</th><th scope="col">Named</th><th scope="col">Chosen</th></tr></thead>
        <tbody>
          <tr><th scope="row">Hybrid, question</th><td>85.4%</td><td>86.6%</td><td>89.0%</td></tr>
          <tr><th scope="row">Hybrid, Q + HyDE</th><td>87.8%</td><td>86.6%</td><td>87.8%</td></tr>
          <tr><th scope="row">Searched weights</th><td>88.4%</td><td>85.4%</td><td>87.2%</td></tr>
          <tr><th scope="row">Logistic regression</th><td>82.9%</td><td>79.3%</td><td>80.5%</td></tr>
          <tr><th scope="row">Weights tuned and scored on the same questions</th><td>90.2%</td><td>90.2%</td><td>91.5%</td></tr>
        </tbody>
      </table>
      <p className="eval-note">
              The last row is not a result: it is what memorising the questions looks like. Run once by hand on 2 December
              2026; the script was not kept.
            </p>
    </div>,
  },
];
