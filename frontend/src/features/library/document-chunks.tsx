/** A paginated outline of stored chunks with the same content view used in Ask. */

import Link from "next/link";
import { itemCount } from "@/lib/format";
import { ChunkContent } from "@/features/evidence/chunk-content";
import type { ChunkPage } from "@/lib/rag/types";
import { documentHref } from "@/lib/site";
import "./library.css";

/** List this page's chunks in document order and link to adjacent pages. */
export function DocumentChunks({ document, page, data }: { document: string; page: number; data: ChunkPage }) {
  const end = data.offset + data.items.length;
  return (
    <>
      <p className="page-count">Chunks {data.offset + 1}–{end} of {data.total}</p>
      <div className="document-chunks">
        {data.items.map((chunk) => (
          <details className="document-chunk" key={chunk.record_id}>
            <summary>
              <span className="document-chunk-id">Chunk {chunk.chunk_id}</span>
              <span>{itemCount(chunk.image_urls.length, "figure")} · {itemCount(chunk.tables_html.length, "table")}</span>
              <span aria-hidden="true">+</span>
            </summary>
            <ChunkContent chunk={chunk} />
          </details>
        ))}
      </div>
      {(page > 1 || end < data.total) && (
        <nav className="library-pagination" aria-label="Chunk pages">
          {page > 1 ? <Link className="button" href={documentHref(document, page - 1)} prefetch={false}>← Previous</Link> : <span />}
          {end < data.total && <Link className="button" href={documentHref(document, page + 1)} prefetch={false}>Next →</Link>}
        </nav>
      )}
    </>
  );
}
