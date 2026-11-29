/** Resize an Ask panel with a captured pointer or the keyboard. */

"use client";

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";

type Props = {
  side: "left" | "right";
  panel: string;
  label: string;
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
};

/** Restore the panel's saved width and transitions after live resizing. */
function clearDrag(pane: HTMLElement): void {
  pane.style.removeProperty("--drag-width");
  delete pane.dataset.resizing;
}

/** Keep drag updates local to the panel and save the final width when released. */
export function PaneDivider({ side, panel, label, width, min, max, onResize }: Props) {
  const drag = useRef<{ pane: HTMLElement; pointer: number; x: number; start: number; value: number } | null>(null);
  const direction = side === "left" ? 1 : -1;

  useEffect(() => () => {
    if (drag.current) clearDrag(drag.current.pane);
  }, []);

  /** Keep the adjoining chat readable and the resized panel usable. */
  function clamp(value: number): number {
    return Math.round(Math.max(min, Math.min(max, value)));
  }

  /** Measure the current visual width in case the panel is still opening. */
  function start(event: PointerEvent<HTMLDivElement>): void {
    if (!event.isPrimary || event.button !== 0) return;
    const handle = event.currentTarget;
    const pane = handle.parentElement!;
    const size = clamp(pane.getBoundingClientRect().width);
    drag.current = { pane, pointer: event.pointerId, x: event.clientX, start: size, value: size };
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    pane.style.setProperty("--drag-width", `${size}px`);
    pane.dataset.resizing = "";
  }

  /** Follow the pointer without rerendering the chat and its figures. */
  function move(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    current.value = clamp(current.start + (event.clientX - current.x) * direction);
    current.pane.style.setProperty("--drag-width", `${current.value}px`);
    event.currentTarget.setAttribute("aria-valuenow", String(current.value));
  }

  /** Commit the current width when capture ends normally or is cancelled. */
  function finish(event: PointerEvent<HTMLDivElement>): void {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = null;
    const value = clamp(current.value);
    if (value !== width) onResize(value);
    clearDrag(current.pane);
  }

  /** Adjust the same width with arrow keys, Home, and End. */
  function resizeWithKeys(event: KeyboardEvent<HTMLDivElement>): void {
    const step = event.shiftKey ? 48 : 16;
    const sizes: Record<string, number> = {
      ArrowLeft: width - step * direction,
      ArrowRight: width + step * direction,
      Home: min,
      End: max,
    };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    onResize(clamp(sizes[event.key]));
  }

  return (
    <div className="pane-divider" role="separator" tabIndex={0} title={label}
      aria-label={label} aria-controls={panel} aria-orientation="vertical"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={finish} onKeyDown={resizeWithKeys} />
  );
}
