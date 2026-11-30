/** The indexed documents on Home, read live from the API with the launch library as the first paint. */

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listDocuments } from "@/lib/rag/client";
import { documentHref } from "@/lib/site";

/** Shown until the API answers, and kept if it cannot be reached. */
const launchLibrary = ["lm2596", "lm317", "tlv1117", "lm555", "ne555", "AN699"];
const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Render the "Ask or browse" copy and one link per indexed document. */
export function LibraryList() {
  const [ids, setIds] = useState(launchLibrary);

  useEffect(() => {
    // Asking also wakes a sleeping Render instance before the visitor reaches Ask.
    const controller = new AbortController();
    listDocuments(controller.signal)
      .then(({ items }) => { if (items.length) setIds(items.map(({ id }) => id)); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const count = words[ids.length] ?? String(ids.length);
  return (
    <>
      <p>Try a saved question in <Link href="/ask">Ask</Link>, or open one of the {count} indexed documents.</p>
      <ul className="corpus-list" aria-label="Indexed documents">
        {ids.map((id) => <li key={id}><Link href={documentHref(id)} prefetch={false}>{id.toUpperCase()}</Link></li>)}
      </ul>
    </>
  );
}
