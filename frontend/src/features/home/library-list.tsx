/** The indexed documents on Home, read live from the API with the launch library as the first paint. */

"use client";

import Link from "next/link";
import { partInfo } from "@/lib/content/parts";
import { documentPdfSrc } from "@/lib/rag/paths";
import { useDocuments, useIndexedIds } from "@/lib/documents";

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Render the "Ask or browse" copy and one link per indexed document. */
export function LibraryList() {
  const ids = useIndexedIds();
  const documents = useDocuments();
  const count = words[ids.length] ?? String(ids.length);
  return (
    <>
      <p>Try a saved question in <Link href="/ask">Ask</Link>, or open one of the {count} indexed documents.</p>
      <ul className="corpus-list" aria-label="Indexed documents">
        {ids.map((id) => {
          const about = [partInfo(id)?.kind, documents?.find((document) => document.id === id)?.maker].filter(Boolean).join(" · ");
          return <li key={id}><a href={documentPdfSrc(id)} target="_blank" rel="noopener noreferrer" title={about || undefined}>{id.toUpperCase()}</a></li>;
        })}
      </ul>
    </>
  );
}
