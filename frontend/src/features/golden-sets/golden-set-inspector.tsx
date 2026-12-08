/** Browse both dataset versions with one searchable question list and evidence pane. */

"use client";

import { useRef, useState } from "react";
import { EvaluationLayout } from "@/features/evaluation/evaluation-layout";
import { Coverage, DatasetSummary } from "./coverage";
import { cases, documentLabel, questionTypes, type Dataset } from "./data";
import { QuestionDetail } from "./question-detail";
import "./golden-sets.css";

const PAGE_SIZE = 6;
const initialFilters = { version: "", query: "", type: "", case: "", document: "" };
const contents = [{
  title: "Golden sets",
  entries: [
    { id: "overview", title: "Overview" },
    { id: "coverage", title: "Dataset coverage" },
    { id: "questions", title: "Browse questions" },
  ],
}];

/** Show dataset demographics and let the reader select any matching question. */
export function GoldenSetInspector({ datasets }: { datasets: Dataset[] }) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const resultsRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const questions = datasets.flatMap(({ version, questions }) => questions.map((question) => ({ ...question, version })));
  const documents = [...new Set(questions.map(({ document }) => document))].sort((a, b) => {
    const special = ["several", "none"];
    return Number(special.includes(a)) - Number(special.includes(b)) || documentLabel(a).localeCompare(documentLabel(b));
  });
  const query = filters.query.trim().toLowerCase();
  const matches = questions.filter((question) => {
    const matchesDocument = !filters.document || question.document === filters.document ||
      question.evidence.some(({ document }) => document === filters.document);
    const searchable = [question.id, question.question, question.answer, documentLabel(question.document), ...question.facts];
    return (!filters.version || String(question.version) === filters.version) &&
      (!filters.type || question.type === filters.type) &&
      (!filters.case || (question.case ?? "unlabeled") === filters.case) &&
      matchesDocument && (!query || searchable.some((value) => value.toLowerCase().includes(query)));
  });
  const offset = page * PAGE_SIZE;
  const visible = matches.slice(offset, offset + PAGE_SIZE);
  const selected = visible.find(({ id, version }) => selectedId === `${version}:${id}`) ?? visible[0];
  const hasFilters = Object.values(filters).some(Boolean);
  const resultRange = visible.length === 1 ? String(offset + 1) : `${offset + 1}–${offset + visible.length}`;

  /** A changed filter starts the list at the first matching question. */
  function changeFilter(key: keyof typeof initialFilters, value: string): void {
    setFilters({ ...filters, [key]: value });
    setPage(0);
    setSelectedId("");
  }

  /** Restore the complete list from its first page. */
  function clearFilters(): void {
    setFilters(initialFilters);
    setPage(0);
    setSelectedId("");
  }

  /** Bring the selected detail into view after a row is activated on narrow screens. */
  function selectQuestion(id: string): void {
    setSelectedId(id);
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => {
        detailRef.current?.focus({ preventScroll: true });
        detailRef.current?.scrollIntoView({ block: "start" });
      });
    }
  }

  /** On narrow screens, return to the result that opened the detail. */
  function returnToResults(): void {
    const results = resultsRef.current;
    results?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
    results?.scrollIntoView({ block: "start" });
  }

  return (
    <EvaluationLayout title="Golden sets" groups={contents}
      action={<a className="doc-topbar-link" href="#questions">Browse questions</a>}>
      <section id="overview" className="doc-section doc-intro">
        <h1>Golden set inspector</h1>
        <p className="doc-lede">
          Compare {questions.length} benchmark questions across {datasets.length} versions and inspect the evidence behind their expected answers.
        </p>
        <DatasetSummary datasets={datasets} />
      </section>

      <Coverage datasets={datasets} documents={documents} />

      <section className="doc-section gs-explorer" id="questions" aria-labelledby="gs-explorer-title">
        <h2 id="gs-explorer-title">Browse questions</h2>
        <div className="gs-toolbar">
          <div className="gs-search-row">
            <label className="gs-search">
              <span className="sr-only">Search questions</span>
              <input type="search" placeholder="Search by question, answer, or ID" value={filters.query}
                onChange={(event) => changeFilter("query", event.target.value)} />
            </label>
            <div className="eval-segments gs-versions" role="group" aria-label="Dataset version">
              <button type="button" aria-pressed={!filters.version} onClick={() => changeFilter("version", "")}>Both versions</button>
              {datasets.map(({ version }) => (
                <button type="button" key={version} aria-pressed={filters.version === String(version)}
                  onClick={() => changeFilter("version", String(version))}>V{version}</button>
              ))}
            </div>
          </div>
          <div className="gs-filters" role="group" aria-label="Question filters">
            <select aria-label="Type" value={filters.type} onChange={(event) => changeFilter("type", event.target.value)}>
              <option value="">All types</option>
              {Object.entries(questionTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="Case" value={filters.case} onChange={(event) => changeFilter("case", event.target.value)}>
              <option value="">All cases</option>
              {Object.entries(cases).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              <option value="unlabeled">Unlabeled</option>
            </select>
            <select aria-label="Document" value={filters.document} onChange={(event) => changeFilter("document", event.target.value)}>
              <option value="">All documents</option>
              {documents.map((id) => <option value={id} key={id}>{documentLabel(id)}</option>)}
            </select>
            {hasFilters && <button type="button" className="gs-text-control" onClick={clearFilters}>Reset filters</button>}
          </div>
        </div>
        {selected ? (
          <div className="gs-browser">
            <div className="gs-question-list" ref={resultsRef}>
              <ul aria-label="Matching questions">
                {visible.map((question) => {
                  const key = `${question.version}:${question.id}`;
                  return (
                    <li key={key}>
                      <button type="button" aria-pressed={question === selected} onClick={() => selectQuestion(key)}>
                        <span className="gs-row-meta">
                          {!filters.version && <span className="gs-version-badge">V{question.version}</span>}
                          <span className="gs-question-id">{question.id}</span>
                          <span className="gs-row-type">{questionTypes[question.type]}</span>
                        </span>
                        <span className="gs-row-question">{question.question}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="gs-pagination">
                <span role="status">{resultRange} of {matches.length} questions</span>
                <div>
                  <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button>
                  <button type="button" aria-label="Next page" disabled={offset + PAGE_SIZE >= matches.length}
                    onClick={() => setPage(page + 1)}>›</button>
                </div>
              </div>
            </div>
            <article className="gs-detail" aria-label="Selected question" ref={detailRef} tabIndex={-1}>
              <button type="button" className="gs-text-control gs-back" onClick={returnToResults}>Back to results</button>
              <QuestionDetail question={selected} />
            </article>
          </div>
        ) : (
          <p className="gs-empty" role="status">No questions match those filters.</p>
        )}
      </section>
    </EvaluationLayout>
  );
}
