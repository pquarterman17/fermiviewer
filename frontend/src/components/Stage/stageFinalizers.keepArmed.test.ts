// "Keep tool armed after use" (G1): off by default, one-shot as before; on,
// a completed capture leaves the tool armed. Cancel/failure paths still disarm.

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULTS, savePrefs } from "../../lib/prefs";
import { makeFinalizeBoxProfile, makeFinalizeMeasure, type FinalizerCtx } from "./stageFinalizers";

vi.mock("../../lib/api", () => ({
  measureProfile: vi.fn(() => new Promise(() => {})),
  measurePolyline: vi.fn(() => new Promise(() => {})),
  measureRoi: vi.fn(() => new Promise(() => {})),
}));

function ctx(): FinalizerCtx {
  return {
    activeId: "a",
    imgSize: { w: 100, h: 100 },
    setCaptureMode: vi.fn(),
    addMeasure: vi.fn(() => "m1"),
    setProfile: vi.fn(),
    setStatus: vi.fn(),
    setRoiStats: vi.fn(),
  };
}
const pts = [{ x: 1, y: 1 }, { x: 40, y: 40 }];

beforeEach(() => localStorage.clear());

describe("keep tool armed after use", () => {
  it("defaults off and disarms after a measure", () => {
    expect(DEFAULTS.keepToolArmed).toBe(false);
    const c = ctx();
    makeFinalizeMeasure(c)("distance", pts);
    expect(c.addMeasure).toHaveBeenCalled();
    expect(c.setCaptureMode).toHaveBeenCalledWith("none");
  });

  it("stays armed after a measure when the pref is on", () => {
    savePrefs({ ...DEFAULTS, keepToolArmed: true });
    const c = ctx();
    makeFinalizeMeasure(c)("distance", pts);
    expect(c.addMeasure).toHaveBeenCalled();
    expect(c.setCaptureMode).not.toHaveBeenCalled();
  });

  it("stays armed after a box profile when the pref is on", () => {
    savePrefs({ ...DEFAULTS, keepToolArmed: true });
    const c = ctx();
    makeFinalizeBoxProfile(c)(pts[0], pts[1]);
    expect(c.addMeasure).toHaveBeenCalled();
    expect(c.setCaptureMode).not.toHaveBeenCalled();
  });

  it("still disarms when nothing was captured (no active image)", () => {
    savePrefs({ ...DEFAULTS, keepToolArmed: true });
    const c = { ...ctx(), activeId: null };
    makeFinalizeBoxProfile(c)(pts[0], pts[1]);
    expect(c.setCaptureMode).toHaveBeenCalledWith("none");
  });
});
