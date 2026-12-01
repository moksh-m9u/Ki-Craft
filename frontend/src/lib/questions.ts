/** Questions the site links to, and helpers for asking and reading answers. Per-document questions live in parts.ts. */

import { starterQuestion } from "./parts";
import { repositoryUrl } from "./site";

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

export const questionLimit = 2000;

/** Prefill the workspace without submitting a model request. */
export function questionHref(question: string): string {
  return `/ask?${new URLSearchParams({ q: question })}`;
}

/** Answers that say the context lacks the fact use this wording, which the answer prompt asks for. */
const notStated = /\b(?:do(?:es)? not (?:state|specify|mention|contain|provide|include)|not (?:stated|specified|mentioned))\b/i;

/** Report whether an answer says the indexed documents do not state what was asked. */
export function saysNotStated(answer: string): boolean {
  return notStated.test(answer);
}

/** Prefill a GitHub issue asking for a datasheet to be indexed, naming the part when it is known. */
export function datasheetRequestHref(part = ""): string {
  return `${repositoryUrl}/issues/new?${new URLSearchParams({
    title: `Datasheet request: ${part}`,
    body: `Part number: ${part}\nManufacturer:\nLink to the datasheet PDF:\nWhat you want to ask about it:\n`,
  })}`;
}
