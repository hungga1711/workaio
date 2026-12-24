import type { ViewBounds } from "./collab";
import type { SceneElement } from "./types";

/**
 * Pure geometry for two things the canvas shows over the drawing: someone else's view (follow) and comment pins.
 * Kept free of the editor package so it is unit-tested and usable from the header.
 */

/** The editor's own zoom limits. */
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 30;

/**
 * The scroll and zoom that show `bounds` (the part of the board the followed person sees) in a viewport of another
 * size: the whole of it, centred, as large as fits. Two screens of different shapes never show exactly the same
 * rectangle, so the follower sees at least everything the other person does.
 */
export function viewFor(bounds: ViewBounds, viewport: { width: number; height: number }): { scrollX: number; scrollY: number; zoom: number } | null {
  const [x1, y1, x2, y2] = bounds;
  const w = x2 - x1;
  const h = y2 - y1;
  if (![x1, y1, x2, y2].every(Number.isFinite) || w <= 0 || h <= 0 || viewport.width <= 0 || viewport.height <= 0) return null;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(viewport.width / w, viewport.height / h)));
  // The editor draws scene point p at (p + scroll) * zoom: the middle of `bounds` goes to the middle of the viewport.
  return { scrollX: viewport.width / 2 / zoom - (x1 + w / 2), scrollY: viewport.height / 2 / zoom - (y1 + h / 2), zoom };
}

/** Two views close enough that sending the second would move nobody's screen by a pixel. */
export function sameView(a: ViewBounds | null | undefined, b: ViewBounds): boolean {
  return !!a && a.every((v, i) => Math.abs(v - b[i]!) < 0.5);
}

/** A comment's pin as stored (the work module's `pin`). */
export interface Pin {
  elementId: string | null;
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Where a pin is now, in scene coordinates: on its element (corner + offset) while the scene has it, a deleted
 * element included (its tombstone keeps where it last was); else the point the server last stored.
 */
export function pinPoint(pin: Pin, byId: ReadonlyMap<string, Pick<SceneElement, "x" | "y">>): { x: number; y: number } {
  const el = pin.elementId ? byId.get(pin.elementId) : undefined;
  return el ? { x: el.x + pin.dx, y: el.y + pin.dy } : { x: pin.x, y: pin.y };
}

/**
 * The pin for a comment placed at a scene point: on the topmost element under it (a note's text counts as its note),
 * or on the empty canvas. Boxes are the elements' unrotated bounds, which is as exact as a pin needs.
 */
export function pinAt(elements: readonly SceneElement[], x: number, y: number): Pin {
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i]!;
    if (e.isDeleted || e.type === "frame" || e.type === "magicframe") continue;
    // Lines and arrows have boxes that are mostly empty space, and may have a negative width.
    const left = Math.min(e.x, e.x + e.width);
    const top = Math.min(e.y, e.y + e.height);
    if (x < left || y < top || x > left + Math.abs(e.width) || y > top + Math.abs(e.height)) continue;
    if (e.type === "arrow" || e.type === "line" || e.type === "freedraw") continue;
    const host = e.containerId ? elements.find((c) => c.id === e.containerId && !c.isDeleted) : undefined;
    const on = host ?? e;
    return { elementId: on.id, x, y, dx: x - on.x, dy: y - on.y };
  }
  return { elementId: null, x, y, dx: 0, dy: 0 };
}
