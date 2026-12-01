/**
 * Draw the homepage's Feather RP2040 board in WebGL: the routed board and its parts, each part a
 * separate mesh that can lift off as the story scrolls.
 *
 * ``createPcbScene`` uploads everything once. Each ``paint`` then draws one frame for a camera
 * view and a separation, in two passes: a shadow pass from the key light (only when the parts
 * have moved, since camera moves leave it valid) and the visible pass. It returns where the
 * labelled parts and the lit route land on screen, so the page can draw them in HTML and SVG.
 */

import { boardArt } from "./pcb-board-art";
import type { BoardData, Mat3, Vec2, Vec3 } from "./pcb-data";
import { boardOutline, partMotion, rotationMatrix } from "./pcb-geometry";
import { compileProgram, createShadowTarget, uploadMesh, type Attributes, type GpuMesh } from "./pcb-gpu";
import { shadowResolution } from "./pcb-shaders";

/** The camera for one frame: angles in radians, and ``pan`` (-1 to 1) for which side the board moves to. */
export type CameraView = { tilt: number; spin: number; yaw: number; pan: number };

/** How the board fills the stage in the wide layout, and the stage's size in CSS pixels. */
export type StageLayout = { progress: number; width: number; height: number };

/** A copper pulse: where it started on the board (mm from the centre), how far it has spread (0 to 1), and its fade. */
export type CopperPulse = { origin: Vec2; progress: number; opacity: number };

/** Where things land on screen after a paint, in percent of the canvas. */
export type Projection = {
  /** Screen position of each labelled part. */
  labels: Record<string, Vec2>;
  /** The lit route's points, empty when the route is hidden. */
  trace: Vec2[];
  /** Map a point on the canvas (each 0 to 1) to the board's top face, in mm from its centre. */
  boardPoint: (point: Vec2) => Vec2;
};

const uniformNames = [
  "camera", "rotation", "offset", "size", "zoom", "centerX", "fit", "boardArt", "boardSize", "drawBoard", "copperArt", "copperPulse",
  "shadowPass", "lightView", "castDepth", "keyDirection", "partHighlight",
] as const;

/** A part in its current pose, ready to draw. */
type PartPose = { reference: string; mesh: GpuMesh; size: number; rotation: Mat3; offset: Vec3 };

/**
 * Create the scene once and return a painter for normalized scroll poses.
 *
 * Args: the canvas to draw on, the board data (pcb-data.ts), and the parts whose screen
 * positions ``paint`` should report. Returns null when the browser has no WebGL; throws if the
 * shaders fail to compile or the shadow buffer cannot be made.
 */
