/** The authored dataset fields shared by the inspector and its coverage tables. */

export type Evidence = {
  document: string;
  pages: number[];
  chunks: number[];
  locator: string | null;
  figures: string[];
  ingestionGap: boolean;
};

export type Question = {
  id: string;
  document: string;
  type: string;
  case: string | null;
  question: string;
  answer: string;
  facts: string[];
  reviewed: boolean;
  notes: string | null;
  answerParts: string[];
  evidenceRule: string;
  evidence: Evidence[];
};

export type Dataset = { version: number; questions: Question[] };
export type VersionedQuestion = Question & { version: number };

export const questionTypes: Record<string, string> = {
  text: "Text",
  table: "Table",
  figure: "Figure",
  not_stated: "Not stated",
  selection: "Part selection or design",
  off_topic: "Off-topic",
};

export const cases: Record<string, string> = {
  direct: "Direct lookup",
  false_premise: "False premise",
  missing_information: "Missing information",
  selection_or_design: "Selection or design",
  off_topic: "Off-topic",
};

/** Display the indexed part numbers and the two question-level scopes. */
export function documentLabel(id: string): string {
  if (id === "several") return "Multiple documents";
  if (id === "none") return "Outside corpus";
  return id.toUpperCase();
}
