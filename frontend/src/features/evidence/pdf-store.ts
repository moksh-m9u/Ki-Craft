/**
 * Download each datasheet PDF once per browser, as early as possible, and keep it.
 *
 * The Citations panel starts these downloads as soon as retrieval names the documents, while
 * the model is still writing, so by the time a citation is clicked the PDF is already in the
 * tab. Each downloaded file is also saved in the browser's IndexedDB storage, so a visitor who
 * comes back reads it from their own disk instead of downloading it again: storage bills
 * downloads, and the datasheets never change. A failed download is forgotten, so the next
 * attempt tries again; a saved file pdf.js cannot open is deleted (``forgetPdf``).
 *
 * The file is handed to react-pdf as a ``blob:`` URL: a short string naming bytes held by the
 * browser. react-pdf is given that string, not the bytes themselves, because pdf.js moves raw
 * bytes into its worker and empties them, and react-pdf tracks a load by the ``file`` it was
 * given; a string stays the same on every render and can be read any number of times.
 */

"use client";

import { useEffect, useState } from "react";
import { documentPdfSrc } from "@/lib/rag/paths";

// Raise when a stored datasheet is replaced, so browsers stop using their saved copy.
const cacheVersion = 1;
const databaseName = "kicraft-pdfs";
const storeName = "pdfs";

const downloads = new Map<string, Promise<string>>();
let database: Promise<IDBDatabase | null> | undefined;

/** Open the browser's PDF store once; ``null`` where IndexedDB is unavailable (some private windows). */
function openDatabase(): Promise<IDBDatabase | null> {
  database ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return database;
}

/** Run one request against the PDF store; resolves ``undefined`` if the store cannot be used. */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await openDatabase();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = run(db.transaction(storeName, mode).objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

const storeKey = (source: string): string => `v${cacheVersion}:${source}`;

/** Start (or reuse) loading a document's PDF, from the browser's store or else the network; resolves to a ``blob:`` URL. */
export function loadPdf(source: string): Promise<string> {
  let download = downloads.get(source);
  if (!download) {
    download = (async () => {
      const saved = await withStore<Blob>("readonly", (store) => store.get(storeKey(source)));
      if (saved instanceof Blob && saved.size > 0) return URL.createObjectURL(saved);
      // The API redirects to storage; the browser follows and keeps the whole file.
      const response = await fetch(documentPdfSrc(source));
      if (!response.ok) throw new Error(`The PDF for ${source} answered ${response.status}.`);
      const blob = await response.blob();
      void withStore("readwrite", (store) => store.put(blob, storeKey(source)));
      return URL.createObjectURL(blob);
    })();
    download.catch(() => downloads.delete(source));
    downloads.set(source, download);
  }
  return download;
}

/** Drop a document's PDF from this tab and the browser's store, so the next load downloads it afresh. */
export function forgetPdf(source: string): void {
  downloads.delete(source);
  void withStore("readwrite", (store) => store.delete(storeKey(source)));
}

/** A document's PDF as an in-memory URL for ``<Document file>`` once loaded, or whether loading failed. */
export function usePdfFile(source: string): { file: string | null; failed: boolean } {
  const [state, setState] = useState<{ source: string; file: string | null; failed: boolean }>(
    { source, file: null, failed: false });
  useEffect(() => {
    let current = true;
    loadPdf(source).then(
      (file) => current && setState({ source, file, failed: false }),
      () => current && setState({ source, file: null, failed: true }),
    );
    return () => { current = false; };
  }, [source]);
  return state.source === source ? state : { file: null, failed: false };
}
