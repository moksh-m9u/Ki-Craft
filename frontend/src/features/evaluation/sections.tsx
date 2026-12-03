/** Every approach the evaluation tried: the question it answers, the explanation with its example, the result, and its numbers. */

import type { ReactNode } from "react";
import { data, formatInterval, strategy } from "./data";
import {
  AnswerComparison, AnswerNumbers, Bars, IntervalList, MethodNumbers, RankedLists, RrfArithmetic, SearchText, SelectionNumbers,
  JudgeRoc, SelectionWalkthrough, SpecCard, StrategyGrid, VariantNumbers, WordWeights,
} from "./figures";

export type Section = {
  id: string;
  /** The sidebar group the section is listed under. */
  group: string;
  /** Its name in the sidebar. */
  title: string;
  /** The question the section answers, shown under its title. */
  ask: string;
  /** The result in one line, shown under the explanation. */
  verdict: string;
  /** Whether the approach is live, kept, dropped, the old live search everything is measured against, or a method of measuring. */
  status: "live" | "kept" | "dropped" | "baseline" | "method";
  body: ReactNode;
  /** The results shown at the end of the section, when it has its own figures or tables. */
  numbers?: ReactNode;
};

const example = data.retrieval.example;
const pct = (method: string, variant = "question") => `${strategy(method, variant).all}%`;
const live = data.answers.runs[0];
const hybridRun = data.answers.runs[1];
const counts = data.golden_set.by_type;

