/** Light the PCB routing across the closing panel from the pointer or keyboard. */

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";

/** Send a copper pulse from any point on the closing panel. */
export function Wordmark() {
  const panel = useRef<HTMLElement>(null);
  const navigation = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pulse, setPulse] = useState(0);
  const router = useRouter();

  useEffect(() => () => {
    if (navigation.current !== null) clearTimeout(navigation.current);
  }, []);

  /** Set light positions in panel coordinates so the traces continue behind the heading. */
  function aim(x: number, y: number, activate = false): void {
    const surface = panel.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const left = (x - rect.left) / rect.width * 100 + "%";
    const top = (y - rect.top) / rect.height * 100 + "%";
    surface.style.setProperty("--glow-x", left);
    surface.style.setProperty("--glow-y", top);
    if (activate) {
      surface.style.setProperty("--pulse-x", left);
      surface.style.setProperty("--pulse-y", top);
      setPulse((count) => count + 1);
    }
  }

  /** Use the activated control as the origin for keyboard clicks. */
  function light(event: MouseEvent<HTMLElement>): void {
    if (event.detail) {
      aim(event.clientX, event.clientY, true);
      return;
    }
    const control = (event.target as HTMLElement).closest("a, button") ?? event.currentTarget;
    const rect = control.getBoundingClientRect();
    aim(rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  return (
    <section ref={panel} className="home-close" aria-labelledby="closing-title"
      onPointerMove={(event) => aim(event.clientX, event.clientY)} onClick={light}>
      <div className="closing-copy ending-width">
        <h2 id="closing-title">Have a part number?</h2>
        <Link href="/ask" className="button" onNavigate={(event) => {
          // Let the click feedback reach the traces before leaving the panel.
          event.preventDefault();
          navigation.current ??= setTimeout(() => router.push("/ask"), 260);
        }}>Try Now</Link>
      </div>
      <button className="closing-wordmark" type="button" aria-label="Light the traces behind the KiCraft wordmark">
        KiCraft
      </button>
      {pulse > 0 && <span key={pulse} className="wordmark-pulse" aria-hidden="true" />}
    </section>
  );
}
