/** The indexed documents on Home, read live from the API with the launch library as the first paint. */

"use client";

import Link from "next/link";
import { partInfo } from "@/lib/content/parts";
import { documentHref } from "@/lib/content/site";
import { useIndexedParts } from "@/lib/use-indexed-parts";

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Render the "Ask or browse" copy and one link per indexed document. */
export function LibraryList() {
  const ids = useIndexedParts();
  const count = words[ids.length] ?? String(ids.length);
  return (
    <>
      <p>Try a saved question in <Link href="/ask">Ask</Link>, or open one of the {count} indexed documents.</p>
      <ul className="corpus-list" aria-label="Indexed documents">
        {ids.map((id) => {
          const info = partInfo(id);
          return <li key={id}><Link href={documentHref(id)} prefetch={false} title={info ? `${info.kind} · ${info.maker}` : undefined}>{id.toUpperCase()}</Link></li>;
        })}
      </ul>
    </>
  );
}
