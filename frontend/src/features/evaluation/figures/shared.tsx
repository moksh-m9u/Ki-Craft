/** Shared pieces of the evaluation figures: the method colours, their legend, and bar charts. */

"use client";

/** A bar's colour: hybrid search blue, the old live search (MMR) red, other methods grey. */
type Tone = "hybrid" | "baseline" | "other";

/** The colour of a search method or answer run, so the same method has the same colour in every chart. */
export function methodTone(method: string): Tone {
  if (method.startsWith("hybrid")) return "hybrid";
  return method.startsWith("mmr 0.5") || method === "mmr" ? "baseline" : "other";
}

/** The legend for charts coloured by ``methodTone``. */
export function ToneLegend({ tones }: { tones: [Tone, string][] }) {
  return (
    <ul className="eval-chart-legend">
      {tones.map(([tone, label]) => <li key={tone} data-tone={tone}>{label}</li>)}
    </ul>
  );
}

/** Horizontal bars, one per row, with the value printed beside each; ``tone`` colours a bar by search method (blue by default). */
export function Bars({ rows, max = 100, unit = "%" }: {
  rows: { label: string; value: number | undefined; strong?: boolean; tone?: Tone }[];
  max?: number;
  unit?: string;
}) {
  return (
    <ul className="eval-bars">
      {rows.map(({ label, value, strong, tone }) => (
        <li key={label} data-strong={strong || undefined} data-tone={tone}>
          <span className="eval-bar-label">{label}</span>
          <span className="eval-bar-track" aria-hidden="true"><span style={{ width: `${((value ?? 0) / max) * 100}%` }} /></span>
          <span className="eval-bar-value">{value === undefined ? "-" : `${value}${unit}`}</span>
        </li>
      ))}
    </ul>
  );
}
