/** What each indexed document is, in words a student recognises, and spotting part numbers the library lacks. */

type PartInfo = {
  /** The name printed on the document, which may differ from the id's case. */
  name: string;
  kind: string;
  maker: string;
  /** The publisher's literature number of the ingested revision, as listed in data/README.md. */
  literature: string;
  description: string;
  /** A question the document answers well, used to start a chat about it. */
  starter: string;
  /** More questions to offer after an answer drawn from this document; the starter is offered first. */
  followUps: string[];
};

/** Keyed by the lowercased document id from ``/v1/documents``. */
const catalogue: Record<string, PartInfo> = {
  lm2596: {
    name: "LM2596", kind: "Step-down switching regulator", maker: "Texas Instruments", literature: "SNVS124G",
    description: "A 3 A, 150 kHz buck converter with fixed 3.3 V, 5 V and 12 V versions and an adjustable one.",
    starter: "What does the 12 V to 5 V LM2596-5.0 reference circuit use for its inductor, diode, and capacitors?",
    followUps: [
      "What inductor value does the LM2596 datasheet recommend for a 5 V output at 3 A?",
      "What layout guidelines does the LM2596 datasheet give for the switching loop?",
      "How does the LM2596 compare with the LM317 for making 5 V from 12 V?",
    ],
  },
  lm317: {
    name: "LM317", kind: "Adjustable linear regulator", maker: "Texas Instruments", literature: "SLVS044Z",
    description: "A three-pin positive regulator that sets 1.25 V to 37 V with two resistors and supplies up to 1.5 A.",
    starter: "What are the LM317 pin functions, and how does the adjust pin set the output voltage?",
    followUps: [
      "How do I calculate the LM317 output voltage from R1 and R2?",
      "What input and output capacitors does the LM317 datasheet recommend?",
      "How does the LM317 compare with the TLV1117 on dropout voltage?",
    ],
  },
  tlv1117: {
    name: "TLV1117", kind: "Low-dropout linear regulator", maker: "Texas Instruments", literature: "SLVS561O",
    description: "An 800 mA regulator for inputs up to 15 V, in fixed 1.5 V to 5 V versions and an adjustable one.",
    starter: "What is the TLV1117 dropout voltage at its maximum output current?",
    followUps: [
      "What output capacitor does the TLV1117 need to stay stable?",
      "How does the TLV1117 compare with the LM317 on dropout voltage?",
    ],
  },
  lm555: {
    name: "LM555", kind: "Timer", maker: "Texas Instruments", literature: "SNAS548D",
    description: "The classic 555 timer for delays and oscillators, timing from microseconds to hours in astable or monostable mode.",
    starter: "How do I set the LM555 frequency and duty cycle in astable mode?",
    followUps: [
      "What supply voltage range does the LM555 accept?",
      "How does the LM555 compare with the NE555?",
    ],
  },
  ne555: {
    name: "NE555", kind: "Precision timer", maker: "Texas Instruments", literature: "SLFS022K",
    description: "The NE555 family of precision timers, with a 200 mA output and supplies from 5 V to 15 V.",
    starter: "How do I set the NE555 output pulse width in monostable mode?",
    followUps: [
      "What is the NE555 maximum output current?",
      "How does the NE555 compare with the LM555?",
    ],
  },
  an699: {
    name: "AN699", kind: "Application note", maker: "Microchip", literature: "DS00699B",
    description: "How to design analog anti-aliasing low-pass filters in front of an ADC in a data acquisition system.",
    starter: "Why does AN699 recommend an analog anti-aliasing filter before the ADC?",
    followUps: [
      "How does AN699 choose the filter's corner frequency?",
      "Which filter types does AN699 compare for anti-aliasing?",
    ],
  },
};

/** The launch library, shown until ``/v1/documents`` answers and kept if it cannot be reached. */
export const launchLibrary = ["lm2596", "lm317", "tlv1117", "lm555", "ne555", "AN699"];

/** Describe an indexed document, or return undefined for one added after this list was written. */
export function partInfo(id: string): PartInfo | undefined {
  return catalogue[id.toLowerCase()];
}

/** The question that starts a chat about a document: its catalogue starter, or a generic one for a document added later. */
export function starterQuestion(id: string): string {
  return partInfo(id)?.starter ?? `What are the key specifications and design considerations for ${id}?`;
}

/**
 * Offer up to two follow-up questions about the document an answer used most.
 *
 * ``sources`` are the document ids of the cited chunks (or, failing that, the
 * retrieved ones). The document's starter comes first, then its follow-ups; the
 * question just asked is never offered again.
 */
export function followUpQuestions(sources: string[], asked: string): string[] {
  const counts = new Map<string, number>();
  for (const source of sources) counts.set(source.toLowerCase(), (counts.get(source.toLowerCase()) ?? 0) + 1);
  const [top] = [...counts].sort((a, b) => b[1] - a[1]);
  const info = top ? partInfo(top[0]) : undefined;
  const asking = asked.trim().toLowerCase();
  return (info ? [info.starter, ...info.followUps] : []).filter((question) => question.toLowerCase() !== asking).slice(0, 2);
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
