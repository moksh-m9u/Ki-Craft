/**
 * Which of the Ask page's three panes (chat sidebar, chat, Citations) are showing, and how wide.
 *
 * Wide screens show the panes side by side: the sidebar and Citations open and close and can be
 * dragged wider, and Citations can expand to take the whole row. Narrow screens (960px and below)
 * show one pane at a time.
 */

import { useEffect, useState, type RefObject } from "react";

const minChatWidth = 400;
const minSidebarWidth = 176;
const minCitationsWidth = 280;

type CitationsLayout = "closed" | "split" | "expanded";
type NarrowPane = "chat" | "sidebar" | "citations";

/** A side pane's width and the range its divider may drag it through. */
type PaneSize = { width: number; min: number; max: number; resize: (width: number) => void };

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
  const [citationsLayout, setCitationsLayout] = useState<CitationsLayout>("closed");
  const [narrowPane, setNarrowPane] = useState<NarrowPane>("chat");
  const [workspaceWidth, setWorkspaceWidth] = useState(1440);
  // Undefined until the visitor drags a divider; until then the width follows the window.
  const [sidebarDragged, setSidebarDragged] = useState<number>();
  const [citationsDragged, setCitationsDragged] = useState<number>();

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

  const expanded = !narrow && citationsLayout === "expanded";
  const showSidebar = narrow ? narrowPane === "sidebar" : sidebarOpen && !expanded;
  const showCitations = narrow ? narrowPane === "citations" : citationsLayout !== "closed";
  const showChat = narrow ? narrowPane === "chat" : !expanded;

  // Each side pane gets what the chat's minimum width leaves, less the other open pane.
  const roomForPanels = workspaceWidth - minChatWidth;
  const sidebarWidth = between(
    minSidebarWidth,
    sidebarDragged ?? between(206, Math.round(workspaceWidth * .16), 232),
    roomForPanels - (showCitations ? minCitationsWidth : 0),
  );
  const citationsWidth = between(
    minCitationsWidth,
    citationsDragged ?? between(300, Math.round(workspaceWidth * .28), 415),
    roomForPanels - (showSidebar ? sidebarWidth : 0),
  );

  const sidebar: PaneSize = {
    width: sidebarWidth, min: minSidebarWidth, resize: setSidebarDragged,
    max: Math.min(380, roomForPanels - (showCitations ? citationsWidth : 0)),
  };
  const citations: PaneSize = {
    width: citationsWidth, min: minCitationsWidth, resize: setCitationsDragged,
    max: Math.min(660, roomForPanels - (showSidebar ? sidebarWidth : 0)),
  };

  /** Show or hide the sidebar; on a wide screen this also leaves an expanded Citations pane. */
  function toggleSidebar(): void {
    if (narrow) {
      setNarrowPane(showSidebar ? "chat" : "sidebar");
    } else if (expanded) {
      setCitationsLayout("split");
      setSidebarOpen(true);
    } else {
      setSidebarOpen((open) => !open);
    }
  }

  /** Open Citations beside the chat, or keep it expanded if it already is. */
  function openCitations(): void {
    if (narrow) setNarrowPane("citations");
    else setCitationsLayout((layout) => layout === "expanded" ? layout : "split");
  }

  /** Close Citations, returning a narrow screen to the chat. */
  function closeCitations(): void {
    if (narrow) setNarrowPane("chat");
    else setCitationsLayout("closed");
  }

  /** Switch Citations between sharing the row and taking all of it. */
  function toggleExpanded(): void {
    setCitationsLayout(expanded ? "split" : "expanded");
  }

  /** Bring the chat into view: the shown pane on a narrow screen, out of expanded Citations on a wide one. */
  function showChatPane({ leaveExpanded = false } = {}): void {
    setNarrowPane("chat");
    if (leaveExpanded && expanded) setCitationsLayout("split");
  }

  return {
    narrow, expanded, showSidebar, showCitations, showChat, sidebar, citations,
    toggleSidebar, openCitations, closeCitations, toggleExpanded, showChatPane,
  };
}