export const sections: Section[] = [
  {
    id: "overview", group: "Start here", title: "What we measured", status: "method",
    ask: "How do you know which search works best?",
    verdict: `Across the full library, hybrid search raised answer correctness from ${live.correct}% to ${hybridRun.correct}% and retrieval hit rate at 5 from ${pct("mmr 0.5 (live)")} to ${pct("hybrid")}.`,
    body: <>
      <p>
        Every idea on this page was measured on the same <strong>golden set</strong>: {data.golden_set.questions} questions about the six
        datasheets in the library, each with its expected answer and the chunks of the datasheet that hold it. They cover {counts.text} text
        questions, {counts.table} answered from tables, {counts.figure} from figures, {counts.not_stated} whose honest answer is
        &ldquo;the datasheet does not say&rdquo;, and {counts.selection} that ask which part to choose. The owner reviewed every question, and an
        audit checked them against the PDFs.
      </p>
      <p>
        Search is scored without any model: a question is a <strong>hit</strong> when a chunk holding its answer is among the 5 chunks the model
        receives. A selection question needs one from every candidate datasheet, and an answer split across chunks needs all of them.
        Answers are recorded through the real answer path and graded against the expected answer.
      </p>
      <p>The grid shows every search method (rows) with every way of phrasing the search (columns). Pick a question type to see where each one wins.</p>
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
  {
    id: "similarity", group: "Search methods", title: "Similarity (embedding)", status: "method",
    ask: "What is embedding search, and where does it fail?",
    verdict: `${pct("similarity")} of questions. Strong on meaning, weak on exact part numbers and on questions whose answer is "not stated".`,
    body: <>
      <p>
        At ingestion, a vision model wrote a summary of every chunk, and IBM&rsquo;s Granite embedding model turned each summary into a
        list of 768 numbers that captures its meaning. A question is turned into the same kind of list, and the chunks whose lists point in
        the most similar direction (cosine similarity) come first. The top 5 go to the model.
      </p>
      <p>
        Because it matches meaning, &ldquo;largest&rdquo; can find &ldquo;maximum&rdquo;. But every LM555 chunk is about the LM555, so they all
        look alike: for <em>{example.question}</em> the five most similar chunks score between {example.dense[4].similarity.toFixed(3)} and{" "}
        {example.dense[0].similarity.toFixed(3)}, and the chunk with the answer is 6th at {example.dense[5].similarity.toFixed(3)}, just out of reach.
      </p>
      <p>
        Giving the model 8 chunks instead of 5 lifts it to {pct("similarity, 8 chunks")}, at the cost of a longer prompt every time; the
        other methods get there with 5.
      </p>
    </>,
    numbers: <MethodNumbers method="similarity" />,
  },
  {
    id: "mmr", group: "Search methods", title: "MMR (old live search)", status: "baseline",
    ask: "Why did the old live search, MMR, score lowest?",
    verdict: `${pct("mmr 0.5 (live)")} of questions, the lowest of all methods. Less variety (λ 0.9) gives ${pct("mmr 0.9")}.`,
    body: <>
      <p>
        Maximal Marginal Relevance takes the 20 nearest chunks and picks 5 of them one at a time, each time balancing how relevant a chunk
        is against how different it is from the chunks already picked. The setting λ = 0.5 gives the two equal weight. It is meant to
        avoid five near-copies of the same passage.
      </p>
      <p>
        Datasheets are the wrong shape for it. Each one has 29 to 77 chunks about the same part, so the answer chunk usually has close
        neighbours, and pushing for variety swaps it for a neighbour that says something else. Tables suffer most: MMR
        finds the answer for {strategy("mmr 0.5 (live)", "question").by_type.table}% of table questions, against{" "}
        {strategy("similarity", "question").by_type.table}% for plain similarity.
      </p>
    </>,
    numbers: <MethodNumbers method="mmr 0.5 (live)" />,
  },
  {
    id: "keyword", group: "Search methods", title: "Keyword (BM25)", status: "method",
    ask: "How does keyword search (BM25) decide which chunk matches?",
    verdict: `${pct("keyword")} of questions, and ${strategy("keyword", "question").by_type.not_stated}% of "not stated" questions against ${strategy("similarity", "question").by_type.not_stated}% for embeddings.`,
    body: <>
      <p>
        BM25 scores a chunk by the words it shares with the question, over the chunk&rsquo;s summary, its original text and its tables. Three
        things set how much each shared word counts:
      </p>
      <ol>
        <li><strong>Rarity.</strong> A word found in few chunks says a lot; a word in almost every chunk says almost nothing. Every word counts, but rare ones count far more.</li>
        <li><strong>Repeats, with diminishing returns.</strong> Saying &ldquo;RB&rdquo; five times scores more than once, but not five times as much.</li>
        <li><strong>Length.</strong> A long chunk mentions everything a little, so its scores are scaled down.</li>
      </ol>
      <p>How much each word of the example question counts, across the 310 chunks:</p>
      <WordWeights />
      <p>
        &ldquo;Largest&rdquo; counts for nothing: no chunk uses it, because the datasheet says &ldquo;maximum&rdquo;. Keyword search cannot see synonyms;
        embedding search can. That is why the two are combined.
      </p>
    </>,
    numbers: <MethodNumbers method="keyword" />,
  },
  {
    id: "hybrid", group: "Search methods", title: "Hybrid (RRF)", status: "live",
    ask: "What does hybrid search combine, and how?",
    verdict: `${pct("hybrid")} of questions with no model call: ${formatInterval(data.retrieval.against_live[0])} over MMR, the old live search. Live in KiCraft since 3 December 2026.`,
    body: <>
      <p>
        Hybrid search runs embedding search and keyword search separately, then merges their two rankings with
        <strong> Reciprocal Rank Fusion</strong>. Each chunk earns 1 / (60 + its rank) from each list it appears in (the top 50 of each), and the two
        are added. Only positions are used, never the raw scores, so a cosine of 0.82 never has to be compared with a BM25 score of 14.
      </p>
      <p>Worked through on <em>{example.question}</em> The answer is in chunk 8 of the LM555 datasheet (marked):</p>
      <RankedLists />
      <RrfArithmetic />
      <p>
        Chunk 8 is only 6th by meaning and 3rd by words, yet it comes first, because it is good in both lists. A chunk that tops one list but
        is far down the other loses to it. The constant 60, from the original RRF paper, flattens the curve so that agreement between the
        two lists matters more than either list&rsquo;s first place. The two methods fail on different questions, and each rescues the
        other&rsquo;s misses.
      </p>
    </>,
    numbers: <MethodNumbers method="hybrid" />,
  },
  {
    id: "filters", group: "Search methods", title: "Datasheet filters", status: "kept",
    ask: "Does it help to search only the datasheets the question is about?",
    verdict: `Yes: ${pct("hybrid, named docs")} on the datasheets the question names, ${pct("hybrid, chosen docs")} on the ones the user chose. Forcing turns between datasheets lowers it to ${pct("hybrid, per named doc")}.`,
    body: <>
      <p>Three ways to keep the search to the right datasheets, all on top of hybrid search:</p>
      <ul>
        <li>
          <strong>Named datasheets</strong> ({pct("hybrid, named docs")}). If the question names a part, search only its datasheet. A
          datasheet matches on its number, so &ldquo;LM317T&rdquo; finds the LM317, and &ldquo;555&rdquo; finds both the LM555 and the NE555. A question
          that names no part searches everything.
        </li>
        <li>
          <strong>Chosen datasheets</strong> ({pct("hybrid, chosen docs")}). The user picks the datasheets before asking, as they will
          when they upload their own. This is the best result with no model call.
        </li>
        <li>
          <strong>Per named datasheet</strong> ({pct("hybrid, per named doc")}). When a question names several parts, take the best chunk of
          each in turn, so every part is represented. It sounds fair but spends places on weak chunks of a part that has nothing to say.
        </li>
      </ul>
      <p>The filters help most where search is easily distracted: figure questions reach {strategy("hybrid, chosen docs", "question").by_type.figure}% on the chosen datasheets.</p>
    </>,
    numbers: <div className="eval-numbers">
      <h3>Hybrid, all questions</h3>
      <Bars rows={[
        { label: "All datasheets", value: strategy("hybrid", "question").all, tone: "hybrid" },
        { label: "Per named datasheet", value: strategy("hybrid, per named doc", "question").all, tone: "hybrid" },
        { label: "Named datasheets", value: strategy("hybrid, named docs", "question").all, tone: "hybrid" },
        { label: "Chosen datasheets", value: strategy("hybrid, chosen docs", "question").all, tone: "hybrid", strong: true },
      ]} />
      <MethodNumbers method="hybrid, chosen docs" />
    </div>,
  },
  {
    id: "question", group: "Query variants", title: "The question as typed", status: "kept",
    ask: "What are query variants, and what is the baseline?",
    verdict: "The plain question is the baseline every variant is measured against, and none beat it on hybrid search by more than noise.",
    body: <>
      <p>
        A query variant changes <em>what</em> is searched for, not <em>how</em>. A language model (Gemini 3.5 Flash-Lite) rewrites the
        question in some way before the search. Each variant was generated once per question and saved, so every search method sees exactly
        the same text and the results can be reproduced. In use, each would cost one model call per question before the search could start.
      </p>
      <p>Every variant below is shown on the same question. As typed, it is:</p>
      <SearchText label="Question" text={example.question} />
      <p>Compare search methods in the <a href="#retrieval-matrix">Question column of the retrieval matrix</a>.</p>
    </>,
  },
  {
    id: "rewrite", group: "Query variants", title: "Rewrite and Q + rewrite", status: "dropped",
    ask: "Does rewriting the question into a search query help?",
    verdict: `No. Replacing the question drifts: hybrid falls from ${pct("hybrid")} to ${pct("hybrid", "rewrite")}. Keeping the question and adding the rewrite recovers it (${pct("hybrid", "q + rewrite")}), but no better.`,
    body: <>
      <p>
        <strong>Rewrite</strong> asks the model to turn the question into a keyword query with the parameter names, synonyms and units a
        datasheet would use, and searches with that alone:
      </p>
      <SearchText label="Rewrite" text={example.variants.rewrite} />
      <p>
        It added the missing &ldquo;maximum&rdquo;, but also a spread of other terms, which pull the search toward several topics at once. Table
        questions with the live search fall from {strategy("mmr 0.5 (live)", "question").by_type.table}% to {strategy("mmr 0.5 (live)", "rewrite").by_type.table}%.
      </p>
      <p>
        <strong>Q + rewrite</strong> keeps the question and adds the rewrite after it (the Query2doc approach), so the question&rsquo;s own
        words anchor the search:
      </p>
      <SearchText label="Q + rewrite" text={`${example.question} ${example.variants.rewrite}`} />
    </>,
    numbers: <VariantNumbers variant="rewrite" />,
  },
  {
    id: "hyde", group: "Query variants", title: "HyDE and Q + HyDE", status: "dropped",
    ask: "What is HyDE, and is it worth a model call per question?",
    verdict: `It helps the weaker methods (MMR 0.9: ${pct("mmr 0.9")} to ${pct("mmr 0.9", "hyde")}), not hybrid: ${pct("hybrid", "hyde")} against ${pct("hybrid")}, within noise, for a model call every time.`,
    body: <>
      <p>
        <strong>HyDE</strong> (hypothetical document embeddings) asks the model to write the passage a datasheet might contain to answer the
        question, and searches with that passage instead of the question. A made-up answer reads more like the real answer than a question
        does. The prompt asks it to leave out any value it is unsure of, so a wrong number cannot pull the search astray:
      </p>
      <SearchText label="HyDE" text={example.variants.hyde} />
      <p>
        <strong>Q + HyDE</strong> searches with the question followed by that passage. On hybrid search it scores {pct("hybrid", "q + hyde")},
        but on the datasheets the user chose, where hybrid is at its best, it adds nothing ({pct("hybrid, chosen docs", "q + hyde")} against{" "}
        {pct("hybrid, chosen docs")}). HyDE also invents parts the question never named, such as an LMC555 for &ldquo;a 555 timer&rdquo;.
      </p>
    </>,
    numbers: <VariantNumbers variant="hyde" />,
  },
  {
    id: "summary-hyde", group: "Query variants", title: "Summary HyDE", status: "dropped",
    ask: "What is summary HyDE, and why did it do worse?",
    verdict: `Worse with hybrid search: ${pct("hybrid", "summary hyde")} against ${pct("hybrid")}. The shared template of the summaries drowns out the content.`,
    body: <>
      <p>
        The index does not embed datasheet text; it embeds the vision model&rsquo;s summary of each chunk, and those summaries follow one
        template: &ldquo;This chunk details &hellip; Questions this chunk answers: 1. &hellip; 2. &hellip;&rdquo;. Summary HyDE asks the model to write
        a fake summary in that same form, on the theory that a query shaped like the stored items should match them best:
      </p>
      <SearchText label="Summary HyDE" text={example.variants.summary_hyde} />
      <p>
        It does the opposite. 212 of the 310 summaries begin &ldquo;This chunk details&rdquo;, so a query in that template matches every
        chunk&rsquo;s template rather than the right chunk&rsquo;s content. <strong>Q + summary HyDE</strong> (the question followed by the fake
        summary) softens the loss but does not remove it ({pct("hybrid", "q + summary hyde")}). The same template sits in every stored vector,
        which may blur all embedding search; testing that would mean re-embedding the library.
      </p>
    </>,
    numbers: <VariantNumbers variant="summary hyde" />,
  },
  {
    id: "fusion", group: "Query variants", title: "Fusion", status: "dropped",
    ask: "What if every phrasing is searched and the results are merged?",
    verdict: `It ties the plain question on hybrid (${pct("hybrid", "fusion")}) for three model calls and four searches per question. It does help keyword search alone (${pct("keyword", "fusion")}).`,
    body: <>
      <p>
        Fusion merges result lists, not texts. The question, the rewrite, the HyDE passage and the summary HyDE are each searched on their
        own, and their four rankings are merged with the same RRF formula hybrid search uses. A chunk that ranks well whichever way the
        question is phrased rises to the top.
      </p>
      <p>
        On keyword search alone it is a large gain, from {pct("keyword")} to {pct("keyword", "fusion")}: four phrasings bring in the
        synonyms BM25 cannot see. Hybrid search already gets most of that from its embedding half, so there it gains nothing.
      </p>
    </>,
    numbers: <VariantNumbers variant="fusion" />,
  },
  {
    id: "recording", group: "Answers", title: "Recording answers", status: "method",
    ask: "Does better search actually give better answers?",
    verdict: `Yes. On the same ${data.answers.questions} questions, answers graded correct rose from ${live.correct}% to ${hybridRun.correct}%: ${formatInterval(hybridRun.gain!)}.`,
    body: <>
      <p>
        Finding the right chunk is only useful if the answer improves, so every question was answered three times through the real answer
        path: MMR (then the live search), hybrid search, and hybrid search on the named datasheets, with Gemini 3.5 Flash-Lite writing each answer from
        the 5 chunks and up to 3 of their figures. Every answer is saved with the chunks and figures the model saw, its citations and its token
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
    verdict: "A small local model grades each answer against the expected one, a plain code check looks for the key values, and a person reads every case where they disagree.",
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
          {data.answers.example.key_facts.map((fact) => `“${fact}”`).join(", ")}. The check normalises units, LaTeX and spacing, matches only whole
          values (24 is not found inside 240), and accepts 0.8 A as 800 mA.
        </li>
      </ul>
      <p>
        Where the fact check is decisive (all facts found, or none), the two agree on {hybridRun.agreement.agree} of{" "}
        {hybridRun.agreement.decisive} hybrid answers. Each catches mistakes the other cannot: string matching cannot tell that a value
        belongs to the wrong part, and the model sometimes credits a value the answer never states. The disagreements are what a person reads.
      </p>
      <p>
        Every saved grade carries a fingerprint of its exact prompt and grader, so a grade is redone whenever the answer, the question or the
        grader changes, and every recorded answer carries a fingerprint of the whole library, so a corrected datasheet means the answers
        are recorded again.
      </p>
      <p>See the <a href="#answer-results">answer results</a> for correctness, key facts and grader agreement across runs.</p>
    </>,
  },
  {
    id: "selection", group: "Choosing parts", title: "Spec cards", status: "kept",
    ask: "Which part should I use? Why is that not a search problem?",
    verdict: `Right on ${data.selection.outcomes.filter((o) => o.right).length} of ${data.selection.outcomes.length} selection questions, by checking numbers in code rather than searching text.`,
    body: <>
      <p>
        &ldquo;{data.selection.example.question}&rdquo; is arithmetic over each part&rsquo;s ratings, and no search reliably puts every candidate
        datasheet&rsquo;s deciding chunk into 5 places. So the selector works in three steps:
      </p>
      <ol>
        <li><strong>Spec cards.</strong> Once per datasheet, the model reads every chunk and fills a table with one row per version: input and output range, current, headroom, efficiency, temperature range. Every value names the chunk it came from, and code checks the value is printed there.</li>
        <li><strong>The need.</strong> Once per question, the model turns the request into numbers.</li>
        <li><strong>The checks.</strong> Plain code compares every version with the need, says why each one fails, estimates its heat, and ranks what passes. A value a card lacks is reported as unverified, never passed.</li>
      </ol>
      <SpecCard />
      <SelectionWalkthrough />
      <p>
        The model only reads; the decision is arithmetic anyone can check line by line. Built properly, the cards become a specification
        table filled when a datasheet is uploaded.
      </p>
    </>,
    numbers: <SelectionNumbers />,
  },
  {
    id: "dropped-judge", group: "Tried and dropped", title: "A judge with no reference", status: "dropped",
    ask: "Why not let a fine-tuned model judge answers on its own?",
    verdict: "Its correctness score told right answers from wrong ones only a little better than chance (AUC 0.67), though it did tell when search had missed the evidence (AUC 0.82).",
    body: <>
      <p>
        <strong>The model.</strong> <code>kaushik-harsh-99/Qwen3.5-2B-RAG-Decision</code>, built by Harsh Kaushik, is Qwen3.5-2B fine-tuned to
        grade multimodal RAG answers. It reads the question, the retrieved evidence (text and figures) and the answer, and in one pass returns
        a score from 0 to 1 for up to 26 criteria, among them context relevance, faithfulness, answer correctness, citation accuracy and visual
        grounding. It needs no expected answer and runs on a laptop.
      </p>
      <p>
        <strong>Why it looked promising.</strong> A judge that needs no reference can score any answer, including questions from real users
        that nobody has written an expected answer for, at no API cost, and it reads figures as well as text. If it worked, every live answer
        could be checked, not only the {data.golden_set.questions} in the golden set.
      </p>
      <p>
        <strong>How it was tested.</strong> It scored the answers recorded with the old MMR search, using its own prompt layout and
        calibration. Each score was then compared with a label already trusted: whether the reference-based grader marked the answer correct,
        and whether search had found a chunk holding the answer. The ROC curve below shows how well a score separates the two sides of a
        label at every cutoff, and the AUC sums it up: the chance a random good case scores above a random bad one, where 0.5 is a coin toss.
      </p>
      <p>
        <strong>Why it was dropped.</strong> Its correctness score reached an AUC of only 0.67 (95% interval 0.54 to 0.78), while its context
        relevance score reached 0.82 against the evidence being found. Without a reference it cannot know the true value, so it reads the
        signs it can see: an answer that hedges or says the datasheet does not state the value looks unsupported, and those are mostly
        the answers whose evidence search missed. A confident answer with the wrong value or the wrong part looks fine. It learned to judge the
        evidence, not the answer. The golden set already holds a reference for every question, so a small model comparing the answer with it
        grades correctness far better, and replaced the judge.
      </p>
    </>,
    numbers: <JudgeRoc />,
  },
  {
    id: "dropped-weights", group: "Tried and dropped", title: "Learned weights", status: "dropped",
    ask: "Could a learned blend of every ranking beat plain hybrid search?",
    verdict: "No. Weights tuned on these questions looked 2 to 5 points better, but on questions they had not seen they matched or trailed plain hybrid.",
    body: <>
      <p>
        <strong>The idea.</strong> Every phrasing (the question, rewrite, HyDE, summary HyDE, and the three &ldquo;Q + &rdquo; texts) was searched
        both ways, by embedding and by BM25, giving 14 rankings per question. Hybrid search merges two of them with equal weight in the RRF sum.
        Here each of the 14 got its own weight, found two ways: a search over weights from 0 to 3, and logistic regression, which learns
        weights from labelled examples (chunks that hold the answer against chunks that do not).
      </p>
      <p>
        <strong>Why it looked promising.</strong> No single phrasing wins everywhere: in the grid above, different query variants lead on
        different question types. A learned blend could take each ranking where it is strong and ignore it where it is weak, and weighted
        fusion of this kind is a standard step in production search.
      </p>
      <p>
        <strong>How it was tested.</strong> Weights fitted on all {data.golden_set.questions} questions and scored on the same ones always look
        good, because they learn these particular questions. So each was fitted on four fifths of the questions and scored on the fifth it never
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
      <p className="eval-note">The last row is not a result: it is what memorising the questions looks like. Run once by hand on 2 December 2026; the script was not kept.</p>
    </div>,
  },
  {
    id: "next", group: "Where it leads", title: "What shipped, and what is next", status: "kept",
    ask: "So what changed in KiCraft?",
    verdict: "Hybrid search inside Postgres is the live search since 3 December 2026, with no extra model call per question. Keeping it to the datasheets the user chose comes next.",
    body: <>
      <p>
        On 3 December 2026 the live search moved from MMR to hybrid search inside the database: pgvector for the embedding half, and the
        BM25 formula written in SQL for the keyword half, over each chunk&rsquo;s words stored in a column Postgres keeps up to date. The two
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

/** Sidebar groups in reading order. */
export const groups = ["Start here", "Search methods", "Query variants", "Answers", "Choosing parts", "Tried and dropped", "Where it leads"];
