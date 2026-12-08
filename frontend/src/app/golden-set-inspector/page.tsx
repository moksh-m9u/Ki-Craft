/** Direct-access workspace for browsing the evaluation datasets. */

import type { Metadata } from "next";
import { GoldenSetInspector } from "@/features/golden-sets/golden-set-inspector";
import datasets from "@/features/golden-sets/golden-sets.json";

export const metadata: Metadata = {
  title: "Golden Set Inspector",
  description: "Inspect KiCraft's evaluation questions and their source evidence.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Render both snapshots without fetching evaluation records from the API. */
export default function GoldenSetInspectorPage() {
  return <GoldenSetInspector datasets={datasets} />;
}
