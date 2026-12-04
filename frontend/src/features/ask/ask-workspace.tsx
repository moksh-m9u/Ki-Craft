/** Compose the chat, the citations pane, and settings around independent session state. */

"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Brand } from "@/components/brand";
import { CitationsPanel, type CitationSelection } from "./layout/citations-panel";
import { useIndexedIds } from "@/lib/documents";
import { useAppearance } from "@/lib/appearance";
import { AppearanceDialog } from "./settings/appearance-dialog";
import { ChatSidebar } from "./chat/chat-sidebar";
import { ChatTurn } from "./chat/chat-turn";
import { ChatWelcome } from "./chat/chat-welcome";
import { Composer } from "./chat/composer";
import { PaneDivider } from "./layout/pane-divider";
import { AccountControl } from "./settings/account-control";
import { AllowanceMeter, useAllowance } from "./settings/allowance";
import { SettingsDialog } from "./settings/settings-dialog";
import { useAskShortcuts } from "./layout/use-ask-shortcuts";
import { defaultSettings, useConversation, type Settings } from "./chat/use-conversation";
import { usePaneLayout } from "./layout/use-pane-layout";
import { useServerWaking } from "./chat/use-server-waking";
import { WorkspaceIcon } from "./workspace-icons";
// Each file styles its own part of the page, and none relies on loading after another: reversing
// this order changed no computed style (2026-12-04). Keep it so by scoping new rules to their part.
import "./layout/ask-layout.css";
import "./chat/ask-chat.css";
import "./layout/ask-citations.css";
import "./settings/ask-dialogs.css";

const firstCitation: CitationSelection = { view: "pdf" };

