/** Interactive workspace. Search engines can follow its public navigation. */

import type { Metadata } from "next";
import { AskWorkspace } from "@/features/ask/ask-workspace";
import { questionLimit } from "@/lib/content/questions";

export const metadata: Metadata = {
  title: "Ask",
  description: "Ask KiCraft a PCB design question and inspect its supporting datasheet evidence.",
  robots: { index: false, follow: true },
};

/** Pass a suggested question into the composer for the user to review. */
export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const question = typeof q === "string" ? Array.from(q).slice(0, questionLimit).join("") : "";
  return <AskWorkspace key={question} initialQuestion={question} />;
}
