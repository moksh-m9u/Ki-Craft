/** Compose the chat, evidence inspector, and settings around independent session state. */

"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Brand } from "@/components/brand";
import { EvidencePanel, type EvidenceSelection } from "@/features/evidence/evidence-panel";
import { checkHealth } from "@/lib/rag/client";
import { partInfo } from "@/lib/parts";
import { suggestedQuestions } from "@/lib/questions";
import { useIndexedParts } from "@/lib/use-indexed-parts";
import { defaultAppearance, readAppearance, saveAppearance, type Appearance } from "./appearance";
import { AppearanceDialog } from "./appearance-dialog";
import { ChatTurn } from "./chat-turn";
import { Composer } from "./composer";
import { PaneDivider } from "./pane-divider";
import { SettingsDialog } from "./settings-dialog";
import { defaultSettings, useConversation } from "./use-conversation";
import { WorkspaceIcon } from "./workspace-icons";
import "./ask.css";

const firstEvidence: EvidenceSelection = { tab: "chunks" };
const number = new Intl.NumberFormat("en-US");
const minChatWidth = 400;
const minSidebarWidth = 176;
const minEvidenceWidth = 280;

/** Provide a viewport-sized workspace with independently scrolling chat and evidence. */
export function AskWorkspace({ initialQuestion }: { initialQuestion: string }) {
  const conversation = useConversation();
  const indexed = useIndexedParts();
  const [draft, setDraft] = useState(initialQuestion);
  const [settings, setSettings] = useState(defaultSettings);
  const [openSettings, setOpenSettings] = useState(false);
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [openAppearance, setOpenAppearance] = useState(false);
  const [selectedTurn, setSelectedTurn] = useState<number>();
  const [evidence, setEvidence] = useState<EvidenceSelection>(firstEvidence);
  const [narrow, setNarrow] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [evidenceLayout, setEvidenceLayout] = useState<"closed" | "split" | "expanded">("closed");
  const [narrowPane, setNarrowPane] = useState<"chat" | "sidebar" | "evidence">("chat");
  const [workspaceWidth, setWorkspaceWidth] = useState(1440);
  const [sidebarSize, setSidebarSize] = useState<number>();
  const [evidenceSize, setEvidenceSize] = useState<number>();
  const [navigation, setNavigation] = useState<{ label?: string } | null>(null);
  const [waking, setWaking] = useState(false);
  const [newChatKeys, setNewChatKeys] = useState("Ctrl+Shift+O");
  const input = useRef<HTMLTextAreaElement>(null);
  const evidenceButton = useRef<HTMLButtonElement>(null);
  const evidenceTrigger = useRef<HTMLElement | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const latest = conversation.turns.at(-1);
  const inspected = conversation.turns.find((turn) => turn.id === selectedTurn) ?? latest;
  const running = latest?.stage === "searching" || latest?.stage === "writing";
  const tokens = conversation.turns.reduce((sum, turn) => sum + (turn.answer?.usage?.total_tokens ?? 0), 0);
  const expanded = !narrow && evidenceLayout === "expanded";
  const showSidebar = narrow ? narrowPane === "sidebar" : sidebarOpen && !expanded;
  const showInspector = narrow ? narrowPane === "evidence" : evidenceLayout !== "closed";
  const showChat = narrow ? narrowPane === "chat" : !expanded;
  const roomForPanels = workspaceWidth - minChatWidth;
  const sidebarWidth = Math.max(minSidebarWidth, Math.min(
    sidebarSize ?? Math.min(232, Math.max(206, Math.round(workspaceWidth * .16))),
    roomForPanels - (showInspector ? minEvidenceWidth : 0),
  ));
  const evidenceWidth = Math.max(minEvidenceWidth, Math.min(
    evidenceSize ?? Math.min(415, Math.max(300, Math.round(workspaceWidth * .28))),
    roomForPanels - (showSidebar ? sidebarWidth : 0),
  ));
  const sidebarMax = Math.min(380, roomForPanels - (showInspector ? evidenceWidth : 0));
  const evidenceMax = Math.min(660, roomForPanels - (showSidebar ? sidebarWidth : 0));

  useEffect(() => {
    setAppearance(readAppearance());
    if (/Mac|iPhone|iPad/.test(navigator.userAgent)) setNewChatKeys("⌘⇧O");
    const query = window.matchMedia("(max-width: 960px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    // The free Render instance sleeps when idle; asking for /health on arrival wakes it while the visitor types.
    const controller = new AbortController();
    const slow = setTimeout(() => setWaking(true), 3000);
    const settle = () => { clearTimeout(slow); setWaking(false); };
    // Render can answer 502 while the instance boots, so keep asking for about a minute before giving up.
    async function poll(): Promise<void> {
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          await checkHealth(controller.signal);
          return settle();
        } catch {
          if (controller.signal.aborted) return;
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
      settle();
    }
    void poll();
    return () => { clearTimeout(slow); controller.abort(); };
  }, []);

  useEffect(() => {
    if (!columns.current) return;
    const observer = new ResizeObserver(([entry]) => setWorkspaceWidth(Math.round(entry.contentRect.width)));
    observer.observe(columns.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (followLatest.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [conversation.turns, showChat]);

  // The keyboard listener is attached once, so it reads the current handlers through this ref.
  const shortcuts = useRef({ newChat: () => {}, stop: () => {}, running: false });
  shortcuts.current = { newChat, stop: conversation.stop, running };

  useEffect(() => {
    /**
     * "/" focuses the question box, Escape stops an answer that is being written, and
     * Ctrl+Shift+O (Cmd+Shift+O on a Mac) starts a new chat, as in other chat apps.
     */
    function onKey(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement;
      const typing = target.closest("input, textarea, select, [contenteditable='true']");
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        input.current?.focus();
      } else if (event.key === "Escape" && shortcuts.current.running) {
        event.preventDefault();
        shortcuts.current.stop();
      } else if (event.key.toLowerCase() === "o" && event.shiftKey && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        shortcuts.current.newChat();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function changeAppearance(value: Appearance): void {
    setAppearance(value);
    saveAppearance(value);
  }

  function startQuestion(): void {
    const id = conversation.submit(draft.trim(), settings);
    if (id === null) return;
    setDraft("");
    setSelectedTurn(id);
    setEvidence(firstEvidence);
    setNavigation(null);
    followLatest.current = true;
  }

  function showEvidence(id: number | undefined, selection: EvidenceSelection): void {
    if (document.activeElement instanceof HTMLElement) evidenceTrigger.current = document.activeElement;
    setSelectedTurn(id);
    setEvidence(selection);
    if (narrow) setNarrowPane("evidence");
    else setEvidenceLayout((layout) => layout === "expanded" ? layout : "split");
    setNavigation({ label: selection.label });
  }

  function closeEvidence(): void {
    if (narrow) setNarrowPane("chat");
    else setEvidenceLayout("closed");
    requestAnimationFrame(() => {
      const trigger = evidenceTrigger.current;
      (narrow && trigger?.getClientRects().length ? trigger : evidenceButton.current)?.focus({ preventScroll: true });
    });
  }

  function toggleSidebar(): void {
    if (narrow) {
      setNarrowPane(showSidebar ? "chat" : "sidebar");
    } else if (expanded) {
      setEvidenceLayout("split");
      setSidebarOpen(true);
    } else {
      setSidebarOpen((open) => !open);
    }
  }

  function newChat(): void {
    conversation.clear();
    setSelectedTurn(undefined);
    setEvidence(firstEvidence);
    setNarrowPane("chat");
    if (expanded) setEvidenceLayout("split");
    setNavigation(null);
    setDraft("");
    followLatest.current = true;
    requestAnimationFrame(() => input.current?.focus());
  }

  return (
    <main className="ask-workspace" id="main" tabIndex={-1} data-theme={appearance.theme} data-accent={appearance.accent} data-text-size={appearance.textSize}>
      <header className="workspace-header">
        <div className="workspace-identity">
          <Brand compact />
          <h1>Ask KiCraft</h1>
          <button type="button" className="workspace-control" aria-label="Chat sidebar" title={showSidebar ? "Hide chat sidebar" : "Show chat sidebar"}
            aria-controls="chat-sidebar" aria-expanded={showSidebar} onClick={toggleSidebar}><WorkspaceIcon name="sidebar" /></button>
          {!showSidebar && <button type="button" className="workspace-control quick-chat" aria-label="New chat" title={`New chat (${newChatKeys})`} aria-keyshortcuts="Control+Shift+O Meta+Shift+O" onClick={newChat}><WorkspaceIcon name="new" /></button>}
        </div>
        <div className="workspace-tools">
          <span className="session-usage" title="Total input and output tokens reported for this chat">{number.format(tokens)} tokens <span>this chat</span></span>
          <button type="button" className="workspace-control open-evidence" aria-label="Evidence" title={showInspector ? "Hide Evidence" : "Show Evidence"}
            aria-controls="evidence-panel" aria-expanded={showInspector} ref={evidenceButton}
            onClick={() => showInspector ? closeEvidence() : showEvidence(inspected?.id, evidence)}>
            <WorkspaceIcon name="evidence" /><span>Evidence</span>
          </button>
          <button type="button" className="workspace-control appearance-control" aria-label="Appearance" title="Appearance"
            aria-haspopup="dialog" onClick={() => setOpenAppearance(true)}><WorkspaceIcon name="appearance" /><span>Appearance</span></button>
        </div>
      </header>

      <div className="ask-columns" ref={columns} data-single={narrow || expanded || undefined}
        data-narrow={narrow || undefined} data-expanded={expanded || undefined}>
        <div className="side-pane" data-side="left" data-closed={!showSidebar || undefined} inert={!showSidebar}
          style={{ "--pane-width": `${sidebarWidth}px` } as CSSProperties}>
          <div className="side-pane-content">
            <aside className="workspace-sidebar" id="chat-sidebar" aria-label="Workspace navigation">
              <button className="button new-chat" type="button" title={`New chat (${newChatKeys})`} aria-keyshortcuts="Control+Shift+O Meta+Shift+O" onClick={newChat}><span aria-hidden="true">+</span> New chat</button>
              <Link className="library-nav" href="/library" prefetch={false}>
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.25">
                  <rect x="2.75" y="3.25" width="4" height="11.5" rx=".7" /><rect x="7" y="3.25" width="3.75" height="11.5" rx=".7" /><path d="m11 4 3.2-.65 2.2 10.5-3.2.65z" />
                </svg>
                Document library
              </Link>
              {conversation.turns.length > 0 && <>
                <h2>This chat</h2>
                <ul>{conversation.turns.map(({ id, question }) => (
                  <li key={id}>
                    <button type="button" data-selected={inspected?.id === id} title={question} onClick={() => {
                      setSelectedTurn(id);
                      setEvidence(firstEvidence);
                      setNavigation(null);
                      setNarrowPane("chat");
                      requestAnimationFrame(() => document.getElementById(`question-${id}`)?.scrollIntoView({ block: "start" }));
                    }}>{question}</button>
                  </li>
                ))}</ul>
              </>}
            </aside>
          </div>
          {!narrow && showSidebar && <PaneDivider side="left" panel="chat-sidebar" label="Resize chat sidebar"
            width={sidebarWidth} min={minSidebarWidth} max={sidebarMax} onResize={setSidebarSize} />}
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
                  onEvidence={(selection) => showEvidence(turn.id, selection)}
                  onRetry={() => { setDraft(turn.question); input.current?.focus(); }}
                  onAskAgain={turn.id === latest?.id && !running ? () => conversation.retry(turn.id, turn.question, settings) : undefined}
                  onFollowUp={(question) => { setDraft(question); input.current?.focus(); }}
                  waking={waking}
                />)}
              </div>
            ) : (
              <div className="chat-welcome">
                <div className="chat-mark"><img src="/kicraft/kicraft-mark.svg" alt="" width="34" height="34" /></div>
                <h2>What are you designing?</h2>
                <p>Ask about a part or a circuit, then check the answer against the original datasheet.</p>
                {waking && <p className="waking-note" role="status">Waking the server. The first answer can take up to a minute.</p>}
                <div className="question-suggestions" aria-label="Suggested questions">
                  {suggestedQuestions.map(({ part, label, question }) => <button key={label} type="button" onClick={() => { setDraft(question); input.current?.focus(); }}>
                    <span className="suggestion-part">{part}</span>
                    <span>{label}</span>
                  </button>)}
                </div>
                <div className="indexed-parts">
                  <h3>Indexed parts</h3>
                  <ul>
                    {indexed.map((id) => {
                      const info = partInfo(id);
                      return <li key={id}>
                        <button type="button" title={info?.description} onClick={() => { setDraft(info?.starter ?? `What are the key specifications of ${id}?`); input.current?.focus(); }}>
                          <strong>{info?.name ?? id.toUpperCase()}</strong>
                          {info && <span>{info.kind}</span>}
                        </button>
                      </li>;
                    })}
                  </ul>
                </div>
              </div>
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
          />
        </section>

        <div className="side-pane" data-side="right" data-closed={!showInspector || undefined} inert={!showInspector}
          style={{ "--pane-width": `${evidenceWidth}px` } as CSSProperties}>
          <div className="side-pane-content">
            <EvidencePanel
              key={inspected?.id}
              result={inspected?.retrieval ?? null}
              answer={inspected?.answer ?? null}
              waiting={inspected?.stage === "searching"}
              selected={evidence}
              onSelect={setEvidence}
              actions={narrow
                ? <button type="button" className="button evidence-close" onClick={closeEvidence}>Back to chat</button>
                : <button type="button" className="workspace-control" aria-label={expanded ? "Restore split view" : "Expand Evidence"}
                    title={expanded ? "Restore split view" : "Expand Evidence"}
                    onClick={() => setEvidenceLayout(expanded ? "split" : "expanded")}>
                    <WorkspaceIcon name={expanded ? "restore" : "expand"} />
                  </button>}
              navigation={navigation}
            />
          </div>
          {!narrow && !expanded && showInspector && <PaneDivider side="right" panel="evidence-panel" label="Resize Evidence"
            width={evidenceWidth} min={minEvidenceWidth} max={evidenceMax} onResize={setEvidenceSize} />}
        </div>
      </div>
      {openSettings && <SettingsDialog value={settings} onClose={() => setOpenSettings(false)} onSave={(value) => { setSettings(value); setOpenSettings(false); }} />}
      {openAppearance && <AppearanceDialog value={appearance} onChange={changeAppearance} onClose={() => setOpenAppearance(false)} />}
    </main>
  );
}
