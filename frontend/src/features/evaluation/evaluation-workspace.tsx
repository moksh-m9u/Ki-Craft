/** The evaluation page as a documentation page: a contents sidebar, one article with every approach, and its numbers inline. */

"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { useAppearance } from "@/lib/appearance";
import { data, strategy } from "./data";
import { AnswerOverview } from "./figures/answers";
import { MethodOverview } from "./figures/retrieval";
import { groups, sections, type Section } from "./sections";
import "./evaluation.css";

const statusLabel: Record<Section["status"], string> = {
  live: "Live today", kept: "Kept", dropped: "Dropped", baseline: "Old live search", method: "Method",
};
/** Sections in sidebar order, so reading top to bottom follows the sidebar. */
const ordered = groups.flatMap((group) => sections.filter((section) => section.group === group));
const INTRODUCTION = "introduction";

/** Show every evaluated approach as one documentation page, with the section being read marked in the contents. */
export function EvaluationWorkspace() {
  const [appearance] = useAppearance();
  const [selected, setSelected] = useState(INTRODUCTION);

  // Mark the section being read: the topmost one whose top has passed the upper third of the window.
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setSelected(visible[0].target.id);
    }, { rootMargin: "-64px 0px -66% 0px" });
    document.querySelectorAll(".doc-section").forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const contents = (
    <>
      <section>
        <h2>Start here</h2>
        <ul><li><a href={`#${INTRODUCTION}`} aria-current={selected === INTRODUCTION ? "location" : undefined}>Introduction</a></li>
          {entries("Start here", selected)}</ul>
      </section>
      {groups.slice(1).map((group) => (
        <section key={group}><h2>{group}</h2><ul>{entries(group, selected)}</ul></section>
      ))}
    </>
  );

  return (
    <div className="evaluation-docs" data-theme={appearance.theme} data-accent={appearance.accent} data-text-size={appearance.textSize}>
      <header className="doc-topbar">
        <div className="doc-topbar-identity">
          <Brand compact />
          <span className="doc-topbar-divider" aria-hidden="true">/</span>
          <span className="doc-topbar-title">Evaluation</span>
        </div>
        <Link className="doc-topbar-link" href="/ask">Ask KiCraft <span aria-hidden="true">↗</span></Link>
      </header>

      <div className="doc-layout">
        <nav className="doc-sidebar" aria-label="Contents">{contents}</nav>

        <main className="doc-main" id="main" tabIndex={-1}>
          <article className="doc-article">
            <details className="doc-mobile-contents">
              <summary>Contents</summary>
              <nav aria-label="Contents">{contents}</nav>
            </details>
            <Introduction />
            {ordered.map((section) => <DocSection key={section.id} section={section} />)}
          </article>
        </main>
      </div>
    </div>
  );
}

/** The sidebar links for one group. */
function entries(group: string, selected: string) {
  return sections.filter((section) => section.group === group).map((section) => (
    <li key={section.id}>
      <a href={`#${section.id}`} aria-current={section.id === selected ? "location" : undefined}>
        <span className="eval-dot" data-status={section.status} aria-hidden="true" />{section.title}
      </a>
    </li>
  ));
}

