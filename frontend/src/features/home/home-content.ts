/** The homepage's copy that is data rather than layout: audiences, answer checks and feature cards. */

import { starterQuestion } from "@/lib/parts";
import { questionHref, questions } from "@/lib/questions";

/** Who the homepage speaks to, each with a question to try. */
export const audiences = [
  {
    who: "Students", title: "Learning to read datasheets",
    text: "You know what the part does, but its datasheet runs to dozens of pages. Ask in plain words and see the exact passage, table, or figure the answer came from.",
    question: "How do I choose the two resistors that set a 5 V output on the LM317?",
  },
  {
    who: "Engineers", title: "Checking a value in a design review",
    text: "You need one number with its test conditions, and you need to trust it. Every value comes with its source, so you can check it before it goes on the schematic.",
    question: starterQuestion("tlv1117"),
  },
];

/** The three steps the homepage says every answer goes through. */
export const answerChecks = [
  {
    step: "01", title: "Find the passages",
    text: "Your question is matched against every indexed datasheet. The five closest sections go to the model with their original text, tables, and up to three figures.",
  },
  {
    step: "02", title: "Answer from them only",
    text: "The model may use only those sections. It keeps units and test conditions, never mixes values from two documents, and says so when the datasheets do not state it.",
  },
  {
    step: "03", title: "Check every citation",
    text: "Code, not the model, matches each [C1] and [IMG1] against what was actually sent. A label that matches nothing is flagged in the answer for you to see.",
  },
];

/** The feature rail's cards: a kind of datasheet content and a question about it. */
export const featureExamples = [
  {
    part: "LM555", type: "Characteristic curve", name: "Read a load curve",
    description: "Check how high output voltage changes with source current and temperature.",
    image: "/kicraft/lm555-characteristic-3.jpg", alt: "LM555 high-output voltage drop versus source current at three temperatures",
    link: questionHref(questions.loadCurve), action: "Ask about this curve",
  },
  {
    part: "LM2596", type: "Layout drawing", name: "Review a layout",
    description: "Find the traces that the manufacturer calls out around a switching regulator.",
    image: "/kicraft/lm2596-layout-example.jpg", alt: "Texas Instruments fixed-output LM2596 application drawing with short traces identified",
    link: questionHref("What traces and component placements does the LM2596 datasheet call out for the fixed-output layout?"), action: "Ask about this layout",
  },
  {
    part: "LM2596", type: "Package table", name: "Check the package size",
    description: "Compare nominal body sizes before choosing a footprint.",
    link: questionHref(questions.packageDimensions), action: "Ask about these packages",
  },
  {
    part: "Library", type: "Indexed documents", name: "Look up another part",
    description: "Open a datasheet by part number and browse its summaries, original text, figures, and tables.",
    image: "/kicraft/pcb-macro-photo.jpg", alt: "Close-up photograph of a populated blue circuit board by Lenharth Systems",
    link: "/library", action: "Browse the library", photo: true,
  },
];
