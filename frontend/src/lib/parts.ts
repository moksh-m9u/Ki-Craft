/** What each indexed document is, in words a student recognises, and spotting part numbers the library lacks. */

export type PartInfo = {
  /** The name printed on the document, which may differ from the id's case. */
  name: string;
  kind: string;
  maker: string;
  description: string;
  /** A question the document answers well, used to start a chat about it. */
  starter: string;
};

/** Keyed by the lowercased document id from ``/v1/documents``. */
const catalogue: Record<string, PartInfo> = {
  lm2596: {
    name: "LM2596", kind: "Step-down switching regulator", maker: "Texas Instruments",
    description: "A 3 A, 150 kHz buck converter with fixed 3.3 V, 5 V and 12 V versions and an adjustable one.",
    starter: "What does the 12 V to 5 V LM2596-5.0 reference circuit use for its inductor, diode, and capacitors?",
  },
  lm317: {
    name: "LM317", kind: "Adjustable linear regulator", maker: "Texas Instruments",
    description: "A three-pin positive regulator that sets 1.25 V to 37 V with two resistors and supplies up to 1.5 A.",
    starter: "What are the LM317 pin functions, and how does the adjust pin set the output voltage?",
  },
  tlv1117: {
    name: "TLV1117", kind: "Low-dropout linear regulator", maker: "Texas Instruments",
    description: "An 800 mA regulator for inputs up to 15 V, in fixed 1.5 V to 5 V versions and an adjustable one.",
    starter: "What is the TLV1117 dropout voltage at its maximum output current?",
  },
  lm555: {
    name: "LM555", kind: "Timer", maker: "Texas Instruments",
    description: "The classic 555 timer for delays and oscillators, timing from microseconds to hours in astable or monostable mode.",
    starter: "How do I set the LM555 frequency and duty cycle in astable mode?",
  },
  ne555: {
    name: "NE555", kind: "Precision timer", maker: "Texas Instruments",
    description: "The NE555 family of precision timers, with a 200 mA output and supplies from 5 V to 15 V.",
    starter: "How do I set the NE555 output pulse width in monostable mode?",
  },
  an699: {
    name: "AN699", kind: "Application note", maker: "Microchip",
    description: "How to design analog anti-aliasing low-pass filters in front of an ADC in a data acquisition system.",
    starter: "Why does AN699 recommend an analog anti-aliasing filter before the ADC?",
  },
};

/** The launch library, shown until ``/v1/documents`` answers and kept if it cannot be reached. */
export const launchLibrary = ["lm2596", "lm317", "tlv1117", "lm555", "ne555", "AN699"];

/** Describe an indexed document, or return undefined for one added after this list was written. */
export function partInfo(id: string): PartInfo | undefined {
  return catalogue[id.toLowerCase()];
}

/**
 * Tokens shaped like part numbers: at least two letters then two digits (LM7805, ESP32,
 * ATmega328P, STM32F103) or a discrete like 1N4148 and 2N2222.
 */
const partNumber = /\b(?:[a-z]{2,}-?\d{2,}[a-z0-9]*|\d[n]\d{3,5}[a-z]?)\b/gi;
/** Package names look like part numbers but are not parts. */
const packageName = /^(?:to|sot|soic|so|dip|pdip|qfn|vqfn|wqfn|qfp|lqfp|tqfp|tssop|htssop|msop|ssop|sop|bga|dpak|ddpak|son|wson|vson|sod|smd|smb|sma|smc)-?\d/i;

/**
 * Return the part numbers in a question that no indexed document covers, in order, without repeats.
 *
 * A token counts as covered when it contains an indexed id, so LM2596-5.0 and LM317T match
 * their documents.
 */
export function unindexedParts(question: string, indexedIds: string[]): string[] {
  const ids = indexedIds.map((id) => id.toLowerCase());
  const found: string[] = [];
  for (const [token] of question.matchAll(partNumber)) {
    const lower = token.toLowerCase();
    if (packageName.test(token) || ids.some((id) => lower.includes(id))) continue;
    if (!found.some((part) => part.toLowerCase() === lower)) found.push(token);
  }
  return found;
}