/** The page title and the background a reader needs before any approach makes sense. */
function Introduction() {
  const [mmr, hybrid] = data.answers.runs;
  const search = (method: string) => strategy(method, "question").all;
  const selection = data.selection.outcomes;
  const correctSelections = selection.filter((outcome) => outcome.right).length;
  const counts = data.golden_set.by_type;
  const example = data.retrieval.example;
  const mmrRun = data.answers.example.runs[0];
  return (
    <section id={INTRODUCTION} className="doc-section doc-intro">
      <p className="doc-eyebrow">Evaluation</p>
      <h1>How KiCraft chooses its search</h1>
      <p className="doc-lede">
        Every approach we tried for finding the right part of a datasheet, what each one does, a worked example, and how it scored on
        the same {data.golden_set.questions} questions.
      </p>

      <dl className="doc-stats">
        <div>
          <dt>Answer correctness</dt>
          <dd><strong>{mmr.correct}% → {hybrid.correct}%</strong><span>MMR → hybrid search</span></dd>
        </div>
        <div>
          <dt>Retrieval hit rate at 5</dt>
          <dd><strong>{search("mmr 0.5 (live)")}% → {search("hybrid")}%</strong><span>MMR → hybrid search</span></dd>
        </div>
        <div>
          <dt>Part-selection accuracy</dt>
          <dd><strong>{correctSelections} of {selection.length}</strong><span>Spec-card prototype</span></dd>
        </div>
      </dl>

      <h2 id="results">Results at a glance</h2>
      <p>
        Hybrid search, which combines meaning and exact words, puts the answer in front of the model far more often than MMR did, and the
        answers improve most where exact values live: text and tables. Each measure is explained below.
      </p>
      <MethodOverview />
      <AnswerOverview />

      <h2>Why search decides the answer</h2>
      <p>
        KiCraft answers questions about electronics datasheets in two steps. First it <strong>searches</strong> the library and picks the
        5 passages most likely to hold the answer. Then a language model <strong>writes the answer from those 5 passages only</strong>,
        citing each one. The model never sees the rest of the datasheet.
      </p>
      <p>
        So the answer can only be as good as the search. If the passage with the answer is not among the 5, even a perfect model can only
        say the datasheet does not state it, or guess. Most of this page is therefore about one question: which way of searching puts the
        right passage in front of the model most often?
      </p>

      <h2>Words used on this page</h2>
      <dl className="doc-terms">
        <div>
          <dt>Chunk</dt>
          <dd>
            One passage of a datasheet: a section of text, a table or a figure with its caption. The library holds 310 of them
            across six datasheets. Each was summarised by a vision model when it was added.
          </dd>
        </div>
        <div>
          <dt>Golden set</dt>
          <dd>
            {data.golden_set.questions} questions written for this evaluation ({counts.text} about text, {counts.table} about
            tables, {counts.figure} about figures, {counts.not_stated} whose honest answer is &ldquo;not stated&rdquo;,{" "}
            {counts.selection} asking which part to choose). Each has its expected answer, the key values a correct answer must
            contain, and the chunks that hold it. The owner reviewed every one.
          </dd>
        </div>
        <div><dt>Search method</dt><dd><em>How</em> the library is searched: by meaning (embeddings), by words (BM25), or both.</dd></div>
        <div>
          <dt>Query variant</dt>
          <dd>
            <em>What</em> is searched for: the question as typed, or a version of it a model rewrote first.
          </dd>
        </div>
      </dl>

      <h2>What we measure</h2>
      <p>
        A question goes through three stages, and each stage has its own measures. Every measure is scored against the golden set, so two
        approaches are always compared on the same questions. The example in each card is the question this page follows throughout:{" "}
        <em>{example.question}</em> Its answer, 20&nbsp;M&Omega;, is in chunk 8 of the LM555 datasheet.
      </p>

      <h3 className="doc-stage"><span>1</span>Search: does the evidence reach the model?</h3>
      <p>These need no language model at all: they only check which chunks search returned, so they are exact and free to rerun.</p>
      <div className="doc-measures">
        <Measure name="Retrieval hit rate at 5" headline
          asks="Were the 5 chunks the model receives enough to answer the question?"
          scored={<>Each question scores 1 or 0, then the scores are averaged. Usually one chunk holding the answer is enough. When the
            answer is split across chunks, all of them must be there; for a part-selection question, one from every candidate datasheet.</>}
          example={<>MMR returned {exampleChunks(mmrRun.chunks)}: no chunk 8, so 0. Hybrid search returned chunk 8 first, so 1.</>}
          result={`${search("mmr 0.5 (live)")}% for MMR, ${search("hybrid")}% for hybrid search`}
          why="The model can only answer from what it is given, so this is the main search number." />
        <Measure name="Hit rate by question type"
          asks="Where does a method win or fail?"
          scored="The same hit rate, counted separately for text, table, figure, not-stated and selection questions."
          example={<>MMR finds the answer for {strategy("mmr 0.5 (live)", "question").by_type.table}% of table questions;{" "}
                      hybrid search for{" "}
            {strategy("hybrid", "question").by_type.table}%.</>}
          why="An overall number can hide a method that is good at text and bad at tables." />
        <Measure name="Mean reciprocal rank (MRR)"
          asks="How high does the evidence rank, not just whether it made the top 5?"
          scored={<>A question scores 1 when the first sufficient chunk is ranked 1st, &frac12; when 2nd, &#8531; when
                      3rd, and 0 when it is not
            in the top 20. The scores are averaged. 1.0 would mean always first.</>}
          example={<>By embedding similarity chunk 8 is 6th, so &#8537; &asymp; 0.17; hybrid search puts it 1st, so 1.</>}
          result={`${strategy("similarity", "question").mrr.toFixed(2)} for embedding search, ` +
                      `${strategy("hybrid", "question").mrr.toFixed(2)} for hybrid search`}
          why="Earlier chunks get the first figure slots and the model's closest attention." />
      </div>

      <h3 className="doc-stage"><span>2</span>Answers: did the model get it right?</h3>
      <p>
        Every question is answered through the real answer path with each search, and every answer is saved with the chunks it saw. Two
        independent checks then score it.
      </p>
      <div className="doc-measures">
        <Measure name="Answer correctness" headline
          asks="Does the answer agree with the expected answer?"
          scored={<>A small model on a laptop ({data.answers.grader}) reads the question, the expected answer and the key values, and grades
            the answer correct, partial or incorrect with a one-sentence reason. Only &ldquo;correct&rdquo; counts. For a
                        not-stated question,
            correct means saying so and inventing no value.</>}
          example={<>MMR&rsquo;s answer said the value is not stated and quoted 10&nbsp;M&Omega; from a graph: incorrect.
                      Hybrid&rsquo;s answer
            said 20&nbsp;M&Omega; for 15&nbsp;V operation: correct.</>}
          result={`${mmr.correct}% for MMR, ${hybrid.correct}% for hybrid search`}
          why="It is what a user experiences: was the answer right?" />
        <Measure name="Key facts found"
          asks="Does the answer contain the values it must?"
          scored={<>Plain code, no model. Each question lists its key values; the check finds them after normalising units,
                      LaTeX and spacing,
            matches whole values only (24 is not found in 240), and accepts 0.8&nbsp;A as 800&nbsp;mA. It reports the share found.</>}
          example={<>The key value is &ldquo;{data.answers.example.key_facts.join("”, “")}&rdquo;: found in hybrid&rsquo;s answer,
                      not in MMR&rsquo;s.</>}
          why="It is exact and cannot be talked round, but it cannot tell a value that belongs to the wrong part." />
        <Measure name="Agreement"
          asks="Do the grader and the fact check agree?"
          scored={
                      "Where every key value is found the grade should be correct, and where none is found it should be incorrect. " +
                      "Each disagreement means one of the two is wrong, so a person reads those."
                    }
          example={<>On hybrid&rsquo;s answers the two agree on {hybrid.agreement.agree} of the{" "}
                      {hybrid.agreement.decisive} answers where the fact check is decisive.</>}
          why="Neither check is trusted alone; together they leave only a short list to read by hand." />
        <Measure name="Figure sent"
          asks="For a figure question, did the right figure actually reach the model?"
          scored="Search can find the right chunk while its figure is still left out, because at most 3 figures are sent, in chunk order."
          example={<>In {hybrid.figure_cut.join(" and ")} search found the chunk, but its figure was cut.</>}
          why="It separates a figure problem from a search problem." />
      </div>

      <h3 className="doc-stage"><span>3</span>Choosing parts: is the recommended part right?</h3>
      <div className="doc-measures">
        <Measure name="Part-selection accuracy" headline
          asks="For a question like “which of these regulators can do 5 V at 2.5 A?”, is the chosen part one the golden set accepts?"
          scored="Yes or no per selection question, counted over the six."
          result={`${correctSelections} of ${selection.length} with spec cards`}
          why="Choosing a part is arithmetic over ratings, so it is checked as a decision, not as text." />
      </div>

      <h3 className="doc-stage"><span>+</span>Comparing two approaches</h3>
      <p>
        A gain such as <strong>+22 points [+12, +33]</strong> has two parts. The first number is the gain on these{" "}
                {data.golden_set.questions}{" "}
        questions: the share of questions one approach gets right minus the share the other does. The range in brackets is a 95% interval:
        how far that gain could move if the set held other, similar questions. It is found by redrawing the questions at random thousands of
        times (a bootstrap) and keeping the middle 95% of the gains. When the whole range stays above zero, the gain is very unlikely to be
        luck; when it crosses zero, the two approaches cannot be told apart on this set.
      </p>

      <h2>How to read this page</h2>
      <p>Each section explains an approach and its result. The label beside the title shows its status.</p>
      <ul className="doc-legend">
        <li>
                  <span className="eval-status" data-status="live">Live today</span> the search KiCraft runs now: hybrid search,
                  since 3 December 2026.
                </li>
        <li>
                  <span className="eval-status" data-status="baseline">Old live search</span> MMR, the search KiCraft ran before,
                  which everything is measured against.
                </li>
        <li><span className="eval-status" data-status="kept">Kept</span> it earned its place and is part of what ships next.</li>
        <li><span className="eval-status" data-status="dropped">Dropped</span> tried and measured, but not worth its cost.</li>
        <li>
                  <span className="eval-status" data-status="method">Method</span> a building block or a way of measuring,
                  explained so the rest makes sense.
                </li>
      </ul>
      <p>
        One question is followed all the way through: <em>{data.retrieval.example.question}</em> MMR misses its answer, hybrid search
        finds it, and every method and variant is shown on it.
      </p>
    </section>
  );
}

/** Name a run's chunks the way people read them: "LM555 chunks 21, 1, 6, 3 and 17". */
function exampleChunks(chunks: string[]): string {
  const numbers = chunks.map((chunk) => chunk.split("#")[1]);
  const source = chunks[0]?.split(" ")[0].toUpperCase() ?? "";
  return `${source} chunks ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}

/** One measure: what it asks, how it is scored, the running example, its result, and why it is worth having. */
function Measure({ name, asks, scored, example, result, why, headline = false }: {
  name: string; asks: string; scored: ReactNode; example?: ReactNode; result?: string; why: string; headline?: boolean;
}) {
  return (
    <article className="doc-measure" data-headline={headline || undefined}>
      <h4>{name}{headline && <span>Headline</span>}</h4>
      <p className="doc-measure-asks">{asks}</p>
      <dl>
        <div><dt>How it is scored</dt><dd>{scored}</dd></div>
        {example && <div><dt>On the example</dt><dd>{example}</dd></div>}
        {result && <div><dt>Result</dt><dd>{result}</dd></div>}
        <div><dt>Why it matters</dt><dd>{why}</dd></div>
      </dl>
    </article>
  );
}

/** One approach: its title and status, the question it answers, the explanation, the result and the numbers. */
function DocSection({ section }: { section: Section }) {
  return (
    <section id={section.id} className="doc-section" aria-labelledby={`${section.id}-title`}>
      <p className="doc-eyebrow">{section.group}</p>
      <div className="doc-heading">
        <h2 id={`${section.id}-title`}>{section.title}</h2>
        <span className="eval-status" data-status={section.status}>{statusLabel[section.status]}</span>
      </div>
      <p className="doc-lede">{section.ask}</p>
      <div className="eval-body">{section.body}</div>
      <aside className="doc-callout" aria-label="Result"><strong>Result</strong><p>{section.verdict}</p></aside>
      {section.numbers && (
        <>
          <h3 className="doc-numbers-title">Numbers</h3>
          <div className="doc-numbers">{section.numbers}</div>
        </>
      )}
    </section>
  );
}
