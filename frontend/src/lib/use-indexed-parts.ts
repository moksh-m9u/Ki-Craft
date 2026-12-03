/** The ids of the indexed documents, read live from the API with the launch library as the first value. */

"use client";

import { useEffect, useState } from "react";
import { launchLibrary } from "./content/parts";
import { listDocuments } from "./rag/client";

/** Start from the launch library and switch to the API's list once it answers; asking also wakes a sleeping API. */
export function useIndexedParts(): string[] {
  const [ids, setIds] = useState(launchLibrary);
  useEffect(() => {
    const controller = new AbortController();
    listDocuments(controller.signal)
      .then(({ items }) => { if (items.length) setIds(items.map(({ id }) => id)); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return ids;
}
