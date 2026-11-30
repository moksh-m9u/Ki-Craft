/** Public navigation to source chunks, with indexing reserved for the library landing page. */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DocumentChunks } from "@/features/library/document-chunks";
import { documentHref } from "@/lib/site";
import { RagError } from "@/lib/rag/http";
import { partInfo } from "@/lib/parts";
import { questionHref } from "@/lib/questions";
import { getDocumentChunks } from "@/lib/rag/server";

export const dynamic = "force-dynamic";
const chunksPerPage = 12;

type Props = {
  params: Promise<{ document: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

/** Tell search engines how to handle raw document chunks. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { document } = await params;
  return { title: `${document} document chunks`, robots: { index: false, follow: true } };
}

/** Read page bounds, render the current chunk page, or return a missing-document page. */
export default async function DocumentPage({ params, searchParams }: Props) {
  const [{ document }, { page: rawPage }] = await Promise.all([params, searchParams]);
  if (!document || /[\/\\\u0000-\u001f]/.test(document) || document === "." || document === "..") notFound();
  const requested = typeof rawPage === "string" && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  const result = await getDocumentChunks(document, (page - 1) * chunksPerPage, chunksPerPage).catch((error: unknown) => {
    if (error instanceof RagError && error.status === 404) notFound();
    return null;
  });
  const info = partInfo(document);
  if (result && !result.items.length && page > 1) redirect(documentHref(document, Math.max(1, Math.ceil(result.total / chunksPerPage))));

  return (
    <section className="library-page document-page page-width">
      <Link className="library-back" href="/library" prefetch={false}>← Datasheet library</Link>
      <header className="library-heading">
        {info && <p className="section-label">{info.kind} · {info.maker}</p>}
        <h1>{info?.name ?? document}</h1>
        {info && <p>{info.description}</p>}
        <p>Source chunks in the order they appear in the document.</p>
        <Link className="button" href={questionHref(info?.starter ?? `What are the key specifications and design considerations for ${document}?`)}>Ask about this part <span aria-hidden="true">↗</span></Link>
      </header>
      {result ? <DocumentChunks document={document} page={page} data={result} /> : (
        <div className="library-message">
          <p className="inline-error">The document’s chunks are temporarily unavailable.</p>
          <a href={documentHref(document, page)} className="button">Retry document</a>
        </div>
      )}
    </section>
  );
}
