/** The Ask page's left pane: a new chat, the document library, appearance on phones, this chat's questions and the saved chats. */

import Link from "next/link";
import type { ChatSummary } from "@/lib/rag/types";
import { WorkspaceIcon } from "../workspace-icons";

type Props = {
  /** This chat's questions in the order they were asked. */
  questions: { id: number; question: string }[];
  /** The question whose citations are shown, marked in the list. */
  selected: number | undefined;
  onNewChat: () => void;
  /** Jump to a question in the chat. */
  onSelect: (id: number) => void;
  /** The new-chat shortcut as this device writes it, for the button's title. */
  newChatKeys: string;
  /** Open the appearance settings; phones show this here instead of in the header. */
  onAppearance: () => void;
  /** The visitor's saved chats, most recently used first. */
  chats: ChatSummary[];
  /** The id of the chat on screen, marked in the list. */
  openChat: string;
  onOpenChat: (id: string) => void;
  onDeleteChat: (chat: ChatSummary) => void;
  /** Why the last save or open failed, shown above the lists; null when nothing failed. */
  notice: string | null;
};

/** List this chat's questions so a long chat can be navigated, with New chat above them. */
export function ChatSidebar({
  questions, selected, onNewChat, onSelect, newChatKeys, onAppearance, chats, openChat, onOpenChat, onDeleteChat, notice,
}: Props) {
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
      {questions.length > 0 && <>
        <h2>This chat</h2>
        <ul>{questions.map(({ id, question }) => (
          <li key={id}>
            <button type="button" data-selected={selected === id} title={question} onClick={() => onSelect(id)}>{question}</button>
          </li>
        ))}</ul>
      </>}
      {chats.length > 0 && <>
        <h2>Chats</h2>
        <ul className="saved-chats">{chats.map((chat) => (
          <li key={chat.id}>
            <button type="button" data-selected={chat.id === openChat} aria-current={chat.id === openChat || undefined}
              title={chat.title} onClick={() => onOpenChat(chat.id)}>{chat.title}</button>
            <button type="button" className="chat-delete" aria-label={`Delete chat: ${chat.title}`} title="Delete chat"
              onClick={() => onDeleteChat(chat)}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25">
                <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
              </svg>
            </button>
          </li>
        ))}</ul>
      </>}
    </aside>
  );
}
