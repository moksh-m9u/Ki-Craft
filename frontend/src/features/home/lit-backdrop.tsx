/** A page whose circuit backdrop glows under the pointer and lights up on a click, like Home's hero. */

"use client";

import type { ReactNode } from "react";
import type { CircuitVariant } from "./backdrop-layouts";
import { CircuitBackdrop } from "./circuit-backdrop";
import { useTraceLight } from "./trace-light";

/**
 * Stack three copies of one board: the dim base, a bright copy seen only through a soft glow
 * that follows the pointer, and a bright copy that a click reveals as a ring spreading from
 * the click point. Clicks on links and buttons are left alone.
 */
export function LitBackdrop({ variant, children }: { variant: CircuitVariant; children: ReactNode }) {
  const { surface, pulse, aim, light } = useTraceLight<HTMLDivElement>();
  return (
    <div className="backdrop-page lit-backdrop" ref={surface}
      onPointerMove={(event) => { if (event.pointerType !== "touch") aim(event.clientX, event.clientY); }}
      onClick={(event) => { if (!(event.target as HTMLElement).closest("a, button, input, summary")) light(event); }}>
      <CircuitBackdrop variant={variant} />
      <div className="board-glow" aria-hidden="true"><CircuitBackdrop variant={variant} layer="glow" /></div>
      {pulse > 0 && (
        <div className="board-pulse" key={pulse} aria-hidden="true"><CircuitBackdrop variant={variant} layer="pulse" /></div>
      )}
      {children}
    </div>
  );
}
