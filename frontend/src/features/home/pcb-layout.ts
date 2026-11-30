/**
 * A small routed circuit board for the library's backdrop: packages with pads, two-pad passives,
 * a connector, mounting holes, copper pours, silkscreen outlines and reference designators, joined
 * by traces that leave each pad straight and bend at 45 degrees, the way a PCB router lays them out.
 *
 * Coordinates are in the same 1440 x 900 box as the other backdrops.
 */

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type Label = Point & { text: string };

/** Everything drawn on the board besides its traces. */
export type BoardArt = {
  pads: Rect[];
  /** Silkscreen outlines around each part. */
  outlines: Rect[];
  labels: Label[];
  vias: Point[];
  holes: Point[];
  /** Copper pour areas, drawn with a cross-hatch. */
  pours: Rect[];
};

/** A pad's outer end and the direction a trace leaves it in. */
type Pin = Point & { dx: number; dy: number };

/** A pad of the given size centred on a point. */
function centred(x: number, y: number, width: number, height: number): Rect {
  return { x: x - width / 2, y: y - height / 2, width, height };
}

/**
 * Route from a pin to a point: a short straight stub out of the pad, a run along the pin's own
 * axis, then one 45 degree bend into the target (or the bend first, when the target lies more
 * across the pin than along it).
 */
function route(pin: Pin, to: Point, stub = 22): string {
  const sx = pin.x + pin.dx * stub;
  const sy = pin.y + pin.dy * stub;
  const dx = to.x - sx;
  const dy = to.y - sy;
  const along = pin.dx !== 0 ? Math.abs(dx) : Math.abs(dy);
  const across = pin.dx !== 0 ? Math.abs(dy) : Math.abs(dx);
  const points: Point[] = [{ x: pin.x, y: pin.y }, { x: sx, y: sy }];
  if (along >= across) {
    const run = along - across;
    points.push(pin.dx !== 0 ? { x: sx + Math.sign(dx) * run, y: sy } : { x: sx, y: sy + Math.sign(dy) * run });
  } else {
    points.push(pin.dx !== 0 ? { x: sx + dx, y: sy + Math.sign(dy) * along } : { x: sx + Math.sign(dx) * along, y: sy + dy });
  }
  points.push(to);
  return points.map(({ x, y }, index) => `${index ? "L" : "M"}${Math.round(x)} ${Math.round(y)}`).join("");
}

