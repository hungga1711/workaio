import { describe, expect, it } from "vitest";
import { pinAt, pinPoint, sameView, viewFor } from "./view";
import type { SceneElement } from "./types";

const el = (id: string, x: number, y: number, extra: Partial<SceneElement> = {}): SceneElement => ({
  id,
  type: "rectangle",
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  x,
  y,
  width: 100,
  height: 60,
  ...extra,
});

describe("following someone's view", () => {
  it("shows the whole of their view, centred, in a viewport of another shape", () => {
    // They see 1000×500 of the board at 100,200; this window is 800×800: the width decides the zoom.
    const v = viewFor([100, 200, 1100, 700], { width: 800, height: 800 })!;
    expect(v.zoom).toBeCloseTo(0.8);
    // The middle of their view (600, 450) lands in the middle of this window (400, 400).
    expect((600 + v.scrollX) * v.zoom).toBeCloseTo(400);
    expect((450 + v.scrollY) * v.zoom).toBeCloseTo(400);
    // Their corners are inside this window.
    expect((100 + v.scrollX) * v.zoom).toBeGreaterThanOrEqual(-0.001);
    expect((700 + v.scrollY) * v.zoom).toBeLessThanOrEqual(800.001);
  });

  it("keeps the zoom inside the editor's limits and refuses a view that is not one", () => {
    expect(viewFor([0, 0, 1, 1], { width: 1000, height: 1000 })!.zoom).toBe(30);
    expect(viewFor([0, 0, 1e6, 1e6], { width: 100, height: 100 })!.zoom).toBe(0.1);
    expect(viewFor([0, 0, 0, 10], { width: 100, height: 100 })).toBeNull();
    expect(viewFor([0, 0, Number.NaN, 10], { width: 100, height: 100 })).toBeNull();
    expect(viewFor([0, 0, 10, 10], { width: 0, height: 100 })).toBeNull();
  });

  it("knows a view that has not really moved", () => {
    expect(sameView([0, 0, 10, 10], [0.2, 0, 10, 10.4])).toBe(true);
    expect(sameView([0, 0, 10, 10], [1, 0, 10, 10])).toBe(false);
    expect(sameView(null, [0, 0, 10, 10])).toBe(false);
  });
});

describe("comment pins", () => {
  it("pins to the topmost shape under the point, a note's text to its note, else to the canvas", () => {
    const scene = [el("under", 0, 0, { width: 400, height: 400 }), el("note", 50, 50), el("note-text", 60, 70, { type: "text", containerId: "note", width: 40, height: 20 })];
    expect(pinAt(scene, 70, 80)).toEqual({ elementId: "note", x: 70, y: 80, dx: 20, dy: 30 });
    expect(pinAt(scene, 300, 300)).toEqual({ elementId: "under", x: 300, y: 300, dx: 300, dy: 300 });
    expect(pinAt(scene, 900, 900)).toEqual({ elementId: null, x: 900, y: 900, dx: 0, dy: 0 });
  });

  it("skips deleted shapes, frames and the empty boxes of lines", () => {
    const scene = [
      el("gone", 0, 0, { isDeleted: true }),
      el("frame", 0, 0, { type: "frame", width: 500, height: 500 }),
      el("arrow", 0, 0, { type: "arrow", width: 300, height: 300 }),
    ];
    expect(pinAt(scene, 10, 10).elementId).toBeNull();
  });

  it("follows its element, stays where a deleted element last was, and falls back to the stored point", () => {
    const pin = { elementId: "note", x: 70, y: 80, dx: 20, dy: 30 };
    const at = (els: SceneElement[]) => pinPoint(pin, new Map(els.map((e) => [e.id, e])));
    expect(at([el("note", 50, 50)])).toEqual({ x: 70, y: 80 });
    expect(at([el("note", 500, 900)])).toEqual({ x: 520, y: 930 });
    // Deleted: the tombstone still says where it was.
    expect(at([el("note", 640, 820, { isDeleted: true })])).toEqual({ x: 660, y: 850 });
    // Gone from the scene altogether: the point the server stored on the last save.
    expect(at([])).toEqual({ x: 70, y: 80 });
    expect(pinPoint({ elementId: null, x: 5, y: 6, dx: 0, dy: 0 }, new Map())).toEqual({ x: 5, y: 6 });
  });
});
