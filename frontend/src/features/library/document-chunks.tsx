/** A paginated outline of stored chunks with the same content view used in Ask. */

import Link from "next/link";
import { itemCount } from "@/lib/format";
import { ChunkContent } from "@/features/evidence/chunk-content";
import type { ChunkPage, StoredChunk } from "@/lib/rag/types";
import { documentHref } from "@/lib/content/site";
import "./library.css";

/** The start of a chunk's original text, for the closed row; the summary is never shown. */
function preview({ raw_text }: StoredChunk): string {
  const text = (raw_text || "A figure or table with no text of its own.").replace(/\s+/g, " ").trim();
  return text.length > 140 ? `${text.slice(0, text.lastIndexOf(" ", 140))}…` : text;
}

/** List this page's chunks in document order and link to adjacent pages. */
export function DocumentChunks({ document, page, data }: { document: string; page: number; data: ChunkPage }) {
  const end = data.offset + data.items.length;
  return (
    <>
      <p className="page-count">Chunks {data.offset + 1}–{end} of {data.total}, in reading order</p>
      <div className="document-chunks">
        {data.items.map((chunk) => (
          <details className="document-chunk" key={chunk.record_id}>
            <summary>
              <span className="document-chunk-head">
                <span className="document-chunk-id">Chunk {chunk.chunk_id}</span>
                <span className="document-chunk-preview">{preview(chunk)}</span>
              </span>
              <span className="document-chunk-kinds">
                {chunk.image_urls.length > 0 && <span>{itemCount(chunk.image_urls.length, "figure")}</span>}
                {chunk.tables_html.length > 0 && <span>{itemCount(chunk.tables_html.length, "table")}</span>}
              </span>
              <span className="document-chunk-toggle" aria-hidden="true" />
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
