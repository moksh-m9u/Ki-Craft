/** Let readers compare sample answers and their supporting datasheet evidence. */

"use client";

import { useState } from "react";
import Link from "next/link";
import { Tabs } from "@/components/tabs";
import { questionHref } from "@/lib/questions";
import { documentHref } from "@/lib/site";
import { designExamples } from "./design-examples";

const tabs = designExamples.map(({ id, label }) => ({ id, label }));

/** Select an example and open its question in the live Ask workspace. */
export function DesignExample() {
  const [active, setActive] = useState(designExamples[0].id);
  const example = designExamples.find(({ id }) => id === active) ?? designExamples[0];
  const { evidence } = example;

  return (
    <div className="design-example">
      <Tabs label="Datasheet examples" active={active} onChange={setActive} tabs={tabs}>
        <div className="example-prompt">
          <div>
            <div className="example-part">{example.part}</div>
            <h3>{example.question}</h3>
          </div>
          <Link className="button primary" href={questionHref(example.question)} prefetch={false}>Open question in Ask</Link>
        </div>
        <div className="example-body">
          <div className="example-answer">
            <p>{example.answer}</p>
            {example.facts && (
              <dl className="example-values">
                {example.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
            )}
            <p>{example.note}</p>
          </div>
          <figure className="example-source">
            {"image" in evidence ? (
              <a className="example-sheet" href={evidence.image} target="_blank" rel="noreferrer" aria-label={`Open ${example.label.toLowerCase()} at full size in a new tab`}>
                <img src={evidence.image} width={evidence.width} height={evidence.height} alt={evidence.alt} loading="lazy" />
              </a>
            ) : (
              <div className="example-sheet">
                <table aria-label={example.source}>
                  <thead><tr>{evidence.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                  <tbody>{evidence.rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            <figcaption>
              <span>{example.source}</span>
              <Link href={documentHref(example.document)} prefetch={false}>Browse source</Link>
            </figcaption>
          </figure>
        </div>
      </Tabs>
    </div>
  );
}
