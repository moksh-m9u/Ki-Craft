/** A feature card's silent, looping product clip that plays only while it is on screen. */

"use client";

import { useEffect, useRef } from "react";

/**
 * Show one clip from ``public/kicraft/clips``: ``{name}.mp4`` with ``{name}.jpg`` as its poster.
 * Nothing downloads until the card comes into view, it pauses when the card leaves, and readers
 * who ask for reduced motion keep the still poster.
 */
export function FeatureClip({ name, label }: { name: string; label: string }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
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
  }, []);

  return (
    <video ref={video} src={`/kicraft/clips/${name}.mp4`} poster={`/kicraft/clips/${name}.jpg`}
      aria-label={label} muted loop playsInline preload="none" />
  );
}
