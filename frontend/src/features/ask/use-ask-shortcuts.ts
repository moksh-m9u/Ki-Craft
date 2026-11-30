/** The Ask page's keyboard shortcuts, as in other chat apps. */

import { useEffect, useRef, useState, type RefObject } from "react";

type Shortcuts = {
  /** The question box that "/" focuses. */
  input: RefObject<HTMLTextAreaElement | null>;
  /** Start a new chat (Ctrl+Shift+O, or Cmd+Shift+O on a Mac). */
  newChat: () => void;
  /** Stop the answer being written (Escape). */
  stop: () => void;
  /** Whether an answer is being written, so Escape has something to stop. */
  running: boolean;
};

/**
 * Listen for "/" (focus the question box), Escape (stop an answer) and Ctrl+Shift+O
 * (new chat). Keys are ignored while a dialog is open, and "/" is ignored while typing.
 *
 * Returns the new-chat shortcut as this device writes it, for button titles: "⌘⇧O" on Apple
 * devices, "Ctrl+Shift+O" elsewhere.
 */
export function useAskShortcuts({ input, newChat, stop, running }: Shortcuts): string {
  const [newChatKeys, setNewChatKeys] = useState("Ctrl+Shift+O");
  // The listener is attached once, so it reads the current handlers through this ref.
  const current = useRef({ newChat, stop, running });
  current.current = { newChat, stop, running };

  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.userAgent)) setNewChatKeys("⌘⇧O");

    function onKey(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      const typing = (event.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']");
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        input.current?.focus();
      } else if (event.key === "Escape" && current.current.running) {
        event.preventDefault();
        current.current.stop();
      } else if (event.key.toLowerCase() === "o" && event.shiftKey && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        current.current.newChat();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [input]);

  return newChatKeys;
}
