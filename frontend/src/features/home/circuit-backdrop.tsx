/** Faint routed-board backdrops with copper signals, one motif per homepage section. */

import type { CSSProperties } from "react";

type Signal = { trace: number; duration: number; delay: number };
type Pad = { x: number; y: number; width: number; height: number };
/** A signal placed by scroll instead of time; ``order`` delays its start along the scroll. */
type ScrollSignal = { trace: number; order: number };
type Layout = { traces: string[]; signals: Signal[]; scrolled?: ScrollSignal[]; chip?: { pads: Pad[]; body: Pad } };

/** The variants: scattered routes, a parallel data bus, and a chip fanning out to its pins. */
export type CircuitVariant = "routes" | "bus" | "fanout";

/*
 * Coordinates are in a 1440 x 900 box cropped to the section (``slice``).
 * Traces are drawn the way a router lays them out: horizontal and vertical
 * runs joined by 45 degree bends.
 */
const routes: Layout = {
  traces: [
    "M-20 150H260L320 210H560",
    "M-20 230H180L240 290V430L300 490H420",
    "M1460 120H1180L1120 180H900L860 220",
    "M1460 300H1260L1200 360V520L1140 580H980",
    "M-20 720H220L280 660H520L580 720H700",
    "M1460 760H1220L1160 700H940",
    "M120 920V820L180 760H300",
    "M1300 -20V60L1240 120",
    "M640 -20V70L700 130H820",
    "M760 920V840L820 780H1000L1060 840",
  ],
  signals: [
    { trace: 0, duration: 7, delay: 0 },
    { trace: 3, duration: 9, delay: 2.5 },
    { trace: 4, duration: 8, delay: 5 },
    { trace: 2, duration: 10, delay: 1.2 },
  ],
};

/**
 * Two four-bit buses that jog at 45 degrees as a group, their spacing kept
 * through the bend. Both run from the right edge and climb at the jog, so
 * light travelling along them moves up the section.
 */
function busLayout(): Layout {
  const traces: string[] = [];
  for (let bit = 0; bit < 4; bit++) {
    const y = 170 + bit * 22;
    const bend = 560 - bit * 9;
    traces.push(`M1460 ${y + 130}H${bend + 130}L${bend} ${y}H-20`);
  }
  for (let bit = 0; bit < 4; bit++) {
    const y = 690 + bit * 22;
    const bend = 900 + bit * 9;
    traces.push(`M1460 ${y}H${bend}L${bend - 110} ${y - 110}H520`);
  }
  // Scrolling the rail sends a word along the lower bus first, then the upper one, each bit a little behind.
  const scrolled: ScrollSignal[] = [0, 1, 2, 3].flatMap((bit) => [
    { trace: 4 + bit, order: bit * .06 },
    { trace: bit, order: 1.2 + bit * .06 },
  ]);
  return { traces, signals: [], scrolled };
}

/** A square package with five pads per side, each pad routed outward and fanned at 45 degrees. */
function fanoutLayout(): Layout {
  const centre = { x: 1250, y: 560 };
  const half = 92;
  const pitch = 30;
  const traces: string[] = [];
  const pads: Pad[] = [];
  for (let pin = 0; pin < 5; pin++) {
    const offset = (pin - 2) * pitch;
    const spread = (pin - 2) * 62;
    const reach = Math.abs(spread);
    const leftY = centre.y + offset;
    const topX = centre.x + offset;
    traces.push(`M${centre.x - half} ${leftY}H${centre.x - half - 50}L${centre.x - half - 50 - reach} ${leftY + spread}H-20`);
    traces.push(`M${centre.x + half} ${leftY}H${centre.x + half + 50}L${centre.x + half + 50 + reach} ${leftY + spread}H1460`);
    traces.push(`M${topX} ${centre.y - half}V${centre.y - half - 50}L${topX + spread} ${centre.y - half - 50 - reach}V-20`);
    traces.push(`M${topX} ${centre.y + half}V${centre.y + half + 50}L${topX + spread} ${centre.y + half + 50 + reach}V920`);
    pads.push(
      { x: centre.x - half - 14, y: leftY - 5, width: 18, height: 10 },
      { x: centre.x + half - 4, y: leftY - 5, width: 18, height: 10 },
      { x: topX - 5, y: centre.y - half - 14, width: 10, height: 18 },
      { x: topX - 5, y: centre.y + half - 4, width: 10, height: 18 },
    );
  }
  // Each pin adds its left, right, top and bottom trace in that order; these six leave on all four sides.
  const signals: Signal[] = [0, 5, 10, 15, 3, 18].map((trace, index) => ({ trace, duration: 7 + (index % 3), delay: index * 1.3 }));
  return {
    traces, signals,
    chip: { pads, body: { x: centre.x - half + 10, y: centre.y - half + 10, width: 2 * half - 20, height: 2 * half - 20 } },
  };
}

const layouts: Record<CircuitVariant, Layout> = { routes, bus: busLayout(), fanout: fanoutLayout() };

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
export function CircuitBackdrop({ variant = "routes" }: { variant?: CircuitVariant }) {
  const { traces, signals, scrolled, chip } = layouts[variant];
  const grid = `circuit-grid-${variant}`;
  const box = { viewBox: "0 0 1440 900", preserveAspectRatio: "xMidYMid slice", focusable: "false" } as const;
  return (
    <div className="circuit-backdrop" data-variant={variant} aria-hidden="true">
      <svg className="circuit-board" {...box}>
        <defs>
          <pattern id={grid} width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="1" />
          </pattern>
        </defs>
        <rect className="circuit-grid" width="1440" height="900" fill={`url(#${grid})`} />
        <g className="circuit-traces">
          {traces.map((path) => <path key={path} d={path} />)}
        </g>
        {chip ? (
          <g className="circuit-chip">
            {chip.pads.map((pad) => <rect key={`${pad.x},${pad.y}`} {...pad} rx="2" />)}
            <rect className="circuit-chip-body" {...chip.body} rx="6" />
            <circle className="circuit-chip-mark" cx={chip.body.x + 18} cy={chip.body.y + 18} r="5" />
          </g>
        ) : (
          <g className="circuit-vias">
            {traces.map((path) => {
              const [x, y] = endPoint(path);
              return <circle key={path} cx={x} cy={y} r="6" />;
            })}
          </g>
        )}
      </svg>
      <svg className="circuit-motion" {...box}>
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
      </svg>
    </div>
  );
}
