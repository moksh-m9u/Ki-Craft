/** The evaluation page as a documentation page: a contents sidebar, one article with every approach, and its numbers inline. */

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { useAppearance } from "@/features/ask/appearance";
import { data, strategy } from "./data";
import { groups, sections, type Section } from "./sections";
import "@/features/evidence/evidence.css";
import "./evaluation.css";

const statusLabel: Record<Section["status"], string> = {
  kept: "Kept", dropped: "Dropped", baseline: "Live today", method: "Method",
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
  const live = data.answers.runs[0];
  const hybrid = data.answers.runs[1];
  const search = (method: string) => strategy(method, "question").all;
  const selection = data.selection.outcomes;
  return (
    <section id={INTRODUCTION} className="doc-section doc-intro">
      <p className="doc-eyebrow">Evaluation</p>
      <h1>How KiCraft chooses its search</h1>
      <p className="doc-lede">
        Every approach we tried for finding the right part of a datasheet, what each one does, a worked example, and how it scored on
        the same {data.golden_set.questions} questions.
      </p>

      <div className="doc-stats">
        <div><strong>{live.correct}% → {hybrid.correct}%</strong><span>answers graded correct, live search → hybrid search</span></div>
        <div><strong>{search("mmr 0.5 (live)")}% → {search("hybrid, chosen docs")}%</strong><span>questions whose evidence reaches the model</span></div>
        <div><strong>{selection.filter((o) => o.right).length} of {selection.length}</strong><span>part-selection questions answered right by spec cards</span></div>
      </div>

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

      <h2>Terms used on this page</h2>
      <dl className="doc-terms">
        <div><dt>Chunk</dt><dd>One passage of a datasheet: a section of text, a table or a figure with its caption. The library holds 310 of them across six datasheets. Each was summarised by a vision model when it was added.</dd></div>
        <div><dt>Golden set</dt><dd>{data.golden_set.questions} questions written for this evaluation, each with its expected answer and the chunks that hold it. The owner reviewed every one.</dd></div>
        <div><dt>Hit rate</dt><dd>The share of questions where a chunk holding the answer is among the 5 the model receives. It scores search alone, with no model involved.</dd></div>
        <div><dt>Graded correct</dt><dd>The share of real answers that agree with the expected answer, judged by a grading model and checked against the key values.</dd></div>
        <div><dt>Search method</dt><dd><em>How</em> the library is searched: by meaning (embeddings), by words (BM25), or both.</dd></div>
        <div><dt>Query variant</dt><dd><em>What</em> is searched for: the question as typed, or a version of it a model rewrote first.</dd></div>
        <div><dt>Interval</dt><dd>The range a gain would likely fall in on a different but similar set of questions. A gain whose interval stays above zero is not luck.</dd></div>
      </dl>

      <h2>How to read this page</h2>
      <p>Each section explains one approach, shows it on a real question, gives its result in one line, and ends with its numbers. The label beside each title says where it stands:</p>
      <ul className="doc-legend">
        <li><span className="eval-status" data-status="baseline">Live today</span> the search KiCraft runs now, the baseline everything is measured against.</li>
        <li><span className="eval-status" data-status="kept">Kept</span> it earned its place and is part of what ships next.</li>
        <li><span className="eval-status" data-status="dropped">Dropped</span> tried and measured, but not worth its cost.</li>
        <li><span className="eval-status" data-status="method">Method</span> a building block or a way of measuring, explained so the rest makes sense.</li>
      </ul>
      <p>
        One question is followed all the way through: <em>{data.retrieval.example.question}</em> The live search misses its answer, hybrid
        search finds it, and every method and variant is shown on it.
      </p>
    </section>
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
      <h3 className="doc-numbers-title">Numbers</h3>
      <div className="doc-numbers">{section.numbers}</div>
    </section>
  );
}
