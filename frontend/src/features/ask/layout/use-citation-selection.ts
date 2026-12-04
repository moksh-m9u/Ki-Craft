/** Which answer and which citation the Citations pane shows, and where focus goes when the pane closes. */

"use client";

import { useRef, useState } from "react";
import type { Turn } from "../chat/use-conversation";
import type { CitationSelection } from "./citations-panel";
import type { usePaneLayout } from "./use-pane-layout";

const firstCitation: CitationSelection = { view: "pdf" };

/**
 * Track the selected answer and citation for the Citations pane.
 *
 * ``turns`` is the conversation; with no answer selected, the latest one is shown. ``layout`` is the
 * pane layout, whose pane the open and close functions show and hide. Returns the shown turn, the
 * citation, ``show`` (select an answer and reset the citation, or clear the selection with no id),
 * ``open`` and ``close`` for the pane, and the ref the header's Citations button must carry.
 */
export function useCitationSelection(turns: Turn[], layout: ReturnType<typeof usePaneLayout>) {
  const [selectedTurn, setSelectedTurn] = useState<number>();
  const [citation, setCitation] = useState<CitationSelection>(firstCitation);
  const button = useRef<HTMLButtonElement>(null);
  /** The control that opened Citations, so closing it can return focus there. */
  const trigger = useRef<HTMLElement | null>(null);

  const shownTurn = turns.find((turn) => turn.id === selectedTurn) ?? turns.at(-1);

  function show(id?: number): void {
    setSelectedTurn(id);
    setCitation(firstCitation);
  }

  function open(id: number | undefined, selection: CitationSelection): void {
    if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
    setSelectedTurn(id);
    setCitation(selection);
    layout.openCitations();
  }

  function close(): void {
    layout.closeCitations();
    requestAnimationFrame(() => {
      const opener = trigger.current;
      (layout.narrow && opener?.getClientRects().length ? opener : button.current)?.focus({ preventScroll: true });
    });
  }

  return { shownTurn, citation, setCitation, show, open, close, button };
}
