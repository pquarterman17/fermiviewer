import { describe, expect, it } from "vitest";

import { clampSize, resizeBox } from "./toolWindowGeometry";

const vp = { width: 1000, height: 800 };
// CSS: max-width calc(100vw - 16px); max-height min(82vh, calc(100vh - 16px))
const CSS_MAX_W = 984;
const CSS_MAX_H = Math.min(0.82 * 800, 800 - 16); // 656

describe("tool window size caps match the CSS max sizes", () => {
  it("resizeBox south edge caps height at the CSS max, not the viewport room", () => {
    const out = resizeBox({ x: 10, y: 10, width: 400, height: 300 }, "s", 0, 5000, vp);
    expect(out.height).toBe(CSS_MAX_H);
  });

  it("resizeBox east edge caps width at vw-16", () => {
    const out = resizeBox({ x: 0, y: 10, width: 400, height: 300 }, "e", 5000, 0, vp);
    expect(out.width).toBe(CSS_MAX_W);
  });

  it("resizeBox north/west drags are capped too, so the opposite edge does not drift", () => {
    const n = resizeBox({ x: 10, y: 700, width: 400, height: 90 + 300 }, "n", 0, -5000, vp);
    expect(n.height).toBe(CSS_MAX_H);
    expect(n.y + n.height).toBe(700 + 390);
    const w = resizeBox({ x: 990, y: 10, width: 10 + 400, height: 300 }, "w", -5000, 0, vp);
    expect(w.width).toBe(CSS_MAX_W);
    expect(w.x + w.width).toBe(990 + 410);
  });

  it("clampSize caps an oversized stored size at the CSS max", () => {
    const out = clampSize({ width: 5000, height: 5000 }, { x: 0, y: 0 }, vp);
    expect(out).toEqual({ width: CSS_MAX_W, height: CSS_MAX_H });
  });
});
