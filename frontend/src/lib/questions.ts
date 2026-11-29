/** Suggested questions about the documents in the initial KiCraft library. */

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
