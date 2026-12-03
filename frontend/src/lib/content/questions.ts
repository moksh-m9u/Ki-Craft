/** Questions the site links to and the link that asks one. Per-document questions live in parts.ts. */

import { starterQuestion } from "./parts";

/**
 * Questions the homepage and the empty chat link to by name. Two are their part's
 * starter; the worked examples on the homepage answer exactly these words.
 */
export const questions = {
  referenceCircuit: starterQuestion("lm2596"),
  loadCurve: "How does the LM555 high output voltage change with source current, according to its datasheet?",
  pinFunctions: starterQuestion("lm317"),
  packageDimensions: "What are the nominal body dimensions of the LM2596 TO-220 and TO-263 packages?",
};

/** The suggestions an empty chat offers. */
export const suggestedQuestions = [
  { part: "LM2596", label: "Check a reference circuit", question: questions.referenceCircuit },
  { part: "LM555", label: "Read a characteristic curve", question: questions.loadCurve },
  { part: "LM317", label: "Look up pin functions", question: questions.pinFunctions },
];

/** The longest question the API takes from a member, and from a guest (GUEST_MAX_QUESTION_CHARS in config/settings.py). */
export const questionLimit = 2000;
export const guestQuestionLimit = 500;

/** Prefill the workspace without submitting a model request. */
export function questionHref(question: string): string {
  return `/ask?${new URLSearchParams({ q: question })}`;
}
