/** Interactive workspace. Search engines can follow its public navigation. */

import type { Metadata } from "next";
import { AskWorkspace } from "@/features/ask/ask-workspace";

export const metadata: Metadata = {
  title: "Ask",
  description: "Ask KiCraft a PCB design question and inspect its supporting datasheet evidence.",
  robots: { index: false, follow: true },
};

/** Pass a suggested question into the composer for the user to review; the API checks its length when it is sent. */
export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const question = typeof q === "string" ? q : "";
  return <AskWorkspace key={question} initialQuestion={question} />;
}
