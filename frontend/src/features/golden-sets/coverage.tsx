/** Compare the golden sets with the shared evaluation charts and summary cards. */

import { cases, documentLabel, questionTypes, type Dataset } from "./data";

/** Show a count and version-relative share for each category. */
function CoverageChart({
  title, datasets, labels, dimension, note,
}: {
  title: string;
  datasets: Dataset[];
  labels: Record<string, string>;
  dimension: "type" | "case" | "document";
  note?: string;
}) {
  const series = datasets.map(({ version, questions }) => {
    const counts = new Map<string, number>();
    let total = 0;
    for (const question of questions) {
      const label = question[dimension];
      if (label !== null) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
        total++;
      }
    }
    return { version, counts, total, tone: version === 1 ? "baseline" : "hybrid" };
  }).filter(({ total }) => total > 0);

  return (
    <figure className="eval-overview gs-coverage-chart">
      <h3>{title}</h3>
      <ul className="eval-chart-legend">
        {series.map(({ version, tone }) => <li key={version} data-tone={tone}>V{version}</li>)}
      </ul>
      {Object.entries(labels).map(([id, label]) => (
        <div className="eval-overview-group" key={id}>
          <h4>{label}</h4>
          <ul className="eval-bars" aria-label={label}>
            {series.map(({ version, counts, total, tone }) => {
              const count = counts.get(id) ?? 0;
              const share = Math.round(100 * count / total);
              return (
                <li key={version} data-tone={tone}>
                  <span>V{version}</span>
                  <span className="eval-bar-track" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
                  <span className="eval-bar-value"><strong>{count}</strong> <span>({share}%)</span></span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {note && <figcaption className="eval-note">{note}</figcaption>}
    </figure>
  );
}

/** Summarize size and review status for each version. */
export function DatasetSummary({ datasets }: { datasets: Dataset[] }) {
  return (
    <dl className="doc-stats gs-version-summary">
      {datasets.map(({ version, questions }) => {
        const reviewed = questions.filter((question) => question.reviewed).length;
        const pending = questions.length - reviewed;
        const gaps = questions.filter((question) => question.evidence.some((item) => item.ingestionGap)).length;
        return (
          <div key={version}>
            <dt>V{version} {version === 1 ? "baseline" : "expanded"}</dt>
            <dd>
              <strong>{questions.length} questions</strong>
              <span>{reviewed} reviewed{pending > 0 && ` · ${pending} pending`}</span>
              {gaps > 0 && <span>{gaps} ingestion gaps</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Render the distribution of question types, cases and document scopes. */
export function Coverage({ datasets, documents }: { datasets: Dataset[]; documents: string[] }) {
  return (
    <section className="doc-section" id="coverage" aria-labelledby="gs-coverage-title">
      <h2 id="gs-coverage-title">Dataset coverage</h2>
      <CoverageChart title="Question types" datasets={datasets} labels={questionTypes} dimension="type" />
      <CoverageChart title="Case coverage" datasets={datasets} labels={cases} dimension="case"
        note="Case labels were introduced in V2." />
      <CoverageChart title="Document scope" datasets={datasets} dimension="document"
        labels={Object.fromEntries(documents.map((id) => [id, documentLabel(id)]))} />
    </section>
  );
}
