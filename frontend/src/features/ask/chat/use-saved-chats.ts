/** The visitor's saved chats for the sidebar, read from the API and read again when they change. */

"use client";

import { useEffect, useState } from "react";
import { listChats } from "@/lib/rag/client";
import type { ChatSummary } from "@/lib/rag/types";

/**
 * List the visitor's chats, most recently used first.
 *
 * ``owner`` names who is asking (signed in or not); the list is read again when it changes, since a
 * member and a guest keep different chats. ``refresh`` reads it again after a save or a delete, and
 * ``drop`` removes a deleted chat at once so the list does not wait for the server. A
 * list that cannot be read is shown empty: the chat itself still works.
 */
export function useSavedChats(owner: string) {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listChats(controller.signal).then(setChats).catch(() => {
      if (!controller.signal.aborted) setChats([]);
    });
    return () => controller.abort();
  }, [owner, version]);

  return {
    chats,
    refresh: () => setVersion((value) => value + 1),
    /** Take a deleted chat off the list at once, before the list is read again. */
    drop: (id: string) => setChats((previous) => previous.filter((chat) => chat.id !== id)),
  };
}
