/** A feature card's silent, looping product clip that plays only while it is on screen. */

"use client";

import { useEffect, useRef } from "react";

/** Phones get the square cut; home.css switches the card's frame to 1:1 at the same width. */
const squareMedia = "(max-width: 700px)";

/**
 * Show one clip from ``public/kicraft/clips``: ``{name}.mp4`` with ``{name}.jpg`` as its poster,
 * or ``{name}-square.mp4`` and ``{name}-square.jpg`` on phones, where a 2:1 frame is too small
 * to read. The file is chosen once the page knows its width, nothing downloads until the card
 * comes into view, it pauses when the card leaves, and readers who ask for reduced motion keep
 * the still poster.
 */
export function FeatureClip({ name, label }: { name: string; label: string }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const file = `/kicraft/clips/${name}${window.matchMedia(squareMedia).matches ? "-square" : ""}`;
    element.poster = `${file}.jpg`;
    element.src = `${file}.mp4`;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !reduced.matches) {
        // A browser may refuse to autoplay (for example in low-power mode); the poster then stays.
        element.play().catch(() => {});
      } else {
        element.pause();
      }
    }, { threshold: .35 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [name]);

  return <video ref={video} aria-label={label} muted loop playsInline preload="none" />;
}
