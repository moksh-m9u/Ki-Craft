/** Show a selected question's reference answer, review status and source evidence. */

import { documentPdfSrc } from "@/lib/rag/paths";
import { cases, documentLabel, questionTypes, type VersionedQuestion } from "./data";

const evidenceRules: Record<string, string> = {
  all_chunks: "The retrieval check requires every listed chunk.",
  each_item: "The retrieval check requires a matching chunk for each evidence item.",
  any_chunk: "The retrieval check accepts any listed chunk.",
};

/** Render the source labels and the human reference used when scoring an answer. */
export function QuestionDetail({ question }: { question: VersionedQuestion }) {
  return (
    <>
      <div className="gs-detail-kicker">
        <span className="gs-version-badge">V{question.version}</span>
        <span className="gs-question-id">{question.id}</span>
        <span className="gs-review-status" data-reviewed={question.reviewed}>
          {question.reviewed ? "Reviewed" : "Pending review"}
        </span>
      </div>
      <h3>{question.question}</h3>
      <ul className="gs-question-labels" aria-label="Question labels">
        <li>{documentLabel(question.document)}</li>
        <li>{questionTypes[question.type]}</li>
        {question.case && question.case !== question.type && <li>{cases[question.case]}</li>}
      </ul>
      <section className="gs-reference">
        <h4>Expected answer</h4>
        <p>{question.answer}</p>
      </section>
      {question.facts.length > 0 && (
        <section>
          <h4>Key facts</h4>
          <ul className="gs-tags gs-facts">{question.facts.map((fact, index) => <li key={index}>{fact}</li>)}</ul>
        </section>
      )}
      {question.answerParts.length > 0 && (
        <section><h4>Expected parts</h4><p>{question.answerParts.join(", ")}</p></section>
      )}
      <section>
        <h4>Source evidence</h4>
        {question.evidence.length > 0 ? (
          <>
            <ol className="gs-evidence-list">
              {question.evidence.map((item, index) => (
                <li key={index}>
                  <div className="gs-evidence-title">
                    <strong>{documentLabel(item.document)}</strong>
                    {item.pages.length > 0 &&
                      <a href={`${documentPdfSrc(item.document)}#page=${item.pages[0]}`}
                        target="_blank" rel="noreferrer">Open PDF <span aria-hidden="true">↗</span></a>}
                  </div>
                  <p className="gs-evidence-meta">
                    <span>PDF {item.pages.length === 1 ? "page" : "pages"} {item.pages.join(", ")}</span>
                    <span>{item.chunks.length === 1 ? "Chunk" : "Chunks"} {item.chunks.join(", ")}</span>
                  </p>
                  {item.locator && <p>{item.locator}</p>}
                  {item.figures.length > 0 && <ul className="gs-figure-names">
                    {item.figures.map((name) => <li key={name}>{name}</li>)}
                  </ul>}
                  {item.ingestionGap && <p className="gs-ingestion-gap">Required figure is absent from the stored export.</p>}
                </li>
              ))}
            </ol>
            {question.evidence.reduce((total, item) => total + item.chunks.length, 0) > 1 &&
              <p className="gs-evidence-rule">{evidenceRules[question.evidenceRule]}</p>}
          </>
        ) : <p className="gs-evidence-rule">This question is outside the source documents.</p>}
      </section>
      {question.notes && <section><h4>Review notes</h4><p>{question.notes}</p></section>}
    </>
  );
}
