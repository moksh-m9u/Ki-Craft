/** Keep API routing and figure addressing independent of view components. */

const figurePathPattern = /^\/v1\/images\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/\d+$/i;
/** A document id is its PDF's file name without ``.pdf``: letters, digits, ``_`` and ``-``. */
const documentPdfPattern = /^\/v1\/documents\/[\w-]+\/pdf$/;

export const ragPaths = {
  health: "/health",
  documents: "/v1/documents",
  providers: "/v1/providers",
  retrieve: "/v1/retrieve",
  stream: "/v1/query/stream",
  allowance: "/v1/allowance",
  documentChunks: (id: string) => `/v1/documents/${encodeURIComponent(id)}/chunks`,
  documentPdf: (id: string) => `/v1/documents/${encodeURIComponent(id)}/pdf`,
};

/** Return the same-origin URL that opens a document's original PDF (a redirect to storage). */
export function documentPdfSrc(id: string): string {
  return `/api/rag${ragPaths.documentPdf(id)}`;
}

/** Whether a path is a document's PDF route, which answers with a redirect to storage. */
export function isDocumentPdf(path: string): boolean {
  return documentPdfPattern.test(path);
}

/** Return a same-origin figure URL for a stable path from the API. */
export function figureSrc(path: string): string | null {
  return figurePathPattern.test(path) ? `/api/rag${path}` : null;
}

/** Resolve only routes the browser needs through its local proxy. */
export function proxyPath(method: string, parts: string[]): string | null {
  const path = `/${parts.join("/")}`;
  if (method === "POST") {
    return parts.every((part) => !part.includes("/")) &&
      (path === ragPaths.retrieve || path === ragPaths.stream) ? path : null;
  }
  if (method !== "GET") return null;
  if (path === ragPaths.health && parts.length === 1) return path;
  if ((path === ragPaths.providers || path === ragPaths.documents || path === ragPaths.allowance) && parts.length === 2) return path;
  if (parts.length === 4 && isDocumentPdf(path)) return path;
  return parts.length === 4 && figureSrc(path) ? path : null;
}
