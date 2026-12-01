/**
 * Turn a scroll fraction (0 at the top of the story, 1 at the end) into the board's pose: the
 * camera angle, how far the components lift off, which chapter is showing, the turn a drag adds,
 * and the copper pulse a click starts. Pure functions, so the numbers can be read and tested
 * without WebGL.
 */

import { boardChapters } from "./board-chapters";

/** A point in normalised coordinates, each 0 to 1. */
export type BoardPoint = [number, number];

/** Camera stops: between ``from`` and ``to`` the view eases from the previous stop into this one. */
const views = [
  { from: 0, to: 0, tilt: -.92, spin: .23, yaw: .12, pan: 0 },
  { from: .025, to: .43, tilt: -.16, spin: -.26, yaw: .31, pan: -1 },
  { from: .46, to: .56, tilt: -.52, spin: .27, yaw: -.22, pan: 1 },
  { from: .62, to: .72, tilt: -.25, spin: -.20, yaw: .27, pan: -1 },
  { from: .77, to: .87, tilt: -.48, spin: .22, yaw: -.20, pan: 1 },
];

/**
 * The fastest the story may move, in scroll fractions per second. A trackpad flick can cross the
 * whole story in a fraction of a second; the board then plays at this pace and catches up a moment
 * later. The story is about 2.2 screens of scroll, so this is roughly 2,000 px/s on a 900 px tall
 * window: above a deliberate scroll, which is followed as before, and below a flick. Lower, and
 * ordinary scrolling lags too; scrolling down, the board then leaves the screen before it catches up.
 */
export const storySpeed = 1;

/** The turn a drag adds to the camera, in radians: yaw (left and right), then tilt (up and down). */
export type BoardTurn = [number, number];

/** Radians a drag turns the board per pixel of pointer travel. */
export const turnPerPixel = .009;

/** Keep a value in the 0 to 1 range the renderer works in. */
export function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Add a pointer movement in pixels to a turn; the board turns freely on both axes. */
export function turnBy(turn: BoardTurn, dx: number, dy: number): BoardTurn {
  return [turn[0] + dx * turnPerPixel, turn[1] + dy * turnPerPixel];
}

/** A camera view with the reader's drag turn added. */
export function turnedView<View extends { tilt: number; yaw: number }>(view: View, [yaw, tilt]: BoardTurn): View {
  return { ...view, tilt: view.tilt + tilt, yaw: view.yaw + yaw };
}

/** 0 before ``start``, 1 after ``end``, and an ease-in-out curve between them. */
function smoothStep(value: number, start: number, end: number): number {
  const progress = clampUnit((value - start) / (end - start));
  return progress * progress * (3 - 2 * progress);
}

/** The chapter showing at this scroll fraction, or null for the introduction before the first. */
export function boardChapter(progress: number) {
  return boardChapters.findLast((chapter) => progress >= chapter.start) ?? null;
}

/** Interpolate the camera angles and screen position with the same scroll fraction. */
function cameraView(progress: number) {
  const index = views.findIndex((view) => view.to >= progress);
  if (index <= 0) return views[index === 0 ? 0 : views.length - 1];
  const before = views[index - 1];
  const after = views[index];
  const weight = smoothStep(progress, after.from, after.to);
  return {
    tilt: before.tilt + (after.tilt - before.tilt) * weight,
    spin: before.spin + (after.spin - before.spin) * weight,
    yaw: before.yaw + (after.yaw - before.yaw) * weight,
    pan: before.pan + (after.pan - before.pan) * weight,
  };
}

/** How brightly a chapter's component is highlighted, fading in and out around its scroll stop. */
export function chapterOpacity(progress: number, index: number): number {
  const { start } = boardChapters[index];
  const next = boardChapters[index + 1]?.start ?? 1.04;
  return smoothStep(progress, start - .028, start + .028) * (1 - smoothStep(progress, next - .028, next + .028));
}

/** The scroll fraction where a chapter's text has fully risen into place; the page's scroll stop for it. */
export function chapterSettled(start: number): number {
  return start + .02;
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
  const enter = smoothStep(progress, start - .06, chapterSettled(start));
  const leave = smoothStep(progress, next - .06, chapterSettled(next));
  return { shift: (1 - enter) - leave, opacity: enter * (1 - leave) };
}

/**
 * The whole pose at one scroll fraction. The board turns overhead first, pauses, then the
 * components lift off; each value runs 0 to 1 over its own stretch of the scroll.
 */
export function boardPose(progress: number) {
  return {
    /** The board moving from its poster position into the scroll story. */
    opening: smoothStep(progress, .025, .38),
    /** The intro text leaving. */
    introExit: smoothStep(progress, .025, .21),
    /** The board moving from the page's centre to beside the chapter text. */
    composition: smoothStep(progress, .16, .39),
    camera: cameraView(progress),
    /** How far the components lift off the board. */
    separation: smoothStep(progress, .45, .97),
    /** How much of the lit route is drawn. */
    reveal: smoothStep(progress, .31, .5),
    routeOpacity: 1 - smoothStep(progress, .53, .63),
  };
}

/**
 * The copper pulse ``age`` milliseconds after a click at ``origin``: a ring that widens across
 * the board, then fades once it has covered it. Null once it has gone. With reduced motion the
 * whole board lights at once and stays lit briefly.
 */
export function copperPulse(origin: BoardPoint, age: number, reduced: boolean) {
  if (reduced) return age < 1250 ? { origin, progress: 1, opacity: 1 } : null;
  const opacity = 1 - smoothStep(age, 1400, 1960);
  return opacity > 0 ? { origin, progress: clampUnit(age / 1120), opacity } : null;
}
