/** Mount the CAD renderer near the viewport and translate scroll, drag, and buttons into its inputs. */

"use client";

import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { boardChapters, boardInstructions, componentChapters } from "./board-chapters";
import { boardChapter, chapterSettled, clampUnit, type BoardPoint } from "./board-motion";
import { useTraceLight } from "@/features/backdrop/trace-light";
import { useBoardScene } from "./use-board-scene";
import { useStoryLayout } from "./use-story-layout";

/** Where the pointer is on the canvas, each coordinate 0 to 1. */
function pointerPosition(event: PointerEvent<HTMLCanvasElement>): BoardPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return [clampUnit((event.clientX - rect.left) / rect.width), clampUnit((event.clientY - rect.top) / rect.height)];
}

/**
 * Inspect the original routed board by scrolling or interacting with the viewer. Scrolling plays
 * the story; dragging turns the board in 3D until the next scroll; a click without a drag lights
 * the copper from that point.
 */
export function BoardInspector({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const { surface: pin, pulse: tracePulse, aim, light } = useTraceLight<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const trace = useRef<SVGPathElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  // False on the server and on phones: every chapter is then a plain, readable list item.
  const wideLayout = useStoryLayout(root);
  const { status, progress, controls } = useBoardScene({ story: root, stage: pin, canvas, route: trace });

  function startDrag(event: PointerEvent<HTMLCanvasElement>): void {
    if (!event.isPrimary || event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLCanvasElement>): void {
    controls.current?.hover(pointerPosition(event));
    const start = drag.current;
    if (!start || !event.isPrimary) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // A small wobble during a click is still a click, so it lights the copper instead.
    if (!start.moved && Math.hypot(dx, dy) < 6) return;
    start.moved = true;
    controls.current?.turn(dx, dy);
    start.x = event.clientX;
    start.y = event.clientY;
  }

  function endDrag(event: PointerEvent<HTMLCanvasElement>): void {
    if (event.isPrimary && drag.current && !drag.current.moved) controls.current?.pulse(pointerPosition(event));
    cancelDrag();
  }

  function cancelDrag(): void {
    drag.current = null;
    controls.current?.release();
  }

  const chapter = boardChapter(progress / 100);
  const ready = status === "ready";
  return (
    <section className="hero-story" ref={root}>
      {/* Scroll-snap stops, one per chapter, so a flick stops at the next chapter instead of skipping the story. */}
      {wideLayout && boardChapters.map(({ name, start }) => (
        <span key={name} className="story-stop" style={{ "--stop": chapterSettled(start) } as CSSProperties} aria-hidden="true" />
      ))}
      <div className="hero-pin trace-field" ref={pin} onPointerMove={(event) => aim(event.clientX, event.clientY)}
        onClick={(event) => {
          // Links, buttons and the board keep their own click behaviour.
          if ((event.target as HTMLElement).closest("a, button, canvas")) return;
          light(event);
        }}>
        {tracePulse > 0 && <span key={tracePulse} className="trace-pulse" aria-hidden="true" />}
        <div className="hero-grid page-width">
          {children}
          <figure className="board-view" data-status={status} aria-label="Interactive Adafruit Feather RP2040 circuit board">
            <div className="board-meta">
              <span>Adafruit Feather RP2040</span>
              <span>50.8 × 22.86 mm</span>
            </div>
            <div className="board-stage" data-inspecting={(ready && progress >= 31) || undefined}>
              <div className="board-art">
                <img
                  className="board-poster"
                  src="/kicraft/feather-poster.png"
                  alt="An angled view of the assembled Feather RP2040 circuit board"
                  width="617"
                  height="547"
                  fetchPriority="high"
                />
                <canvas ref={canvas} aria-hidden="true" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
                  onPointerCancel={() => { cancelDrag(); controls.current?.hover(null); }}
                  onPointerLeave={() => { if (!drag.current) controls.current?.hover(null); }} />
                <svg className="board-route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path ref={trace} pathLength="1" vectorEffect="non-scaling-stroke" opacity="0" />
                </svg>
                {componentChapters.map(({ reference, name }) => <span key={reference} className="part-callout" data-board-part={reference}
                  aria-hidden="true" hidden>{name}</span>)}
                <span className="board-corner" aria-hidden="true" />
              </div>
              <div className="board-features">
                {boardChapters.map((item) => (
                  <div className="board-chapter" data-side={item.side} key={item.name}
                    inert={wideLayout && item !== chapter} aria-hidden={wideLayout && item !== chapter}>
                    <span className="chapter-part">{item.reference ? `${item.reference} · ` : ""}{item.name}</span>
                    <h2>{item.feature}</h2>
                    <p>{item.note}</p>
                    <a href={item.href}>{item.action} <span aria-hidden="true">↗</span></a>
                  </div>
                ))}
              </div>
            </div>
            {wideLayout && status !== "loading" && (
              <figcaption className="board-caption">
                <div className="board-controls">
                  <p className="board-note" aria-live="polite">
                    {status === "stills" ? "Interactive view unavailable. Showing the assembled board." : boardInstructions}
                  </p>
                </div>
              </figcaption>
            )}
          </figure>
        </div>
      </div>
    </section>
  );
}
