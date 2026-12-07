/** Confirm deleting a saved chat, inside the page rather than with the browser's own prompt. */

"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatSummary } from "@/lib/rag/types";

type Props = {
  chat: ChatSummary;
  /** Delete the chat; a rejected promise keeps the dialog open with an error. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

/** Ask once, name the chat, and say it cannot be undone; Cancel has focus, so Enter never deletes by accident. */
export function DeleteChatDialog({ chat, onConfirm, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => { current?.close(); };
  }, []);

  async function confirm(): Promise<void> {
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="settings-dialog delete-chat-dialog" aria-labelledby="delete-chat-title"
      aria-describedby="delete-chat-text" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header>
        <h2 id="delete-chat-title">Delete chat?</h2>
      </header>
      <div className="delete-chat-body">
        <p id="delete-chat-text">This will delete <strong>{chat.title}</strong> and its answers. It cannot be undone.</p>
        {failed && <p className="inline-error" role="alert">The chat could not be deleted. Try again.</p>}
      </div>
      <footer>
        <button type="button" className="button" autoFocus onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="button danger" onClick={() => void confirm()} disabled={busy}>
          {busy ? "Deleting..." : "Delete"}
        </button>
      </footer>
    </dialog>
  );
}
