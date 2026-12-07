/** The Ask page's left pane: a new chat, the document library, appearance on phones, and the saved chats. */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ChatSummary } from "@/lib/rag/types";
import { WorkspaceIcon } from "../workspace-icons";

type Props = {
  onNewChat: () => void;
  /** The new-chat shortcut as this device writes it, for the button's title. */
  newChatKeys: string;
  /** Open the appearance settings; phones show this here instead of in the header. */
  onAppearance: () => void;
  /** The visitor's saved chats, most recently used first. */
  chats: ChatSummary[];
  /** The id of the chat on screen (or being opened), marked in the list. */
  openChat: string;
  onOpenChat: (id: string) => void;
  /** Start reading a chat before it is clicked, so opening it is instant. */
  onPreloadChat: (id: string) => void;
  /** Ask to delete a chat; the caller confirms first. */
  onDeleteChat: (chat: ChatSummary) => void;
  /** Why the last save or open failed, shown above the list; null when nothing failed. */
  notice: string | null;
};

/** New chat and the library at the top, then the saved chats, each with a small options menu. */
export function ChatSidebar({
  onNewChat, newChatKeys, onAppearance, chats, openChat, onOpenChat, onPreloadChat, onDeleteChat, notice,
}: Props) {
  /** The chat whose options menu is open, if any. */
  const [menuFor, setMenuFor] = useState<string | null>(null);

  return (
    <aside className="workspace-sidebar" id="chat-sidebar" aria-label="Workspace navigation">
      <button
        className="button new-chat"
        type="button"
        title={`New chat (${newChatKeys})`}
        aria-keyshortcuts="Control+Shift+O Meta+Shift+O"
        onClick={onNewChat}
      >
        <span aria-hidden="true">+</span> New chat
      </button>
      <Link className="library-nav" href="/library" prefetch={false}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.25">
          <rect x="2.75" y="3.25" width="4" height="11.5" rx=".7" />
          <rect x="7" y="3.25" width="3.75" height="11.5" rx=".7" />
          <path d="m11 4 3.2-.65 2.2 10.5-3.2.65z" />
        </svg>
        Document library
      </Link>
      <button type="button" className="library-nav sidebar-appearance" aria-haspopup="dialog" onClick={onAppearance}>
        <WorkspaceIcon name="appearance" />
        Appearance
      </button>
      {notice && <p className="chat-notice" role="status">{notice}</p>}
      {chats.length > 0 && <>
        <h2>Chats</h2>
        <ul className="saved-chats">{chats.map((chat) => (
          <li key={chat.id} data-selected={chat.id === openChat} data-menu={menuFor === chat.id || undefined}>
            <button type="button" className="chat-link" aria-current={chat.id === openChat || undefined} title={chat.title}
              onPointerEnter={() => onPreloadChat(chat.id)} onFocus={() => onPreloadChat(chat.id)}
              onClick={() => onOpenChat(chat.id)}>{chat.title}</button>
            <ChatOptions
              chat={chat}
              open={menuFor === chat.id}
              onToggle={(open) => setMenuFor(open ? chat.id : null)}
              onDelete={() => { setMenuFor(null); onDeleteChat(chat); }}
            />
          </li>
        ))}</ul>
      </>}
    </aside>
  );
}

type OptionsProps = {
  chat: ChatSummary;
  open: boolean;
  onToggle: (open: boolean) => void;
  onDelete: () => void;
};

/** A chat's "..." button and its menu; the menu closes on Escape, on a click elsewhere, or after a choice. */
function ChatOptions({ chat, open, onToggle, onDelete }: OptionsProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstItem = useRef<HTMLButtonElement>(null);
  // The listeners are attached once per opening, so they read the current handler through this ref.
  const toggle = useRef(onToggle);
  toggle.current = onToggle;

  useEffect(() => {
    if (!open) return;
    firstItem.current?.focus();
    function onPointer(event: PointerEvent): void {
      if (!wrapper.current?.contains(event.target as Node)) toggle.current(false);
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      toggle.current(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="chat-options" ref={wrapper}>
      <button type="button" ref={trigger} className="chat-options-button" aria-label={`Options for ${chat.title}`}
        aria-haspopup="menu" aria-expanded={open} onClick={() => onToggle(!open)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          <circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" />
        </svg>
      </button>
      {open && (
        <div className="chat-menu" role="menu" aria-label={`Options for ${chat.title}`}>
          <button type="button" role="menuitem" ref={firstItem} className="chat-menu-delete" onClick={onDelete}>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
              <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
            </svg>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
