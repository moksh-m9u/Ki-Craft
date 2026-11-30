/** The board scene's geometry: rotation matrices, the board's outline mesh, and each part's lift-off. */

import type { Mat3, Vec2 } from "./pcb-data";

/** Turn around the board's normal (``spin``), then tip the result toward the viewer (``tilt``, ``yaw``). Radians. */
export function rotationMatrix(tilt: number, spin: number, yaw = 0): Mat3 {
  const a = Math.cos(tilt), b = Math.sin(tilt);
  const c = Math.cos(spin), d = Math.sin(spin);
  const e = Math.cos(yaw), f = Math.sin(yaw);
  return [
    e*c+f*b*d, a*d, -f*c+e*b*d,
    -e*d+f*b*c, a*c, f*d+e*b*c,
    f*a, -b, e*a,
  ];
}

/**
 * Build the board as triangles: the rounded outline's top and bottom faces, its edge, and the
 * walls of each mounting hole. The board is 1.5 mm thick and centred on the origin.
 *
 * Returns unpacked vertices, nine floats each: position (in micrometres, as the part meshes
 * store theirs), normal, and colour.
 */
export function boardOutline([width, height]: Vec2, holes: [x: number, y: number, diameter: number][]): Float32Array<ArrayBuffer> {
  const radius = 2.54;
  const edge: Vec2[] = [];
  for (let corner = 0; corner < 4; corner++) {
    const quadrant = corner * Math.PI / 2;
    const cx = (width / 2 - radius) * (corner === 0 || corner === 3 ? 1 : -1);
    const cy = (height / 2 - radius) * (corner < 2 ? 1 : -1);
    for (let point = 0; point <= 8; point++) {
      const angle = quadrant + point * Math.PI / 16;
      edge.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
    }
  }
  const mesh: number[] = [];
  const vertex = (point: Vec2, z: number, normal: number[], color: number[]) =>
    mesh.push(...point.map(v => v * 1000), z * 1000, ...normal, ...color);
  const surface = [.10, .20, .20], rim = [.32, .27, .18];
  for (let index = 0; index < edge.length; index++) {
    const a = edge[index], b = edge[(index + 1) % edge.length];
    for (const point of [[0, 0], a, b] as Vec2[]) vertex(point, 0, [0, 0, 1], surface);
    for (const point of [[0, 0], b, a] as Vec2[]) vertex(point, -1.5, [0, 0, -1], surface);
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const normal = [dy / length, -dx / length, 0];
    for (const [point, z] of [[a, 0], [b, -1.5], [b, 0], [a, 0], [a, -1.5], [b, -1.5]] as [Vec2, number][]) {
      vertex(point, z, normal, rim);
    }
  }
  for (const [x, y, diameter] of holes) {
    const radius = diameter / 2;
    for (let segment = 0; segment < 24; segment++) {
      const a1 = segment * Math.PI / 12, a2 = (segment + 1) * Math.PI / 12;
      const cn = Math.cos((a1 + a2) / 2), sn = Math.sin((a1 + a2) / 2);
      const a: Vec2 = [x-width/2+radius*Math.cos(a1), y-height/2+radius*Math.sin(a1)];
      const b: Vec2 = [x-width/2+radius*Math.cos(a2), y-height/2+radius*Math.sin(a2)];
      for (const [point, z] of [[a, 0], [b, -1.5], [b, 0], [a, 0], [a, -1.5], [b, -1.5]] as [Vec2, number][]) {
        vertex(point, z, [-cn, -sn, 0], [.22, .22, .13]);
      }
    }
  }
  return new Float32Array(mesh);
}

/**
 * How a part lifts off the board as the story separates it: when it starts (a fraction of the
 * separation), how far it moves in x, y and z (mm), and an optional turn (radians).
 *
 * The three parts the story points at, and three large neighbours, have hand-set paths so they
 * clear each other; the rest spread outward from where they sit, starting later the further they
 * are from the USB-C connector (``delay``).
 */
export function partMotion(reference: string, x: number, y: number, index: number, delay: number): number[] {
  if (reference === "X6") return [0, -7.1, 6.3, 16, .69];
  if (reference === "IC1") return [.20, 3, 13.4, 18];
  if (reference === "JP1") return [.38, -1, -10, 8];
  if (reference === "JP3") return [.45, 4, 10, 5];
  if (reference === "X1") return [delay, -3, 7.5, 12];
  if (reference === "U1") return [delay, 7, 3, 11];
  return [delay, x * .19, y * .28 + (index % 2 ? 3 : -2), 4 + (index % 7) * 1.05];
}
