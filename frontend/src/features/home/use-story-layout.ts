/**
 * Choose between the homepage board's two layouts. Wide screens get the scroll story: the board
 * pinned while chapters pass beside it. Phones, short windows and reduced motion get a plain list,
 * where each chapter rises into place once as it scrolls into view.
 */

import { useEffect, useState, type RefObject } from "react";

/** The screens that get the scroll story. */
export const scrollStoryMedia = "(min-width: 960px) and (min-height: 680px) and (prefers-reduced-motion: no-preference)";

/**
 * Track which layout applies to the story in ``root`` and run the list layout's reveal.
 *
 * Sets ``data-reveal`` on the story in the list layout (the CSS hides unrevealed chapters only
 * then) and ``data-shown`` on each ``.board-chapter`` once it has risen into place.
 *
 * Returns true in the scroll story layout. It is false on the server and on first render, so
 * the server's HTML is the readable list.
 */
export function useStoryLayout(root: RefObject<HTMLElement | null>): boolean {
  const [wideLayout, setWideLayout] = useState(false);

  useEffect(() => {
    const story = root.current;
    if (!story) return;
    const wide = window.matchMedia(scrollStoryMedia);
    const chapters = story.querySelectorAll<HTMLElement>(".board-chapter");

    // A chapter already passed (a jump down the page) counts as shown, so no gap is left above the reader.
    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.boundingClientRect.top > 0) continue;
        (entry.target as HTMLElement).dataset.shown = "";
        reveal.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -10% 0px" });
    chapters.forEach((item) => reveal.observe(item));

    function applyLayout(): void {
      setWideLayout(wide.matches);
      if (!wide.matches) {
        // Chapters on screen at load stay put instead of hiding and rising again.
        chapters.forEach((item) => {
          if (item.getBoundingClientRect().top < window.innerHeight) item.dataset.shown = "";
        });
      }
      story!.toggleAttribute("data-reveal", !wide.matches);
    }

    applyLayout();
    wide.addEventListener("change", applyLayout);
    return () => {
      reveal.disconnect();
      wide.removeEventListener("change", applyLayout);
    };
  }, [root]);

  return wideLayout;
}
