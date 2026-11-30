/** Suggested questions about the documents in the initial KiCraft library. */

import { repositoryUrl } from "./site";

export const suggestedQuestions = [
  { part: "LM2596", label: "Check a reference circuit", question: "What does the 12 V to 5 V LM2596-5.0 reference circuit use for its inductor, diode, and capacitors?" },
  { part: "LM555", label: "Read a characteristic curve", question: "How does the LM555 high output voltage change with source current, according to its datasheet?" },
  { part: "LM317", label: "Look up pin functions", question: "What are the LM317 pin functions, and how does the adjust pin set the output voltage?" },
];

export const questionLimit = 2000;

export const packageDimensionsQuestion = "What are the nominal body dimensions of the LM2596 TO-220 and TO-263 packages?";

/** Prefill the workspace without submitting a model request. */
export function questionHref(question: string): string {
  return `/ask?${new URLSearchParams({ q: question })}`;
}

/** Next questions to offer after an answer, keyed by the document id the answer drew from. */
const followUps: Record<string, string[]> = {
  lm2596: [
    "What inductor value does the LM2596 datasheet recommend for a 5 V output at 3 A?",
    "What layout guidelines does the LM2596 datasheet give for the switching loop?",
    "How does the LM2596 compare with the LM317 for making 5 V from 12 V?",
  ],
  lm317: [
    "How do I calculate the LM317 output voltage from R1 and R2?",
    "What input and output capacitors does the LM317 datasheet recommend?",
    "How does the LM317 compare with the TLV1117 on dropout voltage?",
  ],
  tlv1117: [
    "What is the TLV1117 dropout voltage at its maximum output current?",
    "What output capacitor does the TLV1117 need to stay stable?",
    "How does the TLV1117 compare with the LM317 on dropout voltage?",
  ],
  lm555: [
    "How do I set the LM555 frequency and duty cycle in astable mode?",
    "What supply voltage range does the LM555 accept?",
    "How does the LM555 compare with the NE555?",
  ],
  ne555: [
    "How do I set the NE555 output pulse width in monostable mode?",
    "What is the NE555 maximum output current?",
    "How does the NE555 compare with the LM555?",
  ],
  an699: [
    "Why does AN699 recommend an analog anti-aliasing filter before the ADC?",
    "How does AN699 choose the filter's corner frequency?",
    "Which filter types does AN699 compare for anti-aliasing?",
  ],
};

/**
 * Offer up to two follow-up questions about the document an answer used most.
 *
 * ``sources`` are the document ids of the cited chunks (or, failing that, the
 * retrieved ones); the question just asked is never offered again.
 */
export function followUpQuestions(sources: string[], asked: string): string[] {
  const counts = new Map<string, number>();
  for (const source of sources) counts.set(source.toLowerCase(), (counts.get(source.toLowerCase()) ?? 0) + 1);
  const [top] = [...counts].sort((a, b) => b[1] - a[1]);
  const asking = asked.trim().toLowerCase();
  return (top ? followUps[top[0]] ?? [] : []).filter((question) => question.toLowerCase() !== asking).slice(0, 2);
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
