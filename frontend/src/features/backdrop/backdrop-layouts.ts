/**
 * The artwork behind each circuit backdrop: trace paths, which traces carry a moving signal,
 * and any chip or board drawn on top. circuit-backdrop.tsx only renders what is here.
 *
 * Coordinates are in a 1440 x 900 box cropped to the section (``slice``). Traces are drawn the
 * way a router lays them out: horizontal and vertical runs joined by 45 degree bends.
 */

import { pcbLayout, type BoardArt, type Rect } from "./backdrop-geometry";

/** A light that travels a trace on a timer. */
export type Signal = { trace: number; duration: number; delay: number };
/** A signal placed by scroll instead of time; ``order`` delays its start along the scroll. */
export type ScrollSignal = { trace: number; order: number };
export type Layout = {
  traces: string[];
  signals: Signal[];
  scrolled?: ScrollSignal[];
  chip?: { pads: Rect[]; body: Rect };
  /** A whole board's parts; its traces end on pads, so only its own vias are drawn. */
  board?: BoardArt;
};

/**
 * The variants: scattered routes, a parallel data bus, a chip fanning out to its pins (low on
 * Home, high on the changelog), and a populated circuit board for the library.
 */
export type CircuitVariant = "routes" | "bus" | "fanout" | "chip" | "board";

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
function fanoutLayout(centre: { x: number; y: number }): Layout {
  const half = 92;
  const pitch = 30;
  const traces: string[] = [];
  const pads: Rect[] = [];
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

/** The populated board, with signals on a few of its longer traces. */
function boardLayout(): Layout {
  const { traces, signalTraces, art } = pcbLayout();
  const signals = signalTraces.map((trace, index) => ({ trace, duration: 7 + (index % 3) * 1.5, delay: index * 1.4 }));
  return { traces, signals, board: art };
}

/** Every variant's layout, built once when the module loads. */
export const layouts: Record<CircuitVariant, Layout> = {
  routes,
  bus: busLayout(),
  fanout: fanoutLayout({ x: 1250, y: 560 }),
  chip: fanoutLayout({ x: 1150, y: 330 }),
  board: boardLayout(),
};