/** Provide a viewport-sized workspace with independently scrolling chat and citations. */
export function AskWorkspace({ initialQuestion }: { initialQuestion: string }) {
  const conversation = useConversation();
  const indexed = useIndexedIds();
  const waking = useServerWaking();
  const [appearance, changeAppearance] = useAppearance();
  const columns = useRef<HTMLDivElement>(null);
  const layout = usePaneLayout(columns);

  const [draft, setDraft] = useState(initialQuestion);
  const [settings, setSettings] = useState(defaultSettings);
  const auth = useAuth();
  const clerk = useClerk();
  const [openSettings, setOpenSettings] = useState(false);
  const [openAppearance, setOpenAppearance] = useState(false);
  const [selectedTurn, setSelectedTurn] = useState<number>();
  const [citation, setCitation] = useState<CitationSelection>(firstCitation);

  const input = useRef<HTMLTextAreaElement>(null);
  const citationsButton = useRef<HTMLButtonElement>(null);
  /** The control that opened Citations, so closing it can return focus there. */
  const citationsTrigger = useRef<HTMLElement | null>(null);
  const log = useRef<HTMLDivElement>(null);
  /** Whether the chat is scrolled to the bottom, so new text keeps it there. */
  const followLatest = useRef(true);

  const latest = conversation.turns.at(-1);
  const shownTurn = conversation.turns.find((turn) => turn.id === selectedTurn) ?? latest;
  const running = latest?.stage === "searching" || latest?.stage === "writing";
  // A guest may ask a few smaller questions before signing in (api/limits.py).
  const guest = auth.isLoaded && !auth.isSignedIn;
  const finished = conversation.turns.filter((turn) => turn.stage === "complete" || turn.stage === "error").length;
  // Read again after sign-in or sign-out, after each answer, and once a sleeping server has woken.
  const allowance = useAllowance(`${auth.isSignedIn}:${finished}:${waking}`);
  const newChatKeys = useAskShortcuts({ input, newChat, stop: conversation.stop, running });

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
    return { ...value, topK: Math.min(value.topK, allowance.max_top_k), maxImages: Math.min(value.maxImages, allowance.max_images) };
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
    setSelectedTurn(id);
    setCitation(firstCitation);
    followLatest.current = true;
  }

  function openCitations(id: number | undefined, selection: CitationSelection): void {
    if (document.activeElement instanceof HTMLElement) citationsTrigger.current = document.activeElement;
    setSelectedTurn(id);
    setCitation(selection);
    layout.openCitations();
  }

  function closeCitations(): void {
    layout.closeCitations();
    requestAnimationFrame(() => {
      const trigger = citationsTrigger.current;
      (layout.narrow && trigger?.getClientRects().length ? trigger : citationsButton.current)?.focus({ preventScroll: true });
    });
  }

  function jumpToQuestion(id: number): void {
    setSelectedTurn(id);
    setCitation(firstCitation);
    layout.showChatPane();
    requestAnimationFrame(() => document.getElementById(`question-${id}`)?.scrollIntoView({ block: "start" }));
  }

  function newChat(): void {
    conversation.clear();
    setSelectedTurn(undefined);
    setCitation(firstCitation);
    layout.showChatPane({ leaveExpanded: true });
    setDraft("");
    followLatest.current = true;
    requestAnimationFrame(() => input.current?.focus());
  }

  const { narrow, expanded, showSidebar, showCitations, showChat, sidebar, citations: citationsPane } = layout;

  return (
    <main className="ask-workspace" id="main" tabIndex={-1} data-theme={appearance.theme} data-accent={appearance.accent} data-text-size={appearance.textSize}>
      <header className="workspace-header">
        <div className="workspace-identity">
          <Brand compact />
          <h1>Ask KiCraft</h1>
          <button type="button" className="workspace-control" aria-label="Chat sidebar" title={showSidebar ? "Hide chat sidebar" : "Show chat sidebar"}
            aria-controls="chat-sidebar" aria-expanded={showSidebar} onClick={layout.toggleSidebar}><WorkspaceIcon name="sidebar" /></button>
          {!showSidebar && <button type="button" className="workspace-control quick-chat" aria-label="New chat" title={`New chat (${newChatKeys})`} aria-keyshortcuts="Control+Shift+O Meta+Shift+O" onClick={newChat}><WorkspaceIcon name="new" /></button>}
        </div>
        <div className="workspace-tools">
          <AllowanceMeter allowance={allowance} />
          <button type="button" className="workspace-control open-citations" aria-label="Citations" title={showCitations ? "Hide Citations" : "Show Citations"}
            aria-controls="citations-panel" aria-expanded={showCitations} ref={citationsButton}
            onClick={() => showCitations ? closeCitations() : openCitations(shownTurn?.id, citation)}>
            <WorkspaceIcon name="citations" /><span>Citations</span>
          </button>
          <button type="button" className="workspace-control appearance-control" aria-label="Appearance" title="Appearance"
            aria-haspopup="dialog" onClick={() => setOpenAppearance(true)}><WorkspaceIcon name="appearance" /><span>Appearance</span></button>
          <AccountControl />
        </div>
      </header>

      <div className="ask-columns" ref={columns} data-single={narrow || expanded || undefined}
        data-narrow={narrow || undefined} data-expanded={expanded || undefined}>
        <div className="side-pane" data-side="left" data-closed={!showSidebar || undefined} inert={!showSidebar}
          style={{ "--pane-width": `${sidebar.width}px` } as CSSProperties}>
          <div className="side-pane-content">
            <ChatSidebar questions={conversation.turns} selected={shownTurn?.id} onNewChat={newChat} onSelect={jumpToQuestion} newChatKeys={newChatKeys}
              onAppearance={() => setOpenAppearance(true)} />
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
                  onOpenCitation={(selection) => openCitations(turn.id, selection)}
                  onRetry={() => fillQuestion(turn.question)}
                  onAskAgain={turn.id === latest?.id && !running ? () => conversation.retry(turn.id, turn.question, withinAllowance(settings)) : undefined}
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
                ? <button type="button" className="button citations-close" onClick={closeCitations}>Back to chat</button>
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
      {openSettings && <SettingsDialog value={withinAllowance(settings)} guest={guest} caps={allowance} onClose={() => setOpenSettings(false)} onSave={(value) => { setSettings(value); setOpenSettings(false); }} />}
      {openAppearance && <AppearanceDialog value={appearance} onChange={changeAppearance} onClose={() => setOpenAppearance(false)} />}
    </main>
  );
}
