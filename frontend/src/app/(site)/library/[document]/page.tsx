/**
 * The old address of a document's chunk view, ``/library/<id>``. The library now opens a document's
 * original PDF instead, so links and search results that still point here go to that PDF.
 */

import { notFound, permanentRedirect } from "next/navigation";
import { documentPdfSrc } from "@/lib/rag/paths";

type Props = { params: Promise<{ document: string }> };

/** Send the visitor to the document's PDF; ids outside the API's pattern are not documents. */
export default async function DocumentPage({ params }: Props) {
  const { document } = await params;
  if (!/^[\w-]+$/.test(document)) notFound();
  permanentRedirect(documentPdfSrc(document));
}
