/** Figures for choosing parts: a spec card, one selection question worked through, and the selector's results. */

"use client";

import { data, strategy } from "../data";

const cardFields: [string, string][] = [
  ["vin_min_v", "Vin min"], ["vin_max_v", "Vin max"], ["vout_min_v", "Vout min"], ["vout_max_v", "Vout max"],
  ["iout_max_a", "Iout max (A)"], ["headroom_v", "Headroom (V)"], ["temp_min_c", "Min °C"], ["temp_max_c", "Max °C"],
];

/** The TLV1117's spec card: one row per version, each value with the chunk it came from. */
export function SpecCard() {
  const { card } = data.selection;
  return (
    <div className="eval-grid-scroll">
      <table className="eval-table eval-card">
        <caption>{card.part} spec card ({card.kind}); hover a value to see the chunk it came from</caption>
        <thead><tr><th scope="col">Version</th>{cardFields.map(([, label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {card.variants.map((variant) => {
            const name = String(variant.name);
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                {cardFields.map(([field]) => {
                  const source = card.evidence[`${name}.${field}`];
                  return <td key={field} title={source === undefined ? "Not stated" : `From chunk ${source}`}>{variant[field] ?? "-"}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The need extracted from one selection question, and the checks every version went through. */
export function SelectionWalkthrough() {
  const { example } = data.selection;
  const need = example.need;
  const output = need.vout_min_v === need.vout_max_v ? `${need.vout_min_v} V` : `${need.vout_min_v} to ${need.vout_max_v} V`;
  return (
    <>
      <div className="eval-need">
        <span>Need</span>
        <p>Regulator, Vin {need.vin_v} V, Vout {output}, {need.iout_a} A{need.prefer ? `, prefer ${need.prefer}` : ""}</p>
      </div>
      <ul className="eval-verdicts">
        {example.verdicts.map((v) => (
          <li key={v.name} data-passes={v.passes}>
            <strong>{v.passes ? "Pass" : "Fail"}</strong>
            <span>{v.name}</span>
            <small>{v.reasons.join("; ") || `fits; about ${v.heat_w} W of heat`}</small>
          </li>
        ))}
      </ul>
      <p className="eval-note">Chosen: {example.chosen.join(", ")}.</p>
    </>
  );
}

/** Whether the selector chose the expected parts on each selection question. */
export function SelectionNumbers() {
  const { outcomes } = data.selection;
  return (
    <div className="eval-numbers">
      <h3>Right on {outcomes.filter((o) => o.right).length} of {outcomes.length} selection questions</h3>
      <ul className="eval-outcomes">
        {outcomes.map((o) => (
          <li key={o.id} data-right={o.right}>
            <p>{o.question}</p>
            <small>Chose {o.chosen.join(", ")}; expected {o.expected.join(", ")}</small>
          </li>
        ))}
      </ul>
      <p className="eval-note">
              Hybrid search on the chosen datasheets gets every candidate&rsquo;s deciding chunk into the top 5 on only{" "}
              {strategy("hybrid, chosen docs", "question").by_type.selection}% of these.
            </p>
    </div>
  );
}
