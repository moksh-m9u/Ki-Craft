/**
 * Run the homepage's WebGL board: load it when the story nears the viewport (wide screens only),
 * turn page scroll into a target pose, and ease towards it one animation frame at a time.
 *
 * Each frame computes the pose (board-motion.ts), paints the scene (pcb-scene.ts), and writes
 * the result into the page: CSS variables for the chapter text, the lit route's SVG path, and
 * the position of each component's label.
 */

import { useEffect, useRef, useState, type RefObject } from "react";
import { boardChapters, componentChapters, type BoardChapter } from "./board-chapters";
import { boardChapter, boardPose, chapterOpacity, chapterScroll, clampUnit, copperPulse, type BoardPoint } from "./board-motion";
import type { createPcbScene } from "./pcb-scene";
import { scrollStoryMedia } from "./use-story-layout";

type Scene = NonNullable<ReturnType<typeof createPcbScene>>;
type Projection = ReturnType<Scene["paint"]>;

/** What the page's own pointer handlers ask of the scene. */
export type BoardControls = {
  /** Jump to a scroll fraction, scrolling the page to match in the story layout. */
  pose: (value: number) => void;
  /** Tilt towards the pointer, or back to centre with null. */
  hover: (point: BoardPoint | null) => void;
  /** Light the copper from a point on the canvas. */
  pulse: (point?: BoardPoint) => void;
};

/** "loading" until the scene is ready or has failed; "stills" means the poster image stays. */
export type BoardStatus = "loading" | "ready" | "stills";

type Elements = {
  /** The whole story section, whose height is the scroll distance. */
  story: RefObject<HTMLElement | null>;
  /** The pinned stage that holds the board while the story scrolls. */
  stage: RefObject<HTMLElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  /** The SVG path that draws the lit route over the board. */
  route: RefObject<SVGPathElement | null>;
};

/** How brightly each component is highlighted: crossfaded with scroll, or only the current one. */
function highlightsAt(pose: number, current: BoardChapter | null, reduced: boolean): Record<string, number> {
  const highlights: Record<string, number> = {};
  boardChapters.forEach((chapter, index) => {
    if (chapter.reference) highlights[chapter.reference] = reduced ? Number(chapter === current) : chapterOpacity(pose, index);
  });
  return highlights;
}

/** Move each chapter's text with the scroll: in from below, out through the top. */
function placeChapterText(texts: NodeListOf<HTMLElement>, pose: number, current: BoardChapter | null, reduced: boolean): void {
  boardChapters.forEach((chapter, index) => {
    const text = texts[index];
    if (!text) return;
    const { shift, opacity } = reduced ? { shift: 0, opacity: Number(chapter === current) } : chapterScroll(pose, index);
    text.style.setProperty("--chapter-shift", String(shift));
    text.style.setProperty("--chapter-opacity", String(opacity));
  });
}

/** Draw the lit route along the projected trace, revealed up to ``reveal``, or hide it. */
function drawRoute(route: SVGPathElement, trace: NonNullable<Projection>["trace"] | null, reveal: number, opacity: number, reduced: boolean): void {
  if (!trace?.length) {
    route.setAttribute("opacity", "0");
    return;
  }
  route.setAttribute("d", "M" + trace.map(([x, y]) => `${x} ${y}`).join("L"));
  route.setAttribute("stroke-dasharray", `${reduced ? 1 : reveal} 1`);
  route.setAttribute("opacity", String(opacity));
}

/** Put each highlighted component's label at its projected position; hide the rest. */
function placeCallouts(callouts: NodeListOf<HTMLElement>, highlights: Record<string, number>, projected: Projection | undefined): void {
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
}

/**
 * Drive the board inside ``story``. The scene and its data load only on wide screens, when the
 * stage comes within 160px of the viewport; phones keep the poster image.
 *
 * Returns the status, the eased scroll fraction as a whole percent (0 to 100), and the controls
 * the canvas's pointer handlers call (null until the scene is ready).
 */
