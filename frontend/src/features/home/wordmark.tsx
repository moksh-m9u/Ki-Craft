/** Light the PCB routing across the closing panel from the pointer or keyboard. */

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useTraceLight } from "@/features/backdrop/trace-light";

/** Send a copper pulse from any point on the closing panel. */
export function Wordmark() {
  const { surface, pulse, aim, light } = useTraceLight<HTMLElement>();
  const navigation = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  useEffect(() => () => {
    if (navigation.current !== null) clearTimeout(navigation.current);
  }, []);

  return (
    <section ref={surface} className="home-close trace-field" aria-labelledby="closing-title"
      onPointerMove={(event) => aim(event.clientX, event.clientY)} onClick={light}>
      <div className="closing-copy ending-width">
        <h2 id="closing-title">Have a part number?</h2>
        <Link href="/ask" className="button" onNavigate={(event) => {
          // Let the click feedback reach the traces before leaving the panel.
          event.preventDefault();
          navigation.current ??= setTimeout(() => router.push("/ask"), 260);
        }}>Ask KiCraft</Link>
      </div>
      <button className="closing-wordmark" type="button" aria-label="Light the traces behind the KiCraft wordmark">
        KiCraft
      </button>
      {pulse > 0 && <span key={pulse} className="trace-pulse" aria-hidden="true" />}
    </section>
  );
}
