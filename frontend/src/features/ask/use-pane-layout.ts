/**
 * Which of the Ask page's three panes (chat sidebar, chat, Evidence) are showing, and how wide.
 *
 * Wide screens show the panes side by side: the sidebar and Evidence open and close and can be
 * dragged wider, and Evidence can expand to take the whole row. Narrow screens (960px and below)
 * show one pane at a time.
 */

import { useEffect, useState, type RefObject } from "react";

const minChatWidth = 400;
const minSidebarWidth = 176;
const minEvidenceWidth = 280;

type EvidenceLayout = "closed" | "split" | "expanded";
type NarrowPane = "chat" | "sidebar" | "evidence";

/** A side pane's width and the range its divider may drag it through. */
export type PaneSize = { width: number; min: number; max: number; resize: (width: number) => void };

/** Clamp a number into a range, the lower bound winning when they cross. */
function between(min: number, value: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/**
 * Track the layout of the panes inside ``columns``, whose width is measured as it changes.
 *
 * Returns which panes show, their sizes, and the actions the page's buttons call.
 */
export function usePaneLayout(columns: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [evidenceLayout, setEvidenceLayout] = useState<EvidenceLayout>("closed");
  const [narrowPane, setNarrowPane] = useState<NarrowPane>("chat");
  const [workspaceWidth, setWorkspaceWidth] = useState(1440);
  // Undefined until the visitor drags a divider; until then the width follows the window.
  const [sidebarDragged, setSidebarDragged] = useState<number>();
  const [evidenceDragged, setEvidenceDragged] = useState<number>();

  useEffect(() => {
    const query = window.matchMedia("(max-width: 960px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!columns.current) return;
    const observer = new ResizeObserver(([entry]) => setWorkspaceWidth(Math.round(entry.contentRect.width)));
    observer.observe(columns.current);
    return () => observer.disconnect();
  }, [columns]);

  const expanded = !narrow && evidenceLayout === "expanded";
  const showSidebar = narrow ? narrowPane === "sidebar" : sidebarOpen && !expanded;
  const showEvidence = narrow ? narrowPane === "evidence" : evidenceLayout !== "closed";
  const showChat = narrow ? narrowPane === "chat" : !expanded;

  // Each side pane gets what the chat's minimum width leaves, less the other open pane.
  const roomForPanels = workspaceWidth - minChatWidth;
  const sidebarWidth = between(
    minSidebarWidth,
    sidebarDragged ?? between(206, Math.round(workspaceWidth * .16), 232),
    roomForPanels - (showEvidence ? minEvidenceWidth : 0),
  );
  const evidenceWidth = between(
    minEvidenceWidth,
    evidenceDragged ?? between(300, Math.round(workspaceWidth * .28), 415),
    roomForPanels - (showSidebar ? sidebarWidth : 0),
  );

  const sidebar: PaneSize = {
    width: sidebarWidth, min: minSidebarWidth, resize: setSidebarDragged,
    max: Math.min(380, roomForPanels - (showEvidence ? evidenceWidth : 0)),
  };
  const evidence: PaneSize = {
    width: evidenceWidth, min: minEvidenceWidth, resize: setEvidenceDragged,
    max: Math.min(660, roomForPanels - (showSidebar ? sidebarWidth : 0)),
  };

  /** Show or hide the sidebar; on a wide screen this also leaves an expanded Evidence pane. */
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

  /** Open Evidence beside the chat, or keep it expanded if it already is. */
  function openEvidence(): void {
    if (narrow) setNarrowPane("evidence");
    else setEvidenceLayout((layout) => layout === "expanded" ? layout : "split");
  }

  /** Close Evidence, returning a narrow screen to the chat. */
  function closeEvidence(): void {
    if (narrow) setNarrowPane("chat");
    else setEvidenceLayout("closed");
  }

  /** Switch Evidence between sharing the row and taking all of it. */
  function toggleExpanded(): void {
    setEvidenceLayout(expanded ? "split" : "expanded");
  }

  /** Bring the chat into view: the shown pane on a narrow screen, out of expanded Evidence on a wide one. */
  function showChatPane({ leaveExpanded = false } = {}): void {
    setNarrowPane("chat");
    if (leaveExpanded && expanded) setEvidenceLayout("split");
  }

  return {
    narrow, expanded, showSidebar, showEvidence, showChat, sidebar, evidence,
    toggleSidebar, openEvidence, closeEvidence, toggleExpanded, showChatPane,
  };
}