export function createPcbScene(canvas: HTMLCanvasElement, data: BoardData, labeledReferences: string[] = []) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true });
  if (!gl) return null;
  const program = compileProgram(gl);
  const attributes = Object.fromEntries(["position", "normal", "color"].map(name => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    return [name, location];
  })) as Attributes;
  const uniforms = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(program, name)])) as
    Record<(typeof uniformNames)[number], WebGLUniformLocation | null>;
  const board = uploadMesh(gl, attributes, boardOutline(data.size, data.holes));
  const meshes = Object.fromEntries(Object.entries(data.meshes).map(([name, bytes]) => [
    name, uploadMesh(gl, attributes, Uint8Array.from(atob(bytes), letter => letter.charCodeAt(0)), true),
  ]));
  const [boardWidth, boardHeight] = data.size;
  const trace: Vec2[] = data.neopixelTrace.map(([x, y]) => [x - boardWidth / 2, y - boardHeight / 2]);
  const labels = new Set(labeledReferences);
  // Parts start lifting in a wave that spreads from the USB-C connector.
  const usb = data.parts.find(([reference]) => reference === "X6");
  const originX = usb?.[2] ?? boardWidth / 2, originY = usb?.[3] ?? boardHeight / 2;
  const diagonal = Math.hypot(boardWidth, boardHeight);
  const parts = data.parts.map(([reference, kind, x, y, angle, size], index) => {
    const cx = x - boardWidth / 2, cy = y - boardHeight / 2;
    const delay = .26 + .24 * Math.hypot(x - originX, y - originY) / diagonal;
    return { reference, mesh: meshes[kind], cx, cy, angle: angle * Math.PI / 180, size, motion: partMotion(reference, cx, cy, index, delay) };
  });
  const shadow = createShadowTarget(gl);
  const lightView = rotationMatrix(-.43, 0, .52);
  const light = [lightView[2], lightView[5], lightView[8]];
  const { surface, copper } = boardArt(data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  // Texture units: 0 is the board art, 1 the shadow map (createShadowTarget), 2 the copper map.
  const artTextures: WebGLTexture[] = [];
  for (const [unit, art] of [[gl.TEXTURE0, surface], [gl.TEXTURE2, copper]] as [number, HTMLCanvasElement][]) {
    const texture = gl.createTexture()!;
    artTextures.push(texture);
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(uniforms.boardArt, 0);
  gl.uniform1i(uniforms.castDepth, 1);
  gl.uniform1i(uniforms.copperArt, 2);
  gl.uniform2f(uniforms.boardSize, boardWidth, boardHeight);
  gl.uniformMatrix3fv(uniforms.lightView, false, lightView);
  gl.disable(gl.DITHER);
  gl.enable(gl.DEPTH_TEST);
  let previousSeparation = -1;
  let poses: PartPose[] = [];
  const boardRotation = rotationMatrix(0, 0);

  /** Draw the board, then every part, for either pass; ``highlights`` brightens parts by reference. */
  function drawGeometry(separation: number, highlights: Record<string, number> = {}): void {
    gl!.uniform1i(uniforms.drawBoard, 1);
    gl!.uniform1f(uniforms.partHighlight, 0);
    gl!.uniformMatrix3fv(uniforms.rotation, false, boardRotation);
    gl!.uniform3f(uniforms.offset, 0, -4 * separation, 0);
    gl!.uniform1f(uniforms.size, 1);
    board.bind();
    gl!.drawArrays(gl!.TRIANGLES, 0, board.count);

    gl!.uniform1i(uniforms.drawBoard, 0);
    for (const pose of poses) {
      gl!.uniform1f(uniforms.partHighlight, highlights[pose.reference] ?? 0);
      gl!.uniformMatrix3fv(uniforms.rotation, false, pose.rotation);
      gl!.uniform3fv(uniforms.offset, pose.offset);
      gl!.uniform1f(uniforms.size, pose.size);
      pose.mesh.bind();
      gl!.drawArrays(gl!.TRIANGLES, 0, pose.mesh.count);
    }
  }

  /** Place every part for this separation (0 on the board, 1 fully lifted), each easing in after its own delay. */
  function poseParts(separation: number): PartPose[] {
    return parts.map((part) => {
      const [delay, dx, dy, dz, yaw = 0] = part.motion;
      const amount = Math.max(0, (separation - delay) / (1 - delay));
      const lift = amount * amount * (3 - 2 * amount);
      return {
        reference: part.reference,
        mesh: part.mesh,
        size: part.size,
        rotation: rotationMatrix(-.07 * lift, part.angle + .13 * lift, yaw * lift),
        offset: [part.cx + dx * lift, part.cy - 4 * separation + dy * lift, dz * lift],
      };
    });
  }

  /** Redraw the key light's depth map, which only changes when the parts move. */
  function drawShadowMap(separation: number): void {
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.bindTexture(gl!.TEXTURE_2D, null);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, shadow.framebuffer);
    gl!.viewport(0, 0, shadowResolution, shadowResolution);
    gl!.clearColor(1, 0, 0, 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    gl!.uniform1i(uniforms.shadowPass, 1);
    drawGeometry(separation);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.bindTexture(gl!.TEXTURE_2D, shadow.texture);
    gl!.activeTexture(gl!.TEXTURE0);
  }

  /**
   * Paint the board at one scroll pose.
   *
   * Args: the camera ``view``; ``separation`` (0 to 1) for how far the parts have lifted; the
   * ``pointer`` on the canvas (each 0 to 1) the board tilts towards, or null for centre;
   * ``highlights`` by part reference; the wide ``layout``, or null on its own; whether the lit
   * route's points are needed (``showTrace``); and the active copper ``pulse``.
   *
   * Returns where things landed on screen, or undefined when the canvas has no size.
   */
  function paint(
    view: CameraView, separation: number, pointer: Vec2 | null, highlights: Record<string, number>,
    layout: StageLayout | null, showTrace: boolean, pulse: CopperPulse | null = null,
  ): Projection | undefined {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    // Keep one buffer throughout the opening so the browser can resize only the displayed canvas.
    const bufferWidth = layout?.width ?? width;
    const bufferHeight = layout?.height ?? height;
    const ratio = Math.min(1.5, window.devicePixelRatio || 1, 1920 / bufferWidth, 1280 / bufferHeight);
    const w = Math.round(bufferWidth * ratio), h = Math.round(bufferHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    // Camera motion leaves the shadow map valid until the components move.
    if (separation !== previousSeparation) {
      previousSeparation = separation;
      poses = poseParts(separation);
      drawShadowMap(separation);
    }

    gl!.viewport(0, 0, w, h);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    // In the wide layout the board shrinks to share the stage with the chapter text, and moves aside.
    const composition = layout?.progress ?? 0;
    const boardArea = 1 - .36 * composition;
    const centerX = view.pan * .31 * composition;
    const aspect = width * boardArea / height;
    const fitX = Math.min(1, 1 / aspect) * boardArea, fitY = Math.min(1, aspect);
    const compactZoom = 3.95 - 1.1 * separation;
    const closer = composition * (.46 - .2 * separation);
    const zoom = (compactZoom + closer) * Math.min(1, Math.max(1, aspect) / 1.22);
    gl!.uniform2f(uniforms.fit, fitX, fitY);
    gl!.uniform1f(uniforms.zoom, zoom);
    gl!.uniform1f(uniforms.centerX, centerX);
    const [inspectX, inspectY] = pointer ?? [.5, .5];
    const camera = rotationMatrix(view.tilt + (inspectY - .5) * .12, view.spin,
      view.yaw + (inspectX - .5) * .24);
    gl!.uniformMatrix3fv(uniforms.camera, false, camera);
    // The key light is fixed to the board, so turn its direction into camera space.
    gl!.uniform3f(uniforms.keyDirection,
      camera[0] * light[0] + camera[3] * light[1] + camera[6] * light[2],
      camera[1] * light[0] + camera[4] * light[1] + camera[7] * light[2],
      camera[2] * light[0] + camera[5] * light[1] + camera[8] * light[2],
    );
    if (pulse) {
      const [x, y] = pulse.origin;
      // Far enough to cover the corner furthest from where the pulse started.
      const reach = Math.hypot(boardWidth / 2 + Math.abs(x), boardHeight / 2 + Math.abs(y)) + 5;
      gl!.uniform4f(uniforms.copperPulse, x, y, reach * pulse.progress, pulse.opacity);
    } else {
      gl!.uniform4f(uniforms.copperPulse, 0, 0, 0, 0);
    }
    gl!.uniform1i(uniforms.shadowPass, 0);
    drawGeometry(separation, highlights);

    // The route and labels use the same projection as the GPU.
    const project = (x: number, y: number, z: number): Vec2 => {
      const viewX = camera[0] * x + camera[3] * y + camera[6] * z;
      const viewY = camera[1] * x + camera[4] * y + camera[7] * z;
      const distance = 112 - (camera[2] * x + camera[5] * y + camera[8] * z);
      return [
        (1 + centerX + viewX * zoom * fitX / distance) * 50,
        (1 - viewY * zoom * fitY / distance) * 50,
      ];
    };
    const positions: Record<string, Vec2> = {};
    for (const pose of poses) {
      if (labels.has(pose.reference)) {
        positions[pose.reference] = project(...pose.offset);
      }
    }
    return {
      labels: positions,
      trace: showTrace ? trace.map(([x, y]) => project(x, y - 4 * separation, 0)) : [],
      // Reverse the camera projection onto the board's top plane.
      boardPoint([u, v]) {
        const rayX = (2 * u - 1 - centerX) / (zoom * fitX);
        const rayY = (1 - 2 * v) / (zoom * fitY);
        const distance = 112 * camera[8] / (camera[8] - camera[6] * rayX - camera[7] * rayY);
        const viewX = rayX * distance, viewY = rayY * distance, viewZ = 112 - distance;
        const x = camera[0] * viewX + camera[1] * viewY + camera[2] * viewZ;
        const y = camera[3] * viewX + camera[4] * viewY + camera[5] * viewZ + 4 * separation;
        return [
          Math.max(-boardWidth / 2, Math.min(boardWidth / 2, x)),
          Math.max(-boardHeight / 2, Math.min(boardHeight / 2, y)),
        ];
      },
    };
  }

  return {
    paint,
    /** Free every GPU resource the scene made. */
    dispose() {
      board.dispose();
      for (const mesh of Object.values(meshes)) mesh.dispose();
      for (const texture of artTextures) gl.deleteTexture(texture);
      gl.deleteFramebuffer(shadow.framebuffer);
      gl.deleteTexture(shadow.texture);
      gl.deleteRenderbuffer(shadow.depth);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
