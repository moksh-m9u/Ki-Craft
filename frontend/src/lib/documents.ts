/**
 * The indexed documents as the API lists them, with what people call each one (name, maker,
 * literature number from the ``documents`` table), shared by every client component on a page.
 */

"use client";

import { useEffect, useState } from "react";
import { launchLibrary } from "./content/parts";
import { listDocuments } from "./rag/client";
import type { IndexedDocument } from "./rag/types";

/** One request per page load, shared by every caller; forgotten when it fails so the next caller tries again. */
let shared: Promise<IndexedDocument[]> | null = null;

/** Read the list once, waiting up to a minute for a sleeping API to wake. */
function load(): Promise<IndexedDocument[]> {
  shared ??= listDocuments(AbortSignal.timeout(60_000)).then(({ items }) => items).catch((error: unknown) => {
    shared = null;
    throw error;
  });
  return shared;
}

/** The indexed documents; null until the API answers, and when it cannot. Asking also wakes a sleeping API. */
export function useDocuments(): IndexedDocument[] | null {
  const [documents, setDocuments] = useState<IndexedDocument[] | null>(null);
  useEffect(() => {
    let current = true;
    load().then((items) => { if (current) setDocuments(items); }, () => undefined);
    return () => { current = false; };
  }, []);
  return documents;
}

/** The ids of the indexed documents: the launch library until the API answers, and if it cannot. */
export function useIndexedIds(): string[] {
  const documents = useDocuments();
  return documents?.length ? documents.map(({ id }) => id) : launchLibrary;
}

/** One document as the API lists it, or undefined until it answers or for an unknown id. */
export function useDocument(id: string): IndexedDocument | undefined {
  return useDocuments()?.find((document) => document.id === id);
}

/** The name printed on a document, or its id when none is recorded. */
export function documentName(document: IndexedDocument | undefined, id: string): string {
  return document?.name ?? id;
}

/**
 * The documents a list of retrieved chunks comes from, the one with the most chunks first. Chunks
 * arrive best-ranked first and the sort is stable, so a tie goes to the document of the better hit.
 */
export function documentsByPassages(chunks: readonly { source: string }[]): string[] {
  const counts = new Map<string, number>();
  for (const { source } of chunks) counts.set(source, (counts.get(source) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([source]) => source);
}
