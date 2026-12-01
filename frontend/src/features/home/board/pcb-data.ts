/**
 * The shape of ``public/kicraft/board-data.json``, which ``tools/build_board_assets.py`` builds
 * from the Adafruit Feather RP2040's Eagle files. Lengths are in millimetres, with the origin at
 * the board's bottom-left corner; angles are in degrees.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** A 3 x 3 matrix in column-major order, as WebGL's ``uniformMatrix3fv`` reads it. */
export type Mat3 = number[];

export type BoardData = {
  /** Width and height. */
  size: Vec2;
  /** Copper tracks: two end points, track width, and layer (1 is the top). */
  routes: [x1: number, y1: number, x2: number, y2: number, width: number, layer: number][];
  vias: [x: number, y: number, drill: number][];
  /** Pads: centre, size, rotation, and drill (0 for a surface-mount pad). */
  pads: [x: number, y: number, width: number, height: number, angle: number, drill: number][];
  /** Mounting holes. */
  holes: [x: number, y: number, diameter: number][];
  /** Mounted parts: reference designator, mesh name, position, rotation, and scale. */
  parts: [reference: string, kind: string, x: number, y: number, angle: number, size: number][];
  /** The route from the RP2040 to the onboard LED, as points along it. */
  neopixelTrace: Vec2[];
  /** Each part mesh as base64 of packed vertices (see ``uploadMesh`` in pcb-gpu.ts). */
  meshes: Record<string, string>;
};
