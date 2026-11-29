/** Mount the CAD renderer near the viewport and translate scroll, drag, and buttons into its inputs. */

"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { boardChapter, boardChapters, boardPhase, boardPose, chapterOpacity, clamp, copperPulse, instructions, parts, type Point } from "./board-motion";
import type { createPcbScene } from "./pcb-scene";

type Scene = NonNullable<ReturnType<typeof createPcbScene>>;
type BoardControls = {
  pose: (value: number) => void;
  hover: (point: Point | null) => void;
  pulse: (point?: Point) => void;
};

function pointerPosition(event: PointerEvent<HTMLCanvasElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
}

/** Inspect the original routed board by scrolling or interacting with the viewer. */
export function BoardInspector({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const trace = useRef<SVGPathElement>(null);
  const controls = useRef<BoardControls | null>(null);
  const drag = useRef<{ x: number; y: number; pose: number; moved: boolean } | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "stills">("loading");
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const display = canvas.current;
    const story = root.current;
    const stage = pin.current;
    const route = trace.current;
    if (!display || !story || !stage || !route) return;

    const controller = new AbortController();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const wide = window.matchMedia("(min-width: 960px) and (min-height: 680px) and (prefers-reduced-motion: no-preference)");
    const intro = story.querySelector<HTMLElement>(".hero-copy");
    const callouts = story.querySelectorAll<HTMLElement>("[data-board-part]");
    let scene: Scene | null = null;
    let projected: ReturnType<Scene["paint"]>;
    let visible = false;
    let loading = false;
    let frame = 0;
    let lastFrame = 0;
    let target = 0;
    let pose = 0;
    let targetPointer: Point = [.5, .5];
    let pointer: Point = [.5, .5];
    let lastSliderValue = 0;
    let previousOpening = -1;
    let pulse: { start: number; origin: Point } | null = null;

    function queue(): void {
      if (visible && scene && !frame) frame = requestAnimationFrame(draw);
    }

    function draw(now: number): void {
      frame = 0;
      if (!scene || !visible) return;
      const dt = lastFrame ? Math.min(48, now - lastFrame) : 16;
      const ease = motion.matches ? 1 : 1 - Math.exp(-dt / 165);
      lastFrame = now;
      const tween = (from: number, to: number) => Math.abs(from - to) < .001 ? to : from + (to - from) * ease;
      pose = tween(pose, target);
      pointer = [tween(pointer[0], targetPointer[0]), tween(pointer[1], targetPointer[1])];
      const sliderValue = Math.round(pose * 100);
      if (sliderValue !== lastSliderValue) {
        lastSliderValue = sliderValue;
        setProgress(sliderValue);
      }

      const next = boardPose(pose);
      const opening = wide.matches ? next.opening : 0;
      if (opening !== previousOpening) {
        story!.style.setProperty("--scene-open", String(opening));
        previousOpening = opening;
      }
      const introExit = wide.matches ? next.introExit : 0;
      story!.style.setProperty("--intro-exit", String(introExit));
      if (intro) intro.inert = introExit === 1;
      const current = boardChapter(pose);
      const highlights: Record<string, number> = {};
      boardChapters.forEach((chapter, index) => {
        const opacity = motion.matches ? Number(chapter === current) : chapterOpacity(pose, index);
        if (chapter.reference) highlights[chapter.reference] = opacity;
      });
      const light = pulse && copperPulse(pulse.origin, now - pulse.start, motion.matches);
      if (!light) pulse = null;
      const showRoute = next.reveal > .01 && next.routeOpacity > .01;
      const layout = wide.matches ? { progress: next.composition, width: stage!.clientWidth, height: stage!.clientHeight } : null;
      projected = scene.paint(next.camera, next.separation, pointer, highlights, layout, showRoute, light);

      if (projected && showRoute && projected.trace.length) {
        route!.setAttribute("d", "M" + projected.trace.map(([x, y]) => `${x} ${y}`).join("L"));
        route!.setAttribute("stroke-dasharray", `${motion.matches ? 1 : next.reveal} 1`);
        route!.setAttribute("opacity", String(next.routeOpacity));
      } else {
        route!.setAttribute("opacity", "0");
      }
      for (const item of callouts) {
        const ref = item.dataset.boardPart;
        const opacity = ref ? highlights[ref] ?? 0 : 0;
        const label = ref && opacity > .001 ? projected?.labels[ref] : null;
        item.hidden = !label;
        if (label) {
          item.style.left = `${label[0]}%`;
          item.style.top = `${label[1]}%`;
          item.style.opacity = String(opacity);
        }
      }

      if (pose !== target || pointer.some((position, index) => position !== targetPointer[index]) || pulse) queue();
      else lastFrame = 0;
    }

    function scroll(): void {
      if (!visible || !wide.matches) return;
      const distance = story!.offsetHeight - stage!.offsetHeight;
      if (distance < 30) return;
      const top = parseFloat(getComputedStyle(stage!).top) || 0;
      target = clamp((top - story!.getBoundingClientRect().top) / distance);
      queue();
    }

    async function load(): Promise<void> {
      if (loading || !display) return;
      loading = true;
      try {
        const [{ createPcbScene: create }, response] = await Promise.all([
          import("./pcb-scene"),
          fetch("/kicraft/board-data.json", { signal: controller.signal }),
        ]);
        if (!response.ok) throw new Error("Board data is unavailable.");
        const data = await response.json();
        if (controller.signal.aborted) return;
        scene = create(display, data, parts.map(({ reference }) => reference));
        if (!scene) throw new Error("WebGL is unavailable.");
        controls.current = {
          pose(value) {
            target = value;
            if (wide.matches) {
              const travel = story!.offsetHeight - stage!.offsetHeight;
              const top = parseFloat(getComputedStyle(stage!).top) || 0;
              window.scrollTo({ top: window.scrollY + story!.getBoundingClientRect().top - top + value * travel, behavior: "instant" });
            }
            queue();
          },
          hover(value) {
            targetPointer = motion.matches ? [.5, .5] : value ?? [.5, .5];
            queue();
          },
          pulse(point) {
            pulse = { start: performance.now(), origin: point && projected ? projected.boardPoint(point) as Point : [0, 0] };
            queue();
          },
        };
        setStatus("ready");
        scroll();
        queue();
      } catch {
        if (!controller.signal.aborted) setStatus("stills");
      }
    }

    function loseContext(): void {
      controls.current = null;
      scene?.dispose();
      scene = null;
      if (intro) intro.inert = false;
      setStatus("stills");
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) return;
      void load();
      scroll();
      queue();
    }, { rootMargin: "160px" });
    observer.observe(stage);
    const resize = new ResizeObserver(() => { scroll(); queue(); });
    resize.observe(stage);
    function layoutChanged(): void {
      if (!wide.matches && intro) intro.inert = false;
      scroll();
      queue();
    }
    wide.addEventListener("change", layoutChanged);
    window.addEventListener("scroll", scroll, { passive: true });
    display.addEventListener("webglcontextlost", loseContext);

    return () => {
      controller.abort();
      controls.current = null;
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      scene?.dispose();
      wide.removeEventListener("change", layoutChanged);
      window.removeEventListener("scroll", scroll);
      display.removeEventListener("webglcontextlost", loseContext);
    };
  }, []);

  function setPose(value: number): void {
    controls.current?.pose(value);
  }

  function startDrag(event: PointerEvent<HTMLCanvasElement>): void {
    if (!event.isPrimary || event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, pose: progress / 100, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLCanvasElement>): void {
    controls.current?.hover(pointerPosition(event));
    const start = drag.current;
    if (!start || !event.isPrimary) return;
    const dx = event.clientX - start.x;
    const dy = start.y - event.clientY;
    if (!start.moved && Math.hypot(dx, dy) < 6) return;
    start.moved = true;
    const distance = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
    setPose(clamp(start.pose + distance / 300));
  }

  function endDrag(event: PointerEvent<HTMLCanvasElement>): void {
    if (event.isPrimary && drag.current && !drag.current.moved) controls.current?.pulse(pointerPosition(event));
    drag.current = null;
  }

  const chapter = boardChapter(progress / 100);
  const phase = boardPhase(progress / 100);
  const ready = status === "ready";
  return (
    <section className="hero-story" ref={root}>
      <div className="hero-pin" ref={pin}>
        <div className="hero-grid page-width">
          {children}
          <figure className="board-view" data-status={status} aria-label="Interactive Adafruit Feather RP2040 circuit board">
            <div className="board-meta">
              <span><i aria-hidden="true" />Adafruit Feather RP2040</span>
              <span>50.8 × 22.86 mm</span>
            </div>
            <div className="board-stage" data-inspecting={(ready && progress >= 31) || undefined}>
              <div className="board-art">
                <img className="board-poster" src="/kicraft/feather-poster.png" alt="An angled view of the assembled Feather RP2040 circuit board" width="617" height="547" fetchPriority="high" />
                <canvas ref={canvas} aria-hidden="true" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
                  onPointerCancel={() => { drag.current = null; controls.current?.hover(null); }}
                  onPointerLeave={() => { if (!drag.current) controls.current?.hover(null); }} />
                <svg className="board-route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <path ref={trace} pathLength="1" vectorEffect="non-scaling-stroke" opacity="0" />
                </svg>
                {parts.map(({ reference, name }) => <span key={reference} className="part-callout" data-board-part={reference}
                  aria-hidden="true" hidden>{name}</span>)}
                <span className="board-corner" aria-hidden="true" />
              </div>
              <div className="board-features">
                {boardChapters.map((item) => (
                  <div className="board-chapter" data-side={item.side} key={item.name} inert={item !== chapter} aria-hidden={item !== chapter}>
                    <span className="chapter-part">{item.reference ? `${item.reference} · ` : ""}{item.name}</span>
                    <h2>{item.feature}</h2>
                    <p>{item.note}</p>
                    <a href={item.href}>{item.action} <span aria-hidden="true">↗</span></a>
                  </div>
                ))}
              </div>
            </div>
            <figcaption className="board-caption">
              <div className="board-controls">
                <div className="board-scrubber">
                  <div>
                    <label htmlFor="board-progress">Board position</label>
                    <span>{phase}</span>
                  </div>
                  <input id="board-progress" type="range" min="0" max="100" step="1" value={progress} aria-valuetext={phase} disabled={!ready}
                    onChange={(event) => { const value = Number(event.target.value); setProgress(value); setPose(value / 100); }} />
                </div>
                <div className="board-actions">
                  {boardChapters.map(({ reference, name, start }) => <button key={name} type="button" aria-pressed={chapter?.reference === reference}
                    onClick={() => setPose(start + .06)} disabled={!ready}>{name}</button>)}
                  <button type="button" className="light-traces" onClick={() => controls.current?.pulse()} disabled={!ready}>Light traces</button>
                </div>
                <p className="board-note" aria-live="polite">{status === "stills" ? "Interactive view unavailable. Showing the assembled board." : instructions}</p>
              </div>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
