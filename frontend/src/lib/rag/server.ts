/** Server-only connection to the existing FastAPI service. */

import "server-only";

import { cache } from "react";
import { RagError, responseError } from "./http";
import { ragPaths } from "./paths";
import type { ChunkPage, DocumentList, IndexedDocument } from "./types";

const defaultOrigin = "http://127.0.0.1:8001";

/** Forward an internal, fixed-purpose API path to the configured service. */
export async function fetchRag(path: string, init?: RequestInit, params?: URLSearchParams): Promise<Response> {
  try {
    const base = new URL(process.env.API_BASE_URL || defaultOrigin);
    if (base.protocol !== "http:" && base.protocol !== "https:") {
      throw new Error("Unsupported RAG API scheme.");
    }
    base.pathname = base.pathname.replace(/\/$/, "") + path;
    base.search = params?.toString() ?? "";
    // Redirects are refused unless the caller asks to see them (the PDF route answers with one).
    return await fetch(base, { ...init, cache: "no-store", redirect: init?.redirect ?? "error" });
  } catch (error) {
    if (init?.signal?.aborted && init.signal.reason?.name !== "TimeoutError") throw error;
    throw new RagError(502, "Could not reach the RAG API. Check that the backend is running.", undefined, "connection_lost");
  }
}

async function getJson<T>(path: string, params?: URLSearchParams): Promise<T> {
  const response = await fetchRag(path, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  }, params);
  if (!response.ok) throw await responseError(response);
  return response.json() as Promise<T>;
}

/** List current indexed documents for the server-rendered library. */
export function getDocuments(): Promise<DocumentList> {
  return getJson(ragPaths.documents);
}

/**
 * One document as ``/v1/documents`` lists it (its name, maker and literature number), or undefined
 * when it is not listed or the API cannot answer. Asked once per server render: ``cache`` shares the
 * answer between a page and its metadata.
 */
export const getDocument = cache(async (id: string): Promise<IndexedDocument | undefined> => {
  return getDocuments().then(({ items }) => items.find((document) => document.id === id), () => undefined);
});

/** Read one page of stored chunks from a document. */
export function getDocumentChunks(id: string, offset: number, limit: number): Promise<ChunkPage> {
  return getJson(ragPaths.documentChunks(id), new URLSearchParams({ offset: String(offset), limit: String(limit) }));
}
