/** Wake the API when the Ask page opens, and say so when it is slow to answer. */

import { useEffect, useState } from "react";
import { checkHealth } from "@/lib/rag/client";

/** How long the API may take to answer before the page says it is waking. */
const slowAfterMs = 3000;
/** Render can answer 502 while the instance boots, so keep asking for about a minute. */
const attempts = 20;
const retryAfterMs = 3000;

/**
 * Ask the API for /health as soon as the page mounts. The free Render instance sleeps when idle,
 * so this wakes it while the visitor is still typing.
 *
 * Returns true while the API has been silent for more than three seconds and has not yet
 * answered, which is when the page shows its "Waking the server" note.
 */
export function useServerWaking(): boolean {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const slow = setTimeout(() => setWaking(true), slowAfterMs);
    const settle = () => { clearTimeout(slow); setWaking(false); };

    async function poll(): Promise<void> {
      for (let attempt = 0; attempt < attempts; attempt++) {
        try {
          await checkHealth(controller.signal);
          return settle();
        } catch {
          if (controller.signal.aborted) return;
          await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
        }
      }
      settle();
    }

    void poll();
    return () => { clearTimeout(slow); controller.abort(); };
  }, []);

  return waking;
}
