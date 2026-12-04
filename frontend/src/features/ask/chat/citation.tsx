/** A citation label in an answer that previews its passage or figure before opening the Citations panel. */

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { documentName, useDocument } from "@/lib/documents";
import { figureSrc } from "@/lib/rag/paths";

/** What a citation points at: a retrieved passage, or a figure that was sent to the model. */
export type CitationTarget =
  | { kind: "chunk"; source: string; text: string }
  | { kind: "figure"; source: string; url: string; chunkLabel: string };

type Props = {
  label: string;
  target: CitationTarget;
  onOpen: () => void;
};

const longPress = 450;
const previewLength = 320;

/** Shorten a passage at a word boundary so the preview stays a glance, not a page. */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= previewLength) return flat;
  return `${flat.slice(0, flat.lastIndexOf(" ", previewLength))}…`;
}

/**
 * Show the preview while the label is hovered or focused, or after a long press on a touch
 * screen; a click or a short tap opens the Citations panel at that citation as before.
 */
export function Citation({ label, target, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const [below, setBelow] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pressed = useRef(false);
  const id = `citation-preview-${label}-${useRef(Math.random().toString(36).slice(2)).current}`;
  const name = documentName(useDocument(target.source), target.source);

  // Keep the card inside the chat column: measure it once shown and slide it back from either edge.
  useLayoutEffect(() => {
    if (!open || !card.current) return;
    const box = card.current.getBoundingClientRect();
    const bounds = card.current.closest(".chat-scroll")?.getBoundingClientRect() ?? { left: 0, right: innerWidth, top: 0 };
    const margin = 12;
    // Without room above the label, the card opens below it instead of being clipped by the chat's top edge.
    if (box.top < bounds.top + margin) setBelow(true);
    setShift(box.left < bounds.left + margin ? bounds.left + margin - box.left
      : box.right > bounds.right - margin ? bounds.right - margin - box.right : 0);
  }, [open]);

  // A preview opened by a long press closes on the next touch anywhere else.
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function show(): void { setShift(0); setBelow(false); setOpen(true); }

  return (
    <span className="citation-wrap" ref={wrap}
      onPointerEnter={(event) => { if (event.pointerType !== "touch") show(); }}
      onPointerLeave={(event) => { if (event.pointerType !== "touch") setOpen(false); }}>
      <button className="source-tag citation" type="button" aria-label={`Open citation ${label}`} aria-describedby={open ? id : undefined}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) show(); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
        onPointerDown={(event) => {
          if (event.pointerType !== "touch") return;
          pressed.current = false;
          timer.current = setTimeout(() => { pressed.current = true; show(); }, longPress);
        }}
        onPointerUp={() => clearTimeout(timer.current)}
        onPointerCancel={() => clearTimeout(timer.current)}
        onContextMenu={(event) => { if (pressed.current) event.preventDefault(); }}
        onClick={() => {
          // The click that ends a long press only leaves the preview open.
          if (pressed.current) { pressed.current = false; return; }
          setOpen(false);
          onOpen();
        }}>{label}</button>
      {open && (
        <span
          className="citation-preview"
          role="tooltip"
          id={id}
          ref={card}
          data-below={below || undefined}
          style={{ translate: `${shift}px 0` }}
        >
          <span className="citation-preview-head">
            <strong>{label}</strong>
            {name}
            {target.kind === "figure" && ` · figure from ${target.chunkLabel}`}
          </span>
          {target.kind === "chunk"
            ? <span className="citation-preview-text">{excerpt(target.text) || "This passage has no text, only tables or figures."}</span>
            : figureSrc(target.url) && <img src={figureSrc(target.url)!} alt="" loading="lazy" decoding="async" />}
          <span className="citation-preview-hint">Click to open in Citations</span>
        </span>
      )}
    </span>
  );
}
