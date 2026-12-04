/** The homepage's copy that is data rather than layout: audiences, answer checks and feature cards. */

import { starterQuestion } from "@/lib/content/parts";
import { questionHref, questions } from "@/lib/content/questions";

/** Who the homepage speaks to, each with a question to try. */
export const audiences = [
  {
    who: "Students", title: "Learning to read datasheets",
    text: "You know what the part does, but its datasheet runs to dozens of pages. Ask in plain words and see the exact " +
          "passage, table, or figure the answer came from.",
    question: "How do I choose the two resistors that set a 5 V output on the LM317?",
  },
  {
    who: "Engineers", title: "Checking a value in a design review",
    text: "You need one number with its test conditions, and you need to trust it. Every value comes with its source, " +
          "so you can check it before it goes on the schematic.",
    question: starterQuestion("tlv1117"),
  },
];

/** The three steps the homepage says every answer goes through. */
export const answerChecks = [
  {
    step: "01", title: "Find the passages",
    text: "Your question is matched against every indexed datasheet. The five closest sections go to the model with their " +
          "original text, tables, and up to three figures.",
  },
  {
    step: "02", title: "Answer from them only",
    text: "The model may use only those sections. It keeps units and test conditions, never mixes values from two documents, " +
          "and says so when the datasheets do not state it.",
  },
  {
    step: "03", title: "Check every citation",
    text: "Code, not the model, matches each [C1] and [IMG1] against what was actually sent. A label that matches nothing " +
          "is flagged in the answer for you to see.",
  },
];

/**
 * The feature rail's cards, in story order: each shows a product clip from
 * ``public/kicraft/clips`` (``clip`` is its file name) and links to a question to try.
 */
export const featureExamples = [
  {
    part: "LM2596", type: "Spec lookup", name: "Skip the Ctrl+F",
    description: "Finding one spec in a PDF means paging through every match. Ask instead, and get the value with its datasheet row.",
    clip: "datasheet-to-answer",
      label: "Searching the LM2596 PDF for the current limit, then asking KiCraft and getting 4.5 A typical " +
        "with a citation",
    link: questionHref("What is the LM2596 current limit?"), action: "Ask about the current limit",
  },
  {
    part: "LM2596", type: "Reference circuit", name: "Ask the way you'd ask an engineer",
    description: "Every value in the answer comes with its source: a passage, a table, or the schematic itself.",
    clip: "ask-cited-answer",
      label: "An answer listing the LM2596 reference circuit's parts with citations, then the schematic zooming onto " +
        "the 33 µH inductor",
    link: questionHref(questions.referenceCircuit), action: "Ask about this circuit",
  },
  {
    part: "LM2596", type: "Evidence", name: "Open the source of any citation",
    description: "Hover a citation to preview it, then open the whole chunk: summary, original text, figures, and tables.",
    clip: "citation-to-chunk",
      label: "Hovering a citation to preview it, then opening the cited chunk and stepping through its summary, text, figure, " +
        "and package table",
    link: "/library", action: "Browse the library",
  },
  {
    part: "LM555", type: "Characteristic curve", name: "Read a load curve",
    description: "KiCraft reads values off the datasheet's graphs too, and cites the figure they came from.",
    clip: "read-a-curve", label: "A marker tracing the LM555 load curve, then an answer giving 1.3, 1.4, and 1.6 V at 1, 10, and 100 mA",
    link: questionHref(questions.loadCurve), action: "Ask about this curve",
  },
];
