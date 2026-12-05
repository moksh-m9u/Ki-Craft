/** Typed access to the evaluation snapshot that evals/publish_site_data.py writes from the saved results. */

import snapshot from "./evaluation-data.json";

export type QuestionType = "text" | "table" | "figure" | "not_stated" | "selection";
export type Interval = { diff: number; low: number; high: number };
export type StrategyRow = { method: string; variant: string; all: number; by_type: Partial<Record<QuestionType, number>>; mrr: number };
export type ExampleChunk = { source: string; chunk_id: number; relevant: boolean };

export type EvaluationData = {
  golden_set: { questions: number; by_type: Record<QuestionType, number> };
  retrieval: {
    final_k: number;
    rows: StrategyRow[];
    against_baseline: ({ method: string; variant: string } & Interval)[];
    held_out: { questions: number; against_baseline: ({ method: string; variant: string } & Interval)[] };
    example: {
      id: string;
      question: string;
      words: { word: string; chunks: number; idf: number }[];
      dense: (ExampleChunk & { similarity: number })[];
      keyword: ExampleChunk[];
      hybrid: (ExampleChunk & { dense_rank: number | null; keyword_rank: number | null; rrf: number })[];
      variants: { rewrite: string; hyde: string; summary_hyde: string };
    };
  };
  answers: {
    questions: number;
    grader: string;
    runs: {
      run: string; label: string; retrieval: number; correct: number; by_type: Partial<Record<QuestionType, number>>;
      key_facts: number; agreement: { agree: number; decisive: number }; input_tokens: number;
      figures_sent: number; figures_cited: number; figure_cut: string[]; gain: Interval | null;
    }[];
    example: {
      id: string; question: string; expected: string; key_facts: string[];
      runs: {
        run: string;
        label: string;
        answer: string;
        chunks: string[];
        retrieval_hit: boolean;
        grade: string;
        reason: string;
        key_facts_found: number | null;
      }[];
    };
  };
  selection: {
    outcomes: { id: string; question: string; chosen: string[]; expected: string[]; right: boolean }[];
    example: {
      id: string; question: string; need: Record<string, number | string | null>;
      verdicts: { name: string; passes: boolean; reasons: string[]; heat_w: number | null }[]; chosen: string[];
    };
    card: { part: string; kind: string; variants: Record<string, number | string | null>[]; evidence: Record<string, number | string> };
  };
};

export const data = snapshot as EvaluationData;

export const questionTypes: { key: QuestionType; label: string }[] = [
  { key: "text", label: "Text" },
  { key: "table", label: "Table" },
  { key: "figure", label: "Figure" },
  { key: "not_stated", label: "Not stated" },
  { key: "selection", label: "Selection" },
];

/** Search methods in the order the page shows them, weakest idea first. */
export const methods: { key: string; label: string }[] = [
  { key: "mmr 0.5", label: "MMR 0.5 (old live search)" },
  { key: "mmr 0.9", label: "MMR 0.9" },
  { key: "similarity", label: "Similarity" },
  { key: "similarity, 8 chunks", label: "Similarity, 8 chunks" },
  { key: "keyword", label: "Keyword (BM25)" },
  { key: "hybrid", label: "Hybrid (live today)" },
  { key: "hybrid, per named doc", label: "Hybrid, per named doc" },
  { key: "hybrid, named docs", label: "Hybrid, named docs" },
  { key: "hybrid, chosen docs", label: "Hybrid, chosen docs" },
];

export const variants: { key: string; label: string }[] = [
  { key: "question", label: "Question" },
  { key: "rewrite", label: "Rewrite" },
  { key: "q + rewrite", label: "Q + rewrite" },
  { key: "hyde", label: "HyDE" },
  { key: "q + hyde", label: "Q + HyDE" },
  { key: "summary hyde", label: "Summary HyDE" },
  { key: "q + summary hyde", label: "Q + summary HyDE" },
  { key: "fusion", label: "Fusion" },
];

/** One strategy's row of the comparison. */
export function strategy(method: string, variant: string): StrategyRow {
  const row = data.retrieval.rows.find((r) => r.method === method && r.variant === variant);
  if (!row) throw new Error(`No evaluation row for ${method} / ${variant}`);
  return row;
}

export function methodLabel(key: string): string {
  return methods.find((m) => m.key === key)?.label ?? key;
}

export function variantLabel(key: string): string {
  return variants.find((v) => v.key === key)?.label ?? key;
}

/** A gain in points with its interval, as "+25.6 [15.9, 35.4]". */
export function formatInterval({ diff, low, high }: Interval): string {
  const sign = (value: number) => (value > 0 ? `+${value}` : `${value}`);
  return `${sign(diff)} points [${sign(low)}, ${sign(high)}]`;
}

/** A chunk as the page names it: "lm555 #8". */
export function chunkName(chunk: { source: string; chunk_id: number }): string {
  return `${chunk.source} #${chunk.chunk_id}`;
}