export function useBoardScene({ story: storyRef, stage: stageRef, canvas, route: routeRef }: Elements) {
  const [status, setStatus] = useState<BoardStatus>("loading");
  const [progress, setProgress] = useState(0);
  const controls = useRef<BoardControls | null>(null);

  useEffect(() => {
    const display = canvas.current;
    const story = storyRef.current;
    const stage = stageRef.current;
    const route = routeRef.current;
    if (!display || !story || !stage || !route) return;

    const controller = new AbortController();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const wide = window.matchMedia(scrollStoryMedia);
    const intro = story.querySelector<HTMLElement>(".hero-copy");
    const callouts = story.querySelectorAll<HTMLElement>("[data-board-part]");
    const chapterText = story.querySelectorAll<HTMLElement>(".board-chapter");
    let scene: Scene | null = null;
    let projected: Projection;
    let visible = false;
    let loading = false;
    let frame = 0;
    let lastFrame = 0;
    // The scroll fraction and pointer position the scene eases towards, and where it is now.
    let target = 0;
    let pose = 0;
    let targetPointer: BoardPoint = [.5, .5];
    let pointer: BoardPoint = [.5, .5];
    let lastProgress = 0;
    let previousOpening = -1;
    let pulse: { start: number; origin: BoardPoint } | null = null;

    function queue(): void {
      if (visible && scene && !frame) frame = requestAnimationFrame(draw);
    }

    function draw(now: number): void {
      frame = 0;
      if (!scene || !visible) return;
      const reduced = motion.matches;
      const dt = lastFrame ? Math.min(48, now - lastFrame) : 16;
      const ease = reduced ? 1 : 1 - Math.exp(-dt / 165);
      lastFrame = now;
      const tween = (from: number, to: number) => Math.abs(from - to) < .001 ? to : from + (to - from) * ease;
      pose = tween(pose, target);
      pointer = [tween(pointer[0], targetPointer[0]), tween(pointer[1], targetPointer[1])];
      const percent = Math.round(pose * 100);
      if (percent !== lastProgress) {
        lastProgress = percent;
        setProgress(percent);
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
      const highlights = highlightsAt(pose, current, reduced);
      placeChapterText(chapterText, pose, current, reduced);
      const light = pulse && copperPulse(pulse.origin, now - pulse.start, reduced);
      if (!light) pulse = null;
      const showRoute = next.reveal > .01 && next.routeOpacity > .01;
      const layout = wide.matches ? { progress: next.composition, width: stage!.clientWidth, height: stage!.clientHeight } : null;
      projected = scene.paint(next.camera, next.separation, pointer, highlights, layout, showRoute, light);
      drawRoute(route!, showRoute && projected ? projected.trace : null, next.reveal, next.routeOpacity, reduced);
      placeCallouts(callouts, highlights, projected);

      // Keep animating until the pose, the pointer tilt and any pulse have settled.
      if (pose !== target || pointer.some((position, index) => position !== targetPointer[index]) || pulse) queue();
      else lastFrame = 0;
    }

    /** Set the target pose from how far the pinned stage has travelled through the story. */
    function scroll(): void {
      if (!visible || !wide.matches) return;
      const distance = story!.offsetHeight - stage!.offsetHeight;
      if (distance < 30) return;
      const top = parseFloat(getComputedStyle(stage!).top) || 0;
      target = clampUnit((top - story!.getBoundingClientRect().top) / distance);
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
        scene = create(display, data, componentChapters.map(({ reference }) => reference));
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
            pulse = { start: performance.now(), origin: point && projected ? projected.boardPoint(point) as BoardPoint : [0, 0] };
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

    // Phones and narrow windows keep the poster: the 3D scene and its board data load only for the scroll story.
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) return;
      if (wide.matches) void load();
      scroll();
      queue();
    }, { rootMargin: "160px" });
    observer.observe(stage);
    const resize = new ResizeObserver(() => { scroll(); queue(); });
    resize.observe(stage);

    function layoutChanged(): void {
      if (!wide.matches && intro) intro.inert = false;
      if (wide.matches && visible) void load();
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
  }, [canvas, storyRef, stageRef, routeRef]);

  return { status, progress, controls };
}
