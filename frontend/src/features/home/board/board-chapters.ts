/**
 * The homepage board story's text: one chapter per scroll stop. The first follows the copper
 * routing; each of the others points at a component on the board and links to a question.
 */

import { questionHref, questions } from "@/lib/content/questions";

export type BoardChapter = {
  /** The component's reference designator on the board, or null for the routing chapter. */
  reference: string | null;
  name: string;
  /** Scroll fraction (0 to 1) at which this chapter takes over. */
  start: number;
  /** Which side of the board the text sits on in the wide layout. */
  side: "left" | "right";
  feature: string;
  note: string;
  action: string;
  href: string;
};

/** The chapters that point at a component, in scroll order; each gets a label on the board. */
export const componentChapters: (BoardChapter & { reference: string })[] = [
  {
    reference: "X6", name: "USB-C", start: .55, side: "left",
    feature: "Check a package against its footprint",
    note: "Look at the mounting pads under the USB-C shell. When you’re checking fit, KiCraft can find the package " +
          "dimensions and the datasheet table they came from.",
    action: "Compare two LM2596 packages", href: questionHref(questions.packageDimensions),
  },
  {
    reference: "IC1", name: "RP2040", start: .71, side: "right",
    feature: "Find out what a pin does",
    note: "Every trace leaving this chip starts at a pin. Ask about a pin by name, then open the cited passage to read the " +
          "manufacturer’s description in context.",
    action: "Look up the LM317 adjust pin", href: questionHref(questions.pinFunctions),
  },
  {
    reference: "JP1", name: "Pin header", start: .86, side: "left",
    feature: "Read an output curve under load",
    note: "What happens to the output voltage when a device on the header draws current? Try that question with the LM555 " +
          "and inspect the cited curve alongside the answer.",
    action: "Ask about the LM555 load curve", href: questionHref(questions.loadCurve),
  },
];

const routingChapter: BoardChapter = {
  reference: null, name: "Copper routing", start: .34, side: "right", feature: "Find a reference circuit",
  note: "The lit trace carries data from the RP2040 to the onboard LED. For a power-rail design, KiCraft can pull up the " +
      "manufacturer’s circuit and point out which connections to keep short.",
  href: "#how-it-works", action: "Inspect the LM2596 reference circuit",
};

/** Every chapter in scroll order. */
export const boardChapters: BoardChapter[] = [routingChapter, ...componentChapters];

/** Shown under the board in the wide layout. */
export const boardInstructions = "Drag to turn the board, scroll to take it apart. Click it to light the traces.";
