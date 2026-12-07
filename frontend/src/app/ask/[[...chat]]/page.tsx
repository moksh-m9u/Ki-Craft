/**
 * Interactive workspace. ``/ask`` opens a new chat; ``/ask/c/<chat id>`` opens a saved chat, as in other
 * chat apps, so a reload or a bookmark comes back to the same chat. One optional catch-all page serves
 * both, so moving between them keeps the workspace mounted. Search engines can follow its public navigation.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AskWorkspace } from "@/features/ask/ask-workspace";
import { isChatId } from "@/lib/rag/paths";

export const metadata: Metadata = {
  title: "Ask",
  description: "Ask KiCraft a PCB design question and inspect its supporting datasheet evidence.",
  robots: { index: false, follow: true },
};

type Props = {
  params: Promise<{ chat?: string[] }>;
  searchParams: Promise<{ q?: string | string[] }>;
};

/**
 * Pass a suggested question into the composer for the user to review (the API checks its length when
 * it is sent), or the saved chat named in the path to open.
 */
export default async function AskPage({ params, searchParams }: Props) {
  const [{ chat = [] }, { q }] = await Promise.all([params, searchParams]);
  if (chat.length > 0 && !(chat.length === 2 && chat[0] === "c" && isChatId(chat[1]))) notFound();
  const question = typeof q === "string" ? q : "";
  return <AskWorkspace key={question} initialQuestion={question} initialChat={chat[1] ?? null} />;
}
