/** Link the pinned feature cards to document scroll, with a native swipe rail on small screens. */

"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { CircuitBackdrop } from "@/features/backdrop/circuit-backdrop";

type Navigation = { step: (direction: number) => void; seek: (offset: number, smooth?: boolean) => void };

/** Measure actual card edges so scrolling, arrows, and the slider share the same stops. */
export function FeatureRail({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const navigation = useRef<Navigation | null>(null);

  useEffect(() => {
    const section = root.current!;
    const pin = section.querySelector<HTMLElement>(".feature-pin")!;
    const rail = viewport.current!;
    const range = slider.current!;
    const cards = Array.from(rail.querySelectorAll("li"));
    const spacious = matchMedia("(min-width: 960px) and (min-height: 680px) and (hover: hover) and (prefers-reduced-motion: no-preference)");
    let pinned = false;
    let distance = 0;
    let travel = 0;
    let stops: number[] = [];
    let frame = 0;

    function updateControls(): void {
      const offset = rail.scrollLeft;
      // The circuit backdrop lights its bus traces from this fraction.
      section.style.setProperty("--rail-progress", String(distance ? Math.min(1, offset / distance) : 0));
      range.value = String(offset);
      range.setAttribute("aria-valuetext", Math.round(100 * offset / (distance || 1)) + "%");
      previous.current!.disabled = offset < 1;
      next.current!.disabled = offset > distance - 1;
    }

    function start(): number {
      return window.scrollY + section.getBoundingClientRect().top - (parseFloat(getComputedStyle(pin).top) || 0);
    }

    function paint(): void {
      frame = 0;
      if (pinned) rail.scrollLeft = Math.max(0, Math.min(1, (window.scrollY - start()) / travel)) * distance;
      updateControls();
    }

    function scroll(): void {
      if (pinned && !frame) frame = requestAnimationFrame(paint);
    }

    function measure(): void {
      distance = Math.max(0, rail.scrollWidth - rail.clientWidth);
      stops = cards.map((card) => Math.min(distance, card.offsetLeft - cards[0].offsetLeft));
      travel = Math.round(Math.min(distance * 1.1, window.innerHeight * 1.25));
      pinned = spacious.matches && distance > 1;
      section.toggleAttribute("data-linked", pinned);
      section.toggleAttribute("data-static", distance <= 1);
      section.style.setProperty("--rail-travel", (pinned ? travel : 0) + "px");
      range.max = String(distance);
      paint();
    }

    function seek(offset: number, smooth = false): void {
      const target = Math.max(0, Math.min(distance, offset));
      const behavior = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant";
      if (pinned) window.scrollTo({ top: start() + travel * target / distance, behavior });
      else rail.scrollTo({ left: target, behavior });
    }

    function step(direction: number): void {
      const x = rail.scrollLeft;
      const edge = direction > 0 ? stops.find((stop) => stop > x + 1) : stops.findLast((stop) => stop < x - 1);
      if (edge !== undefined) seek(edge, true);
    }

    function horizontalWheel(event: WheelEvent): void {
      if (!pinned || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1);
      if ((pixels < 0 && rail.scrollLeft <= 0) || (pixels > 0 && rail.scrollLeft >= distance)) return;
      event.preventDefault();
      seek(rail.scrollLeft + pixels);
    }

    function showFocusedCard(event: FocusEvent): void {
      const card = (event.target as HTMLElement).closest("li");
      if (!card || !pinned) return;
      const x = card.offsetLeft - cards[0].offsetLeft;
      const scrollOffset = Math.min(1, Math.max(0, (window.scrollY - start()) / travel)) * distance;
      if (x < scrollOffset || x + card.offsetWidth > scrollOffset + rail.clientWidth) seek(x);
    }

    navigation.current = { seek, step };
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    if (rail.firstElementChild) observer.observe(rail.firstElementChild);
    spacious.addEventListener("change", measure);
    window.addEventListener("scroll", scroll, { passive: true });
    rail.addEventListener("wheel", horizontalWheel, { passive: false });
    rail.addEventListener("scroll", updateControls, { passive: true });
    rail.addEventListener("focusin", showFocusedCard);
    measure();
    return () => {
      navigation.current = null;
      cancelAnimationFrame(frame);
      observer.disconnect();
      spacious.removeEventListener("change", measure);
      window.removeEventListener("scroll", scroll);
      rail.removeEventListener("wheel", horizontalWheel);
      rail.removeEventListener("scroll", updateControls);
      rail.removeEventListener("focusin", showFocusedCard);
    };
  }, []);

  return (
    <section className="home-features" id="features" aria-labelledby="features-title" ref={root}>
      <div className="feature-pin">
        <CircuitBackdrop variant="bus" />
        <div className="feature-head page-width">
          <h2 id="features-title">Find your next design check</h2>
          <div className="feature-buttons">
            <button ref={previous} type="button" aria-label="Previous feature" aria-controls="feature-window" onClick={() => navigation.current?.step(-1)}>←</button>
            <button ref={next} type="button" aria-label="Next feature" aria-controls="feature-window" onClick={() => navigation.current?.step(1)}>→</button>
          </div>
        </div>
        <div className="feature-window page-width" ref={viewport} id="feature-window" tabIndex={0} role="region" aria-label="Feature cards"
          onKeyDown={(event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            navigation.current?.step(event.key === "ArrowRight" ? 1 : -1);
          }}>
          {children}
        </div>
        <div className="feature-scrub page-width">
          <input ref={slider} type="range" min="0" defaultValue="0" aria-label="Feature scroll position" aria-controls="feature-window"
            onChange={(event) => navigation.current?.seek(event.currentTarget.valueAsNumber)} />
        </div>
      </div>
    </section>
  );
}
