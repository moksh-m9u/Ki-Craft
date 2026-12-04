/** Public navigation to source chunks, with indexing reserved for the library landing page. */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LitBackdrop } from "@/features/backdrop/lit-backdrop";
import { DocumentChunks } from "@/features/library/document-chunks";
import { documentHref, publicMetadata } from "@/lib/content/site";
import { RagError } from "@/lib/rag/http";
import { partInfo, starterQuestion } from "@/lib/content/parts";
import { questionHref } from "@/lib/content/questions";
import { getDocument, getDocumentChunks } from "@/lib/rag/server";

export const dynamic = "force-dynamic";
const chunksPerPage = 12;

type Props = {
  params: Promise<{ document: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

/**
 * Give each document's first page its own title and description so searches for the part can
 * find it; later pages repeat that content in pieces, so search engines skip them.
 */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ document }, { page }] = await Promise.all([params, searchParams]);
  const info = partInfo(document);
  const listed = await getDocument(document);
  const name = listed?.name ?? document;
  const documentKind = info?.kind === "Application note" ? "application note" : "datasheet";
  const title = !info
      ? `${name} document`
      : documentKind === "datasheet"
        ? `${name} datasheet: ${info.kind.toLowerCase()}`
        : `${name} application note`;
  const maker = listed?.maker ? `${listed.maker} ` : "";
  const description = info
    ? `${info.description} Read the ${maker}${name} ${documentKind}'s original text, figures and tables, and ask KiCraft about it.`
    : `Read the original text, figures and tables of ${name}, and ask KiCraft about it.`;
  const firstPage = page === undefined || page === "1";
  return {
    ...publicMetadata(documentHref(document), title, description),
    ...(!firstPage && { robots: { index: false, follow: true } }),
  };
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
  const listed = await getDocument(document);
  if (result && !result.items.length && page > 1) redirect(documentHref(document, Math.max(1, Math.ceil(result.total / chunksPerPage))));

  return (
    <LitBackdrop variant="board">
    <section className="content-page document-page page-width">
      <Link className="library-back" href="/library" prefetch={false}>← Datasheet library</Link>
      <header className="page-heading">
        {info && <p className="document-eyebrow">{info.kind}{listed?.maker && <span>{listed.maker}</span>}</p>}
        <h1>{listed?.name ?? document}</h1>
        {info && <p>{info.description}</p>}
        <Link className="button" href={questionHref(starterQuestion(document))}>
          Ask about this part <span aria-hidden="true">↗</span>
        </Link>
      </header>
      {result ? <DocumentChunks document={document} page={page} data={result} /> : (
        <div className="library-message">
          <p className="inline-error">The document’s chunks are temporarily unavailable.</p>
          <a href={documentHref(document, page)} className="button">Retry document</a>
        </div>
      )}
    </section>
    </LitBackdrop>
  );
}
