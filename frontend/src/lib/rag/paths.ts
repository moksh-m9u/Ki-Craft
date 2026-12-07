/** Keep API routing and figure addressing independent of view components. */

const figurePathPattern = /^\/v1\/images\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/\d+$/i;
/** A document id is its PDF's file name without ``.pdf``: letters, digits, ``_`` and ``-``. */
const documentPdfPattern = /^\/v1\/documents\/[\w-]+\/pdf$/;
const uuid = "[\\da-f]{8}-(?:[\\da-f]{4}-){3}[\\da-f]{12}";
/** One saved chat (read, delete) and one question in it (save). */
const chatPattern = new RegExp(`^/v1/chats/${uuid}$`, "i");
const chatTurnPattern = new RegExp(`^/v1/chats/${uuid}/turns/\\d{1,3}$`, "i");

export const ragPaths = {
  health: "/health",
  documents: "/v1/documents",
  providers: "/v1/providers",
  retrieve: "/v1/retrieve",
  stream: "/v1/query/stream",
  allowance: "/v1/allowance",
  documentChunks: (id: string) => `/v1/documents/${encodeURIComponent(id)}/chunks`,
  documentPdf: (id: string) => `/v1/documents/${encodeURIComponent(id)}/pdf`,
  chats: "/v1/chats",
  chat: (id: string) => `/v1/chats/${encodeURIComponent(id)}`,
  chatTurn: (id: string, position: number) => `/v1/chats/${encodeURIComponent(id)}/turns/${position}`,
};

/** Whether a string is a chat id: a UUID, as the site makes them. */
export function isChatId(value: string): boolean {
  return new RegExp(`^${uuid}$`, "i").test(value);
}

/** The site's own address of a saved chat, as other chat apps give each conversation a link. */
export function chatPage(id: string): string {
  return `/ask/c/${encodeURIComponent(id)}`;
}

/** Whether a path is one of the saved-chat routes, which need to know who is asking. */
export function isChatPath(path: string): boolean {
  return path === ragPaths.chats || chatPattern.test(path) || chatTurnPattern.test(path);
}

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
  if (parts.some((part) => part.includes("/"))) return null;
  if (method === "PUT") return chatTurnPattern.test(path) ? path : null;
  if (method === "DELETE") return chatPattern.test(path) ? path : null;
  if (method === "POST") return path === ragPaths.retrieve || path === ragPaths.stream ? path : null;
  if (method !== "GET") return null;
  if (path === ragPaths.health && parts.length === 1) return path;
  if ([ragPaths.providers, ragPaths.documents, ragPaths.allowance, ragPaths.chats].includes(path) && parts.length === 2) return path;
  if (chatPattern.test(path)) return path;
  if (parts.length === 4 && isDocumentPdf(path)) return path;
  return parts.length === 4 && figureSrc(path) ? path : null;
}
