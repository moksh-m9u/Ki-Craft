/**
 * Paint the board's flat artwork into two canvases, which become textures on the board's faces.
 *
 * ``surface`` is what the board looks like: solder mask, tracks, vias, pads, the KiCraft mark,
 * part references and mounting holes. ``copper`` is a map of the routed copper alone, used to
 * light the tracks when the board is clicked: red holds top-layer tracks and green bottom-layer
 * tracks, so the two stay apart where they cross; a faint blue halo around each track and the
 * via rings add a little extra glow.
 */

import type { BoardData } from "./pcb-data";

/** Bake the board artwork and the separate map of the routed copper, both 1024 x 512 pixels. */
export function boardArt(data: BoardData): { surface: HTMLCanvasElement; copper: HTMLCanvasElement } {
  const image = document.createElement("canvas");
  image.width = 1024;
  image.height = 512;
  const ctx = image.getContext("2d")!;
  const copper = document.createElement("canvas");
  copper.width = image.width;
  copper.height = image.height;
  const paths = copper.getContext("2d")!;
  const [width, height] = data.size;
  ctx.setTransform(image.width / width, 0, 0, -image.height / height, 0, image.height);
  paths.setTransform(copper.width / width, 0, 0, -copper.height / height, 0, copper.height);
  paths.fillStyle = "#000";
  paths.fillRect(0, 0, width, height);
  paths.globalCompositeOperation = "lighter";
  const mask = ctx.createLinearGradient(4, 0, width, height);
  mask.addColorStop(0, "#102f36");
  mask.addColorStop(.44, "#143a3c");
  mask.addColorStop(1, "#22564b");
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = paths.lineCap = "round";
  for (const [x1, y1, x2, y2, lineWidth, layer] of data.routes) {
    const trace = new Path2D();
    trace.moveTo(x1, y1);
    trace.lineTo(x2, y2);
    ctx.strokeStyle = layer === 1 ? "#528971" : "#1a3a3b";
    ctx.lineWidth = lineWidth;
    ctx.stroke(trace);
    // Red and green keep the two layers independent even where tracks cross.
    paths.strokeStyle = "#000030";
    paths.lineWidth = lineWidth + .36;
    paths.stroke(trace);
    paths.strokeStyle = layer === 1 ? "#ff0000" : "#00ff00";
    paths.lineWidth = lineWidth;
    paths.stroke(trace);
  }
  for (const [x, y, drill] of data.vias) {
    circle(ctx, x, y, drill / 2 + .12, "#ac8155");
    circle(ctx, x, y, drill / 2, "#182b2d");
    paths.beginPath();
    paths.arc(x, y, drill / 2 + .06, 0, 2 * Math.PI);
    paths.strokeStyle = "#b96435";
    paths.lineWidth = .12;
    paths.stroke();
  }
  for (const [x, y, w, h, angle, drill] of data.pads) {
    if (drill) {
      circle(ctx, x, y, Math.max(drill / 2 + .27, w / 2), "#cca474");
      circle(ctx, x, y, drill / 2, "#192724");
      continue;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle * Math.PI / 180);
    ctx.fillStyle = "#d6ae77";
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.font = "600 2.55px sans-serif";
  ctx.fillStyle = "#e0eadf";
  ctx.save();
  ctx.translate(32.4, 4.5);
  ctx.scale(1, -1);
  ctx.fillText("KiCraft", 0, 0);
  ctx.restore();
  ctx.font = "600 .69px monospace";
  for (const [reference, , x, y] of data.parts) {
    ctx.save();
    ctx.translate(x + .4, y - .9);
    ctx.scale(1, -1);
    ctx.fillText(reference, 0, 0);
    ctx.restore();
  }
  for (const [x, y, drill] of data.holes) {
    circle(ctx, x, y, drill / 2 + .32, "#c0aa7e");
    ctx.globalCompositeOperation = "destination-out";
    circle(ctx, x, y, drill / 2, "#000");
    ctx.globalCompositeOperation = "source-over";
  }
  return { surface: image, copper };
}

/** Draw a filled drill or via circle in board coordinates. */
function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}
