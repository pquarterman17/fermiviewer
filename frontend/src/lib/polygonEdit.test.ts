import { describe, expect, it } from "vitest";

import {
  clampShift,
  insertMidpoint,
  nudgeVertex,
  polygonKey,
  removeVertexAt,
  stepSelection,
  translatePoints,
} from "./polygonEdit";

const IMG = { w: 100, h: 50 };
const SQ = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

describe("polygonEdit geometry", () => {
  it("clampShift stops the whole set at the image edge", () => {
    const [dx, dy] = clampShift(SQ, 0.5, -0.5);
    expect(dx).toBeCloseTo(0.2);
    expect(dy).toBeCloseTo(-0.2);
    expect(clampShift([], 1, 1)).toEqual([0, 0]);
  });
  it("translatePoints shifts every point", () => {
    expect(translatePoints(SQ, 0.1, 0)[0]).toEqual({ x: 0.30000000000000004, y: 0.2 });
  });
  it("nudgeVertex moves one point and clamps to [0, 1]", () => {
    const out = nudgeVertex(SQ, 1, 0.5, -0.5);
    expect(out[1]).toEqual({ x: 1, y: 0 });
    expect(out[0]).toBe(SQ[0]);
  });
  it("insertMidpoint adds the edge midpoint, wrapping on the closing edge", () => {
    expect(insertMidpoint(SQ, 0)[1]).toEqual({ x: 0.5, y: 0.2 });
    const wrap = insertMidpoint(SQ, 3);
    expect(wrap).toHaveLength(5);
    expect(wrap[4]).toEqual({ x: 0.2, y: 0.5 });
  });
  it("removeVertexAt keeps at least three vertices", () => {
    expect(removeVertexAt(SQ, 0)).toHaveLength(3);
    expect(removeVertexAt(SQ.slice(0, 3), 0)).toBeNull();
  });
  it("stepSelection cycles through none", () => {
    expect(stepSelection(-1, 4, true)).toBe(0);
    expect(stepSelection(3, 4, true)).toBe(-1);
    expect(stepSelection(-1, 4, false)).toBe(3);
    expect(stepSelection(0, 4, false)).toBe(-1);
  });
});

describe("polygonKey", () => {
  it("moves the whole polygon by one IMAGE pixel per press, ten with Shift", () => {
    const r = polygonKey({ key: "ArrowRight" }, { pts: SQ }, -1, IMG)!;
    expect(r.pts![0].x).toBeCloseTo(0.21);
    expect(r.pts![0].y).toBeCloseTo(0.2);
    const s = polygonKey({ key: "ArrowDown", shiftKey: true }, { pts: SQ }, -1, IMG)!;
    expect(s.pts![0].y).toBeCloseTo(0.2 + 10 / 50);
  });
  it("ArrowUp decreases y (image axes)", () => {
    const r = polygonKey({ key: "ArrowUp" }, { pts: SQ }, -1, IMG)!;
    expect(r.pts![0].y).toBeCloseTo(0.2 - 1 / 50);
  });
  it("is clamped at the image edge without squeezing the shape", () => {
    const edge = SQ.map((p) => ({ x: p.x + 0.195, y: p.y }));
    const r = polygonKey({ key: "ArrowRight", shiftKey: true }, { pts: edge }, -1, IMG)!;
    expect(Math.max(...r.pts!.map((p) => p.x))).toBeCloseTo(1);
    expect(r.pts![1].x - r.pts![0].x).toBeCloseTo(0.6);
  });
  it("moves holes with the polygon and clamps against them too", () => {
    const hole = [{ x: 0.9, y: 0.5 }, { x: 0.95, y: 0.5 }, { x: 0.95, y: 0.6 }];
    const r = polygonKey({ key: "ArrowRight", shiftKey: true }, { pts: SQ, holes: [hole] }, -1, IMG)!;
    expect(r.holes![0][1].x).toBeCloseTo(1);
    expect(r.pts![0].x).toBeCloseTo(0.25);
  });
  it("moves only the selected vertex when one is selected", () => {
    const r = polygonKey({ key: "ArrowUp" }, { pts: SQ }, 2, IMG)!;
    expect(r.pts![2].y).toBeCloseTo(0.8 - 1 / 50);
    expect(r.pts![0]).toEqual(SQ[0]);
    expect(r.holes).toBeUndefined();
  });
  it("[ and ] step the selection and say so", () => {
    expect(polygonKey({ key: "]" }, { pts: SQ }, -1, IMG)).toMatchObject({
      selected: 0,
      status: expect.stringContaining("vertex 1 of 4"),
    });
    expect(polygonKey({ key: "[" }, { pts: SQ }, -1, IMG)!.selected).toBe(3);
  });
  it("I inserts after the selected vertex and selects the new one; refuses with none", () => {
    const r = polygonKey({ key: "I" }, { pts: SQ }, 0, IMG)!;
    expect(r.pts).toHaveLength(5);
    expect(r.selected).toBe(1);
    expect(polygonKey({ key: "i" }, { pts: SQ }, -1, IMG)).toMatchObject({ danger: true });
  });
  it("Delete removes the selected vertex; below three it refuses; none selected is not ours", () => {
    const r = polygonKey({ key: "Delete" }, { pts: SQ }, 1, IMG)!;
    expect(r.pts).toHaveLength(3);
    expect(r.selected).toBe(-1);
    const tri = polygonKey({ key: "Backspace" }, { pts: SQ.slice(0, 3) }, 1, IMG)!;
    expect(tri.pts).toBeUndefined();
    expect(tri.danger).toBe(true);
    expect(polygonKey({ key: "Delete" }, { pts: SQ }, -1, IMG)).toBeNull();
    expect(polygonKey({ key: "Delete", shiftKey: true }, { pts: SQ }, 1, IMG)).toBeNull();
  });
  it("ignores modified keys and unrelated keys", () => {
    expect(polygonKey({ key: "ArrowLeft", metaKey: true }, { pts: SQ }, -1, IMG)).toBeNull();
    expect(polygonKey({ key: "]", ctrlKey: true }, { pts: SQ }, -1, IMG)).toBeNull();
    expect(polygonKey({ key: "a" }, { pts: SQ }, -1, IMG)).toBeNull();
  });
});
