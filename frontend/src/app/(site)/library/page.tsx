/** Public catalogue, rendered from the current document API. */

import Link from "next/link";
import { CircuitBackdrop } from "@/features/home/circuit-backdrop";
import { itemCount } from "@/lib/format";
import { DocumentList } from "@/features/library/document-list";
import { getDocuments } from "@/lib/rag/server";
import { publicMetadata } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata = publicMetadata(
  "/library",
  "Electronics Datasheet Library",
  "Browse the electronics datasheets and application notes indexed by KiCraft. Explore their original text, figures, and tables.",
);

/** Display document links in the server response and handle an unavailable catalogue. */
export default async function LibraryPage() {
  const documents = await getDocuments().catch(() => null);
  return (
    <div className="backdrop-page">
      <CircuitBackdrop variant="shelf" />
      <section className="library-page page-width">
        <header className="library-heading">
          <h1>Datasheet library</h1>
          <p>Browse the documents KiCraft searches when you ask a question. Open a chunk to see its original text, tables, and figures.</p>
          <Link className="button" href="/ask">Ask KiCraft <span aria-hidden="true">↗</span></Link>
        </header>
        {documents ? (
          documents.items.length > 0 ? (
            <>
              <p className="page-count">{itemCount(documents.total, "indexed document")}</p>
              <DocumentList documents={documents.items} />
            </>
          ) : <p className="empty-state library-message">The library has no indexed documents yet.</p>
        ) : (
          <div className="library-message">
            <p className="inline-error">The document API is unavailable.</p>
            <a href="/library" className="button">Retry library</a>
          </div>
        )}
      </section>
    </div>
  );
}
