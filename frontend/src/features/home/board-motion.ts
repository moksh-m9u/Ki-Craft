/** Convert scroll and drag input into a WebGL pose and temporary copper lighting. */

import { packageDimensionsQuestion, questionHref, suggestedQuestions } from "@/lib/questions";

export type Point = [number, number];

export const parts = [
  {
    reference: "X6", name: "USB-C", start: .55, side: "left",
    feature: "Check a package against its footprint",
    note: "Look at the mounting pads under the USB-C shell. When you’re checking fit, KiCraft can find the package dimensions and the datasheet table they came from.",
    action: "Compare two LM2596 packages", href: questionHref(packageDimensionsQuestion),
  },
  {
    reference: "IC1", name: "RP2040", start: .71, side: "right",
    feature: "Find out what a pin does",
    note: "Every trace leaving this chip starts at a pin. Ask about a pin by name, then open the cited passage to read the manufacturer’s description in context.",
    action: "Look up the LM317 adjust pin", href: questionHref(suggestedQuestions[2].question),
  },
  {
    reference: "JP1", name: "Pin header", start: .86, side: "left",
    feature: "Read an output curve under load",
    note: "What happens to the output voltage when a device on the header draws current? Try that question with the LM555 and inspect the cited curve alongside the answer.",
    action: "Ask about the LM555 load curve", href: questionHref(suggestedQuestions[1].question),
  },
];

export const instructions = "Scroll to turn the board. Click it to light the traces.";

const routing = {
  reference: null, name: "Copper routing", start: .34, side: "right", feature: "Find a reference circuit",
  note: "The lit trace carries data from the RP2040 to the onboard LED. For a power-rail design, KiCraft can pull up the manufacturer’s circuit and point out which connections to keep short.",
  href: "#how-it-works", action: "Inspect the LM2596 reference circuit",
};

export const boardChapters = [routing, ...parts];

const views = [
  { from: 0, to: 0, tilt: -.92, spin: .23, yaw: .12, pan: 0 },
  { from: .025, to: .43, tilt: -.16, spin: -.26, yaw: .31, pan: -1 },
  { from: .46, to: .56, tilt: -.52, spin: .27, yaw: -.22, pan: 1 },
  { from: .62, to: .72, tilt: -.25, spin: -.20, yaw: .27, pan: -1 },
  { from: .77, to: .87, tilt: -.48, spin: .22, yaw: -.20, pan: 1 },
];

/** Identify the chapter displayed alongside the current pose, or return null for the introduction. */
export function boardChapter(progress: number) {
  return boardChapters.findLast((chapter) => progress >= chapter.start) ?? null;
}

/** Keep normalized input in the renderer's range. */
export function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function phase(value: number, start: number, end: number): number {
  const progress = clamp((value - start) / (end - start));
  return progress * progress * (3 - 2 * progress);
}

/** Interpolate the camera angles and screen position with the same scroll fraction. */
function cameraView(progress: number) {
  const index = views.findIndex((view) => view.to >= progress);
  if (index <= 0) return views[index === 0 ? 0 : views.length - 1];
  const before = views[index - 1];
  const after = views[index];
  const weight = phase(progress, after.from, after.to);
  return {
    tilt: before.tilt + (after.tilt - before.tilt) * weight,
    spin: before.spin + (after.spin - before.spin) * weight,
    yaw: before.yaw + (after.yaw - before.yaw) * weight,
    pan: before.pan + (after.pan - before.pan) * weight,
  };
}

/** Fade the component highlights on either side of a scroll stop. */
export function chapterOpacity(progress: number, index: number): number {
  const { start } = boardChapters[index];
  const next = boardChapters[index + 1]?.start ?? 1.04;
  return phase(progress, start - .028, start + .028) * (1 - phase(progress, next - .028, next + .028));
}

/**
 * Place a chapter's text on the page scroll, the way a paragraph moves.
 *
 * ``shift`` is 1 while the text waits below its slot, 0 while it is in place,
 * and -1 once it has left through the top; the next chapter rises over the
 * same stretch of scroll the current one leaves in.
 */
export function chapterScroll(progress: number, index: number): { shift: number; opacity: number } {
  const { start } = boardChapters[index];
  const next = boardChapters[index + 1]?.start ?? 1.04;
  const enter = phase(progress, start - .06, start + .02);
  const leave = phase(progress, next - .06, next + .02);
  return { shift: (1 - enter) - leave, opacity: enter * (1 - leave) };
}

/** Leave a pause between turning overhead and lifting off the components. */
export function boardPose(progress: number) {
  return {
    opening: phase(progress, .025, .38),
    introExit: phase(progress, .025, .21),
    composition: phase(progress, .16, .39),
    camera: cameraView(progress),
    separation: phase(progress, .45, .97),
    reveal: phase(progress, .31, .5),
    routeOpacity: 1 - phase(progress, .53, .63),
  };
}

/** Trace a widening pulse, then fade it after the whole board has lit up. */
export function copperPulse(origin: Point, age: number, reduced: boolean) {
  if (reduced) return age < 1250 ? { origin, progress: 1, opacity: 1 } : null;
  const opacity = 1 - phase(age, 1400, 1960);
  return opacity > 0 ? { origin, progress: clamp(age / 1120), opacity } : null;
}
