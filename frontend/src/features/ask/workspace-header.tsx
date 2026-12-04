/** The Ask page's top bar: brand and pane controls on the left, allowance, Citations, appearance and account on the right. */

import type { RefObject } from "react";
import { Brand } from "@/components/brand";
import type { Allowance } from "@/lib/rag/types";
import { AccountControl } from "./settings/account-control";
import { AllowanceMeter } from "./settings/allowance";
import { WorkspaceIcon } from "./workspace-icons";

type Props = {
  showSidebar: boolean;
  onToggleSidebar: () => void;
  /** The new-chat shortcut as text, for the quick-chat button's tooltip. */
  newChatKeys: string;
  onNewChat: () => void;
  allowance: Allowance | null;
  showCitations: boolean;
  /** Held by the workspace so closing Citations can return focus to this button. */
  citationsButton: RefObject<HTMLButtonElement | null>;
  onToggleCitations: () => void;
  onOpenAppearance: () => void;
};

/** Render the workspace header; every state change goes back to the workspace through a callback. */
export function WorkspaceHeader(props: Props) {
  const { showSidebar, showCitations } = props;
  return (
    <header className="workspace-header">
      <div className="workspace-identity">
        <Brand compact />
        <h1>Ask KiCraft</h1>
        <button type="button" className="workspace-control" aria-label="Chat sidebar"
          title={showSidebar ? "Hide chat sidebar" : "Show chat sidebar"}
          aria-controls="chat-sidebar" aria-expanded={showSidebar} onClick={props.onToggleSidebar}>
          <WorkspaceIcon name="sidebar" />
        </button>
        {!showSidebar && (
          <button type="button" className="workspace-control quick-chat" aria-label="New chat"
            title={`New chat (${props.newChatKeys})`} aria-keyshortcuts="Control+Shift+O Meta+Shift+O"
            onClick={props.onNewChat}>
            <WorkspaceIcon name="new" />
          </button>
        )}
      </div>
      <div className="workspace-tools">
        <AllowanceMeter allowance={props.allowance} />
        <button type="button" className="workspace-control open-citations" aria-label="Citations"
          title={showCitations ? "Hide Citations" : "Show Citations"}
          aria-controls="citations-panel" aria-expanded={showCitations} ref={props.citationsButton}
          onClick={props.onToggleCitations}>
          <WorkspaceIcon name="citations" /><span>Citations</span>
        </button>
        <button type="button" className="workspace-control appearance-control" aria-label="Appearance" title="Appearance"
          aria-haspopup="dialog" onClick={props.onOpenAppearance}>
          <WorkspaceIcon name="appearance" /><span>Appearance</span>
        </button>
        <AccountControl />
      </div>
    </header>
  );
}
