/** Worked examples transcribed from the datasheets already indexed by KiCraft. */

import { questions } from "@/lib/content/questions";

type Evidence =
  | { image: string; alt: string; width: number; height: number }
  | { columns: [string, string]; rows: [string, string][] };

type Example = {
  id: string;
  label: string;
  part: string;
  document: string;
  question: string;
  answer: string;
  facts?: [string, string][];
  note: string;
  source: string;
  evidence: Evidence;
};

export const designExamples: Example[] = [
  {
    id: "power",
    label: "Reference circuit",
    part: "LM2596",
    document: "lm2596",
    question: questions.referenceCircuit,
    answer: "The Texas Instruments reference circuit converts an unregulated 12 V input to a 5 V, 3 A output. " +
          "It uses the fixed 5 V version of the regulator.",
    facts: [
      ["Inductor", "33 µH"],
      ["Catch diode", "1N5824"],
      ["Input capacitor", "680 µF"],
      ["Output capacitor", "220 µF"],
    ],
    note: "For layout, the datasheet calls for short leads between the input capacitor and the regulator.",
    source: "LM2596 datasheet, typical application and §9.1.1",
    evidence: {
      image: "/kicraft/lm2596-typical-application.jpg",
      alt: "LM2596 fixed-output reference schematic with a 12 V input and a 5 V, 3 A output",
      width: 1862,
      height: 401,
    },
  },
  {
    id: "curve",
    label: "Load curve",
    part: "LM555",
    document: "lm555",
    question: questions.loadCurve,
    answer: "The plot shows the difference between the supply voltage and the high output voltage. " +
          "That drop increases as the timer sources more current.",
    note: "Choose the curve for your temperature before reading across to the voltage axis. " +
          "Figure 3 plots three temperatures for supplies from 5 V to 15 V.",
    source: "LM555 datasheet, Figure 3",
    evidence: {
      image: "/kicraft/lm555-characteristic-3.jpg",
      alt: "LM555 high-output voltage drop versus source current at −55 °C, 25 °C and 125 °C",
      width: 790,
      height: 731,
    },
  },
  {
    id: "pins",
    label: "Pin functions",
    part: "LM317",
    document: "lm317",
    question: questions.pinFunctions,
    answer: "Connect a resistor divider to ADJUST to set the output voltage. INPUT receives the supply, and OUTPUT feeds the load.",
    note: "This table covers TO-220 (legacy chip), TO-263, and SOT-223. Check the package drawing before assigning the footprint.",
    source: "LM317 datasheet, §5 pin functions",
    evidence: {
      columns: ["Pin", "Function"],
      rows: [["1", "ADJUST"], ["2 and tab", "OUTPUT"], ["3", "INPUT"]],
    },
  },
  {
    id: "package",
    label: "Package dimensions",
    part: "LM2596",
    document: "lm2596",
    question: questions.packageDimensions,
    answer: "The datasheet lists nominal body sizes for the five-pin TO-220 and TO-263 versions. " +
          "Use the package code to match the drawing to the part you’ll order.",
    note: "For land pattern and clearance checks, use the detailed package drawing.",
    source: "LM2596 datasheet, package information",
    evidence: {
      columns: ["Package", "Nominal body size"],
      rows: [["NDH (TO-220)", "14.986 × 10.16 mm"], ["KTT (TO-263)", "10.10 × 8.89 mm"]],
    },
  },
];
