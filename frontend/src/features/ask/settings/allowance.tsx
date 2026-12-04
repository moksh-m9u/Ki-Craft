/** What the visitor has left to ask today, shown in the Ask header: a share for members, free questions for guests. */

"use client";

import { useEffect, useState } from "react";
import { localTime } from "@/lib/format";
import { getAllowance } from "@/lib/rag/client";
import type { Allowance } from "@/lib/rag/types";

/**
 * Read the allowance, and read it again whenever ``refresh`` changes (the visitor
 * signs in or out, or an answer ends). Null until the API answers, and when it cannot.
 */
export function useAllowance(refresh: unknown): Allowance | null {
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getAllowance(controller.signal).then(setAllowance, () => setAllowance(null));
    return () => controller.abort();
  }, [refresh]);
  return allowance;
}

/** A small meter: "72% left today" for a member, "1 free question left" for a guest; nothing when unlimited. */
export function AllowanceMeter({ allowance }: { allowance: Allowance | null }) {
  if (!allowance || allowance.kind === "unlimited") return null;
  if (allowance.kind === "guest") {
    const left = allowance.questions_left;
    return (
      <span className="allowance" data-empty={left === 0 || undefined} title="Sign in to keep asking after your free questions">
        {left === 0 ? "No free questions left" : `${left} free question${left === 1 ? "" : "s"} left`}
      </span>
    );
  }
  const percent = allowance.percent_left;
  return (
    <span
      className="allowance"
      data-empty={percent === 0 || undefined}
      title={`Today's answers reset at ${localTime(allowance.resets_at)}`}
    >
      <span className="allowance-bar" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
      {percent}% <span>left today</span>
    </span>
  );
}
