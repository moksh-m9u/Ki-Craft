/** Compose the chat, the citations pane, and settings around independent session state. */

"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CitationsPanel } from "./layout/citations-panel";
import { useIndexedIds } from "@/lib/documents";
import { useAppearance } from "@/lib/appearance";
import { AppearanceDialog } from "./settings/appearance-dialog";
import { ChatSidebar } from "./chat/chat-sidebar";
import { ChatTurn } from "./chat/chat-turn";
import { ChatWelcome } from "./chat/chat-welcome";
import { Composer } from "./chat/composer";
import { PaneDivider } from "./layout/pane-divider";
import { useAllowance } from "./settings/allowance";
import { SettingsDialog } from "./settings/settings-dialog";
import { useAskShortcuts } from "./layout/use-ask-shortcuts";
import { useCitationSelection } from "./layout/use-citation-selection";
import { defaultSettings, useConversation, type Settings } from "./chat/use-conversation";
import { usePaneLayout } from "./layout/use-pane-layout";
import { useSavedChats } from "./chat/use-saved-chats";
import { DeleteChatDialog } from "./chat/delete-chat-dialog";
import type { ChatSummary } from "@/lib/rag/types";
import { chatPage, isChatId } from "@/lib/rag/paths";
import { useServerWaking } from "./chat/use-server-waking";
import { WorkspaceHeader } from "./workspace-header";
import { WorkspaceIcon } from "./workspace-icons";
// Each file styles its own part of the page, and none relies on loading after another: reversing
// this order changed no computed style (2026-12-04). Keep it so by scoping new rules to their part.
import "./layout/ask-layout.css";
import "./chat/ask-chat.css";
import "./layout/ask-citations.css";
import "./settings/ask-dialogs.css";

type Props = {
  /** A question to put in the box, from ``/ask?q=...``. */
  initialQuestion: string;
  /** The saved chat to open, from ``/ask/c/<id>``; null for a new chat. */
  initialChat: string | null;
};

/** The saved chat a path names (``/ask/c/<id>``), or null for ``/ask``. */
function chatInPath(path: string): string | null {
  const [, ask, c, id, ...rest] = path.split("/");
  return ask === "ask" && c === "c" && id && isChatId(id) && rest.length === 0 ? id : null;
}

/**
 * Point the address bar at a chat, or at ``/ask`` for a new one, without loading a page. "push" adds a
 * history entry, so Back returns to the previous chat; "replace" swaps the current one. Next.js keeps
 * its router in step with these history calls.
 */
function showAddress(chat: string | null, mode: "push" | "replace"): void {
  const path = chat ? chatPage(chat) : "/ask";
  if (window.location.pathname === path && !window.location.search) return;
  if (mode === "push") window.history.pushState(null, "", path);
  else window.history.replaceState(null, "", path);
}

