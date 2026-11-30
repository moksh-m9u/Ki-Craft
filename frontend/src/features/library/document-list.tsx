/** Link each indexed document to its stored chunks, describe the part, and show the API's actual counts. */

import Link from "next/link";
import { partInfo } from "@/lib/parts";
import { questionHref } from "@/lib/questions";
import { documentHref } from "@/lib/site";
import type { IndexedDocument } from "@/lib/rag/types";
import "./library.css";

/** Render the library cards on the server so their links are crawlable. */
export function DocumentList({ documents }: { documents: IndexedDocument[] }) {
  return (
    <ul className="document-grid">
      {documents.map((document) => {
        const info = partInfo(document.id);
        return (
          <li key={document.id} className="document-card">
            <div className="document-name">
              <svg width="23" height="25" viewBox="0 0 23 25" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                <path d="M5 2.5h8l5 5v14.75H5zM13 2.5v5h5M8 12h7m-7 4h7" />
              </svg>
              {/* The card's whole area opens the document through this link's stretched ::after. */}
              <Link href={documentHref(document.id)} prefetch={false} className="document-link"><strong>{info?.name ?? document.id}</strong></Link>
              <span aria-hidden="true">↗</span>
            </div>
            {info && (
              <div className="document-about">
                <p className="document-kind">{info.kind} · {info.maker}</p>
                <p>{info.description}</p>
              </div>
            )}
            <dl>
              <div><dt>Chunks</dt><dd>{document.chunk_count}</dd></div>
              <div><dt>Figures</dt><dd>{document.image_count}</dd></div>
              <div><dt>Tables</dt><dd>{document.table_count}</dd></div>
            </dl>
            <Link className="document-ask" href={questionHref(info?.starter ?? `What are the key specifications and design considerations for ${document.id}?`)} prefetch={false}>
              Ask about this part <span aria-hidden="true">→</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
