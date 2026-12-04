/** Faint routed-board backdrops with copper signals, one motif per section or page. */

import type { CSSProperties } from "react";
import { layouts, type CircuitVariant } from "./backdrop-layouts";
import "./circuit-backdrop.css";

/** The end point of an SVG path built from M, H, V and L commands. */
function endPoint(path: string): [number, number] {
  let x = 0;
  let y = 0;
  for (const [, command, args] of path.matchAll(/([MHVL])([^MHVL]*)/g)) {
    const values = args.trim().split(/[\s,]+/).map(Number);
    if (command === "H") x = values[0];
    else if (command === "V") y = values[0];
    else [x, y] = values;
  }
  return [x, y];
}

/**
 * Render one backdrop; it is decorative, so it is hidden from assistive technology.
 *
 * The board and the moving signals are two SVGs on their own compositor
 * layers: the board is rasterised once, and a moving signal only redraws the
 * small signal layer instead of the whole section's artwork.
 */
export function CircuitBackdrop({ variant = "routes", layer = "base" }: {
  variant?: CircuitVariant;
  /**
   * "base" is the dim board with its moving signals. A lit layer ("glow" or "pulse") is a
   * brighter copy without signals, shown only where lit-backdrop.tsx's mask lets it through;
   * the name keeps each copy's pattern ids unique on the page.
   */
  layer?: "base" | "glow" | "pulse";
}) {
  const { traces, signals, scrolled, chip, board } = layouts[variant];
  const lit = layer !== "base";
  const grid = `circuit-grid-${variant}-${layer}`;
  const hatch = `circuit-hatch-${variant}-${layer}`;
  const box = { viewBox: "0 0 1440 900", preserveAspectRatio: "xMidYMid slice", focusable: "false" } as const;
  return (
    <div className="circuit-backdrop" data-variant={variant} data-lit={lit || undefined} aria-hidden="true">
      <svg className="circuit-board" {...box}>
        <defs>
          <pattern id={grid} width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="1" />
          </pattern>
          {board && (
            <pattern id={hatch} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <path d="M0 0V10M0 0H10" />
            </pattern>
          )}
        </defs>
        {/* A lit copy carries only copper, so the glow brightens traces and pads, never the ground. */}
        {!lit && <rect className="circuit-grid" width="1440" height="900" fill={`url(#${grid})`} />}
        <g className="circuit-traces">
          {traces.map((path) => <path key={path} d={path} />)}
        </g>
        {chip && (
          <g className="circuit-chip">
            {chip.pads.map((pad) => <rect key={`${pad.x},${pad.y}`} {...pad} rx="2" />)}
            {!lit && <rect className="circuit-chip-body" {...chip.body} rx="6" />}
            {!lit && <circle className="circuit-chip-mark" cx={chip.body.x + 18} cy={chip.body.y + 18} r="5" />}
          </g>
        )}
        {board && (
          <g className="circuit-parts">
            {!lit &&
              board.pours.map((pour) => (
                <rect key={`pour-${pour.x},${pour.y}`} className="circuit-pour" {...pour} rx="10" fill={`url(#${hatch})`} />
              ))}
            {!lit && board.outlines.map((box) => <rect key={`outline-${box.x},${box.y}`} className="circuit-silk" {...box} rx="3" />)}
            {board.pads.map((pad) => <rect key={`pad-${pad.x},${pad.y}`} className="circuit-pad" {...pad} rx="2" />)}
            {board.vias.map(({ x, y }) => <circle key={`via-${x},${y}`} className="circuit-via" cx={x} cy={y} r="6" />)}
            {!lit && board.holes.map(({ x, y }) => (
              <g key={`hole-${x},${y}`} className="circuit-hole">
                <circle cx={x} cy={y} r="22" />
                <circle cx={x} cy={y} r="11" />
              </g>
            ))}
            {!lit && board.labels.map(({ x, y, text }) => <text key={`label-${text}`} className="circuit-label" x={x} y={y}>{text}</text>)}
          </g>
        )}
        {!chip && !board && (
          <g className="circuit-vias">
            {traces.map((path) => {
              const [x, y] = endPoint(path);
              return <circle key={path} cx={x} cy={y} r="6" />;
            })}
          </g>
        )}
      </svg>
      {!lit && <svg className="circuit-motion" {...box}>
        {scrolled && (
          <g className="circuit-scrolled">
            {scrolled.map(({ trace, order }) => (
              <path key={trace} d={traces[trace]} pathLength="1000" style={{ "--order": order } as CSSProperties} />
            ))}
          </g>
        )}
        <g className="circuit-signals">
          {signals.map(({ trace, duration, delay }) => (
            <path key={`${trace}-${delay}`} d={traces[trace]} pathLength="1000"
              style={{ animationDuration: `${duration}s`, animationDelay: `${delay}s` }} />
          ))}
        </g>
      </svg>}
    </div>
  );
}