/** Provide a viewport-sized workspace with independently scrolling chat and citations. */
export function AskWorkspace({ initialQuestion, initialChat }: Props) {
  const auth = useAuth();
  // A member and a guest keep different chats, so the list is read again when sign-in changes.
  const savedChats = useSavedChats(`${auth.isLoaded}:${auth.isSignedIn}`);
  /** The chat on screen, read by callbacks that outlive a render. */
  const shownChat = useRef<string | null>(null);
  const conversation = useConversation({
    onSaved: (chat) => {
      savedChats.refresh();
      // The chat gets its own address once its first question is saved, as in other chat apps.
      if (chat === shownChat.current) showAddress(chat, "replace");
    },
  });
  shownChat.current = conversation.chatId;
  const indexed = useIndexedIds();
  const waking = useServerWaking();
  const [appearance, changeAppearance] = useAppearance();
  const columns = useRef<HTMLDivElement>(null);
  const layout = usePaneLayout(columns);

  const [draft, setDraft] = useState(initialQuestion);
  const [settings, setSettings] = useState(defaultSettings);
  /** The chat the visitor asked to delete, while the confirmation is open. */
  const [deleting, setDeleting] = useState<ChatSummary | null>(null);
  const clerk = useClerk();
  const [openSettings, setOpenSettings] = useState(false);
  const [openAppearance, setOpenAppearance] = useState(false);

  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  /** Whether the chat is scrolled to the bottom, so new text keeps it there. */
  const followLatest = useRef(true);

  const latest = conversation.turns.at(-1);
  const { shownTurn, citation, setCitation, show, open, close, button: citationsButton } =
    useCitationSelection(conversation.turns, layout);
  const running = latest?.stage === "searching" || latest?.stage === "writing";
  // A guest may ask a few smaller questions before signing in (api/limits.py).
  const guest = auth.isLoaded && !auth.isSignedIn;
  const finished = conversation.turns.filter(({ stage }) => stage === "complete" || stage === "error").length;
  // Read again after sign-in or sign-out, after each answer, and once a sleeping server has woken.
  const allowance = useAllowance(`${auth.isSignedIn}:${finished}:${waking}`);
  const newChatKeys = useAskShortcuts({ input, newChat: () => newChat(), stop: conversation.stop, running });

  useEffect(() => {
    if (followLatest.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [conversation.turns, layout.showChat]);

  // A guest's free questions can run out, or a session can end, between loading the page and asking
  // (the server then answers 401): open sign-in once for that turn, back to this question.
  const signInShownFor = useRef<number | null>(null);
  useEffect(() => {
    const last = conversation.turns.at(-1);
    if (!last || last.error?.status !== 401 || signInShownFor.current === last.id) return;
    signInShownFor.current = last.id;
    // Signed in already, the 401 means the API refused the session (another site origin, or a Clerk outage):
    // the error message stays in the chat, since Clerk will not open sign-in over an active session.
    if (auth.isSignedIn) return;
    const back = `/ask?q=${encodeURIComponent(last.question)}`;
    clerk.openSignIn({ forceRedirectUrl: back, signUpForceRedirectUrl: back });
  }, [conversation.turns, clerk, auth.isSignedIn]);

  /**
   * The settings a question is sent with: on KiCraft's model, the starting chunk and figure
   * counts are lowered to what the allowance says this visitor may ask for.
   */
  function withinAllowance(value: Settings): Settings {
    if (!allowance || value.mode !== "answer" || value.llm) return value;
    return {
      ...value,
      topK: Math.min(value.topK, allowance.max_top_k),
      maxImages: Math.min(value.maxImages, allowance.max_images),
    };
  }

  /** Put a question in the box for the visitor to send or edit. */
  function fillQuestion(question: string): void {
    setDraft(question);
    input.current?.focus();
  }

  function startQuestion(): void {
    const id = conversation.submit(draft.trim(), withinAllowance(settings));
    if (id === null) return;
    setDraft("");
    show(id);
    followLatest.current = true;
  }

  function newChat(address: "push" | "replace" | null = "push"): void {
    if (address) showAddress(null, address);
    conversation.newChat();
    show();
    layout.showChatPane({ leaveExpanded: true });
    setDraft("");
    followLatest.current = true;
    requestAnimationFrame(() => input.current?.focus());
  }

  /** Show a saved chat clicked in the list, and give it its address so Back returns to the previous one. */
  function openChat(id: string): void {
    if (id === conversation.chatId) return layout.showChatPane();
    showAddress(id, "push");
    void loadChat(id);
  }

  /** Show a saved chat in place of the open one, scrolled to its latest question; one that cannot be opened leaves a new chat. */
  async function loadChat(id: string): Promise<void> {
    show();
    layout.showChatPane();
    followLatest.current = true;
    if (await conversation.open(id) === "failed") newChat("replace");
  }

  // The address names the chat: open it on arrival, and follow Back and Forward between chats. The
  // listener is attached once, so it reads the current functions through this ref.
  const navigation = useRef({ loadChat, newChat });
  navigation.current = { loadChat, newChat };
  useEffect(() => {
    if (initialChat) void navigation.current.loadChat(initialChat);
    function onHistory(): void {
      const chat = chatInPath(window.location.pathname);
      if (chat === shownChat.current) return;
      if (chat) void navigation.current.loadChat(chat);
      else navigation.current.newChat(null);
    }
    window.addEventListener("popstate", onHistory);
    return () => window.removeEventListener("popstate", onHistory);
  }, [initialChat]);

  /** Delete the confirmed chat; deleting the open one starts a new chat. A failure keeps the dialog open. */
  async function removeChat(chat: ChatSummary): Promise<void> {
    await conversation.remove(chat.id);
    savedChats.drop(chat.id);
    setDeleting(null);
    if (chat.id === conversation.chatId) newChat("replace");
    savedChats.refresh();
  }

  const { narrow, expanded, showSidebar, showCitations, showChat, sidebar, citations: citationsPane } = layout;

  return (
    <main className="ask-workspace" id="main" tabIndex={-1}
      data-theme={appearance.theme} data-accent={appearance.accent} data-text-size={appearance.textSize}>
      <WorkspaceHeader
        showSidebar={showSidebar}
        onToggleSidebar={layout.toggleSidebar}
        newChatKeys={newChatKeys}
        onNewChat={() => newChat()}
        allowance={allowance}
        showCitations={showCitations}
        citationsButton={citationsButton}
        onToggleCitations={() => showCitations ? close() : open(shownTurn?.id, citation)}
        onOpenAppearance={() => setOpenAppearance(true)}
      />

      <div className="ask-columns" ref={columns} data-single={narrow || expanded || undefined}
        data-narrow={narrow || undefined} data-expanded={expanded || undefined}>
        <div className="side-pane" data-side="left" data-closed={!showSidebar || undefined} inert={!showSidebar}
          style={{ "--pane-width": `${sidebar.width}px` } as CSSProperties}>
          <div className="side-pane-content">
            <ChatSidebar onNewChat={() => newChat()} newChatKeys={newChatKeys} onAppearance={() => setOpenAppearance(true)}
              chats={savedChats.chats} openChat={conversation.opening ?? conversation.chatId} onOpenChat={openChat}
              onPreloadChat={conversation.preload} onDeleteChat={setDeleting} notice={conversation.notice} />
          </div>
          {!narrow && showSidebar && <PaneDivider side="left" panel="chat-sidebar" label="Resize chat sidebar"
            width={sidebar.width} min={sidebar.min} max={sidebar.max} onResize={sidebar.resize} />}
        </div>

        <section className="chat-area" aria-label="Chat" data-empty={conversation.turns.length === 0 || undefined} inert={!showChat}>
          <div className="chat-scroll" ref={log} onScroll={(event) => {
            const panel = event.currentTarget;
            followLatest.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 80;
          }}>
            {conversation.turns.length > 0 ? (
              <div className="chat-thread">
                {conversation.turns.map((turn) => <ChatTurn
                  key={turn.id}
                  turn={turn}
                  onOpenCitation={(selection) => open(turn.id, selection)}
                  onRetry={() => fillQuestion(turn.question)}
                  onAskAgain={turn.id === latest?.id && !running
                    ? () => conversation.retry(turn.id, turn.question, withinAllowance(settings))
                    : undefined}
                  onFollowUp={fillQuestion}
                  waking={waking}
                />)}
              </div>
            ) : (
              <ChatWelcome indexed={indexed} waking={waking} onPick={fillQuestion} />
            )}
          </div>
          <Composer
            draft={draft}
            onChange={setDraft}
            onSubmit={startQuestion}
            onStop={conversation.stop}
            onSettings={() => setOpenSettings(true)}
            mode={settings.mode}
            running={running}
            inputRef={input}
            indexed={indexed}
            questionLimit={allowance?.max_question_chars ?? null}
          />
        </section>

        <div className="side-pane" data-side="right" data-closed={!showCitations || undefined} inert={!showCitations}
          style={{ "--pane-width": `${citationsPane.width}px` } as CSSProperties}>
          <div className="side-pane-content">
            <CitationsPanel
              key={shownTurn?.id}
              result={shownTurn?.retrieval ?? null}
              answer={shownTurn?.answer ?? null}
              retrieveOnly={shownTurn?.mode === "retrieve" && shownTurn.stage === "complete"}
              waiting={shownTurn?.stage === "searching"}
              selected={citation}
              onSelect={setCitation}
              actions={narrow
                ? <button type="button" className="button citations-close" onClick={close}>Back to chat</button>
                : <button type="button" className="workspace-control" aria-label={expanded ? "Restore split view" : "Expand Citations"}
                    title={expanded ? "Restore split view" : "Expand Citations"}
                    onClick={layout.toggleExpanded}>
                    <WorkspaceIcon name={expanded ? "restore" : "expand"} />
                  </button>}
            />
          </div>
          {!narrow && !expanded && showCitations && <PaneDivider side="right" panel="citations-panel" label="Resize Citations"
            width={citationsPane.width} min={citationsPane.min} max={citationsPane.max} onResize={citationsPane.resize} />}
        </div>
      </div>
      {openSettings && (
        <SettingsDialog value={withinAllowance(settings)} guest={guest} caps={allowance}
          onClose={() => setOpenSettings(false)}
          onSave={(value) => { setSettings(value); setOpenSettings(false); }} />
      )}
      {deleting && (
        <DeleteChatDialog chat={deleting} onConfirm={() => removeChat(deleting)} onClose={() => setDeleting(null)} />
      )}
      {openAppearance && (
        <AppearanceDialog value={appearance} onChange={changeAppearance} onClose={() => setOpenAppearance(false)} />
      )}
    </main>
  );
}
