/** Link each indexed document to its stored chunks and show the API's actual counts. */

import Link from "next/link";
import { documentHref } from "@/lib/site";
import type { IndexedDocument } from "@/lib/rag/types";
import "./library.css";

/** Render the library cards on the server so their links are crawlable. */
export function DocumentList({ documents }: { documents: IndexedDocument[] }) {
  return (
    <ul className="document-grid">
      {documents.map((document) => (
        <li key={document.id}>
          <Link href={documentHref(document.id)} prefetch={false} className="document-card">
            <div className="document-name">
              <svg width="23" height="25" viewBox="0 0 23 25" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                <path d="M5 2.5h8l5 5v14.75H5zM13 2.5v5h5M8 12h7m-7 4h7" />
              </svg>
              <strong>{document.id}</strong>
              <span aria-hidden="true">↗</span>
            </div>
            <dl>
              <div><dt>Chunks</dt><dd>{document.chunk_count}</dd></div>
              <div><dt>Figures</dt><dd>{document.image_count}</dd></div>
              <div><dt>Tables</dt><dd>{document.table_count}</dd></div>
            </dl>
          </Link>
        </li>
      ))}
    </ul>
  );
}
