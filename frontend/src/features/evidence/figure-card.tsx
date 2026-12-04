/** An original API figure stays uncropped, with a link to its full-size file. */

"use client";

import { useState } from "react";
import { figureSrc } from "@/lib/rag/paths";
import "./evidence.css";

type Props = { path: string; label: string; caption?: string; active?: boolean };

/** Display a datasheet figure without depending on a query or library route. */
export function FigureCard({ path, label, caption, active }: Props) {
  const src = figureSrc(path);
  const [failed, setFailed] = useState(false);
  return (
    <figure className="source-figure" data-active={active || undefined}>
      {src && !failed ? (
        <a className="figure-preview" href={src} target="_blank" rel="noreferrer" aria-label={`Open ${label} at full size`}>
          <img
            src={src}
            alt={`${label}${caption ? ` · ${caption}` : ""}`}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
          />
        </a>
      ) : <p className="empty-state figure-missing">Figure unavailable.</p>}
      <figcaption>
        <strong>{label}</strong>
        {caption && <span>{caption}</span>}
        {src && !failed && <a href={src} target="_blank" rel="noreferrer">Open full size <span aria-hidden="true">↗</span></a>}
      </figcaption>
    </figure>
  );
}