/** Build the board: parts first, then the traces that join them. */
export function pcbLayout(): { traces: string[]; signalTraces: number[]; art: BoardArt } {
  const art: BoardArt = { pads: [], outlines: [], labels: [], vias: [], holes: [], pours: [] };
  const traces: string[] = [];

  /** A square package with ``count`` pads per side; returns its pins clockwise from the top left. */
  function quad(cx: number, cy: number, half: number, count: number, pitch: number, name: string): Pin[] {
    const pins: Pin[] = [];
    const first = -((count - 1) * pitch) / 2;
    for (let i = 0; i < count; i++) {
      const o = first + i * pitch;
      pins.push({ x: cx + o, y: cy - half - 9, dx: 0, dy: -1 });
      art.pads.push(centred(cx + o, cy - half - 4, 9, 16));
    }
    for (let i = 0; i < count; i++) {
      const o = first + i * pitch;
      pins.push({ x: cx + half + 9, y: cy + o, dx: 1, dy: 0 });
      art.pads.push(centred(cx + half + 4, cy + o, 16, 9));
    }
    for (let i = 0; i < count; i++) {
      const o = -first - i * pitch;
      pins.push({ x: cx + o, y: cy + half + 9, dx: 0, dy: 1 });
      art.pads.push(centred(cx + o, cy + half + 4, 9, 16));
    }
    for (let i = 0; i < count; i++) {
      const o = -first - i * pitch;
      pins.push({ x: cx - half - 9, y: cy + o, dx: -1, dy: 0 });
      art.pads.push(centred(cx - half - 4, cy + o, 16, 9));
    }
    art.outlines.push(centred(cx, cy, 2 * half - 14, 2 * half - 14));
    art.labels.push({ x: cx - half + 12, y: cy - half + 28, text: name });
    return pins;
  }

  /** A two-row package (SOIC) with ``count`` pads per side; returns left pins top down, then right pins top down. */
  function dual(cx: number, cy: number, width: number, count: number, pitch: number, name: string): Pin[] {
    const pins: Pin[] = [];
    const first = -((count - 1) * pitch) / 2;
    for (const side of [-1, 1]) {
      for (let i = 0; i < count; i++) {
        const y = cy + first + i * pitch;
        pins.push({ x: cx + side * (width / 2 + 16), y, dx: side, dy: 0 });
        art.pads.push(centred(cx + side * (width / 2 + 8), y, 18, 10));
      }
    }
    const height = (count - 1) * pitch + 26;
    art.outlines.push(centred(cx, cy, width, height));
    art.labels.push({ x: cx - width / 2, y: cy - height / 2 - 10, text: name });
    return pins;
  }

  /** A two-pad passive such as an 0805 resistor or capacitor; returns its two pad ends facing outwards. */
  function passive(cx: number, cy: number, vertical: boolean, name: string): [Pin, Pin] {
    const gap = 15;
    if (vertical) {
      art.pads.push(centred(cx, cy - gap, 14, 12), centred(cx, cy + gap, 14, 12));
      art.outlines.push(centred(cx, cy, 24, 52));
      art.labels.push({ x: cx + 16, y: cy + 4, text: name });
      return [{ x: cx, y: cy - gap - 6, dx: 0, dy: -1 }, { x: cx, y: cy + gap + 6, dx: 0, dy: 1 }];
    }
    art.pads.push(centred(cx - gap, cy, 12, 14), centred(cx + gap, cy, 12, 14));
    art.outlines.push(centred(cx, cy, 52, 24));
    art.labels.push({ x: cx - 12, y: cy - 18, text: name });
    return [{ x: cx - gap - 6, y: cy, dx: -1, dy: 0 }, { x: cx + gap + 6, y: cy, dx: 1, dy: 0 }];
  }

  /** Add a trace from a pin to a point and return its index, so it can carry a signal. */
  function wire(pin: Pin, to: Point, stub?: number): number {
    traces.push(route(pin, to, stub));
    return traces.length - 1;
  }

  /** Add a trace that ends in a via, the way a route drops to another layer. */
  function toVia(pin: Pin, to: Point, stub?: number): number {
    art.vias.push(to);
    return wire(pin, to, stub);
  }

  const u1 = quad(1060, 300, 70, 5, 22, "U1");
  const u2 = dual(560, 600, 64, 4, 24, "U2");
  const u3 = dual(1290, 640, 34, 2, 22, "U3");
  const [c1a, c1b] = passive(880, 150, false, "C1");
  const [c2a, c2b] = passive(1250, 150, false, "C2");
  const [r1a, r1b] = passive(1300, 420, true, "R1");
  const [r2a, r2b] = passive(850, 470, true, "R2");
  const [c3a, c3b] = passive(700, 380, false, "C3");
  const [r3a, r3b] = passive(1120, 560, false, "R3");
  const [c4a, c4b] = passive(380, 480, true, "C4");
  const [r4a, r4b] = passive(340, 760, false, "R4");

  // A pin header along the bottom edge.
  const header: Point[] = [];
  for (let i = 0; i < 8; i++) {
    const x = 760 + i * 40;
    art.pads.push(centred(x, 830, 22, 22));
    header.push({ x, y: 819 });
  }
  art.outlines.push({ x: 736, y: 806, width: 328, height: 48 });
  art.labels.push({ x: 736, y: 796, text: "J1" });

  for (const hole of [{ x: 80, y: 80 }, { x: 1360, y: 80 }, { x: 80, y: 820 }, { x: 1360, y: 820 }]) art.holes.push(hole);
  art.pours.push({ x: 110, y: 120, width: 300, height: 190 }, { x: 1150, y: 720, width: 190, height: 130 });

  const signalTraces: number[] = [];
  // U1 top: decoupling caps and two lines off the top edge.
  wire(u1[0], c1b, 18);
  toVia(u1[1], { x: 1000, y: 80 });
  signalTraces.push(wire(u1[2], { x: 1060, y: -20 }, 40));
  toVia(u1[3], { x: 1120, y: 80 });
  wire(u1[4], { x: c2a.x, y: c2a.y });
  // U1 right: the pull-up, the regulator, and the right edge.
  toVia(u1[5], { x: 1250, y: 220 });
  signalTraces.push(wire(u1[6], { x: 1460, y: 278 }, 30));
  wire(u1[7], { x: r1a.x, y: r1a.y }, 30);
  toVia(u1[8], { x: 1210, y: 380 });
  signalTraces.push(wire(u1[9], { x: u3[0].x, y: u3[0].y }, 26));
  // U1 bottom: a five-bit bus down to the header, bending as a group.
  for (let i = 0; i < 5; i++) {
    const index = wire(u1[10 + i], header[6 - i], 30 + i * 12);
    if (i === 2) signalTraces.push(index);
  }
  // U1 left: the bypass network and the link to U2.
  wire(u1[15], { x: r2a.x, y: r2a.y }, 24);
  wire(u1[16], { x: c3b.x, y: c3b.y }, 40);
  toVia(u1[17], { x: 900, y: 240 });
  signalTraces.push(wire(u1[18], { x: u2[4].x, y: u2[4].y }, 30));
  toVia(u1[19], { x: c1a.x - 40, y: 200 }, 26);
  // U2: left side to C4, R4 and the left edge; right side to R2 and the header.
  wire(u2[0], { x: c4b.x, y: c4b.y }, 30);
  signalTraces.push(wire(u2[1], { x: -20, y: 560 }, 30));
  toVia(u2[2], { x: 220, y: 680 }, 30);
  wire(u2[3], { x: r4b.x, y: r4b.y }, 40);
  wire(u2[5], { x: r2b.x, y: r2b.y }, 24);
  wire(u2[6], header[0], 30);
  toVia(u2[7], { x: 700, y: 700 }, 24);
  // U3, a small regulator: input from R3, output to R1 and the right edge.
  wire(u3[1], { x: r3b.x, y: r3b.y }, 20);
  wire(u3[2], { x: r1b.x, y: r1b.y }, 20);
  signalTraces.push(wire(u3[3], { x: 1460, y: 700 }, 24));
  // Passive ends that drop to the ground plane.
  for (const pin of [c1a, c2b, c3a, r3a, c4a, r4a]) toVia(pin, { x: pin.x + pin.dx * 34, y: pin.y + pin.dy * 34 }, 0);

  return { traces, signalTraces, art };
}
