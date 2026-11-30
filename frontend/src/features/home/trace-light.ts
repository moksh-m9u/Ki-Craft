/** Light the copper routing behind a homepage panel from the pointer, a click, or a key press. */

"use client";

import { useRef, useState, type MouseEvent } from "react";
import "./trace-light.css";

/**
 * Track a glow under the pointer and send a pulse through the traces on click.
 *
 * The panel that receives ``surface`` gets the ``trace-field`` class; its
 * ``--glow-x/--glow-y`` and ``--pulse-x/--pulse-y`` properties position the
 * light in panel coordinates, so the routing reads as one sheet behind the
 * content. Render a ``.trace-pulse`` element keyed by ``pulse`` to replay the
 * pulse animation on every click. Used by the hero and the closing panel.
 */
export function useTraceLight<T extends HTMLElement>() {
  const surface = useRef<T>(null);
  const [pulse, setPulse] = useState(0);

  /** Move the glow, and when ``activate`` is set, start a pulse from the same point. */
  function aim(x: number, y: number, activate = false): void {
    const panel = surface.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const left = (x - rect.left) / rect.width * 100 + "%";
    const top = (y - rect.top) / rect.height * 100 + "%";
    panel.style.setProperty("--glow-x", left);
    panel.style.setProperty("--glow-y", top);
    if (activate) {
      panel.style.setProperty("--pulse-x", left);
      panel.style.setProperty("--pulse-y", top);
      setPulse((count) => count + 1);
    }
  }

  /** Pulse from the click point, or from the centre of the control a key press activated. */
  function light(event: MouseEvent<HTMLElement>): void {
    if (event.detail) {
      aim(event.clientX, event.clientY, true);
      return;
    }
    const control = (event.target as HTMLElement).closest("a, button") ?? event.currentTarget;
    const rect = control.getBoundingClientRect();
    aim(rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  return { surface, pulse, aim, light };
}
