import { describe, expect, it } from "vitest";

import type { Measure } from "../store/viewer";
import { liveMulti, visibleSelectedMeasures, type MeasureSelectionState } from "./measureSelection";

const m = (id: string): Measure => ({ id, kind: "distance", pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });
const base: MeasureSelectionState = {
  activeId: "a",
  measures: { a: [m("a1"), m("a2")], b: [m("b1")] },
  selectedMeasure: null,
  selectedMulti: [],
  compareSet: null,
  compareMode: "split",
};

describe("visibleSelectedMeasures", () => {
  it("is empty with nothing selected or no active image", () => {
    expect(visibleSelectedMeasures(base)).toEqual([]);
    expect(visibleSelectedMeasures({ ...base, activeId: null, selectedMeasure: "a1" })).toEqual([]);
  });

  it("prefers the marquee selection on the active image", () => {
    expect(
      visibleSelectedMeasures({ ...base, selectedMulti: ["a2", "a1"], selectedMeasure: "a1" }),
    ).toEqual(["a2", "a1"]);
  });

  it("drops marquee ids of another image and falls back to the single selection", () => {
    const s = { ...base, activeId: "b", selectedMulti: ["a1", "a2"] };
    expect(visibleSelectedMeasures(s)).toEqual([]);
    expect(visibleSelectedMeasures({ ...s, selectedMeasure: "b1" })).toEqual(["b1"]);
    expect(visibleSelectedMeasures({ ...s, selectedMeasure: "a1" })).toEqual([]);
  });

  it("is empty while an overlay compare view replaces the stage", () => {
    for (const compareMode of ["split", "flicker", "subtract"] as const) {
      expect(
        visibleSelectedMeasures({
          ...base,
          compareSet: ["a", "b"],
          compareMode,
          selectedMulti: ["a1"],
          selectedMeasure: "a2",
        }),
      ).toEqual([]);
    }
  });

  it("in side-by-side, prefers what is selected on the active image", () => {
    const s = { ...base, compareSet: ["a", "b"], compareMode: "sidebyside" as const };
    // a marquee left elsewhere does not hide the measure selected here
    expect(
      visibleSelectedMeasures({ ...s, selectedMeasure: "a1", selectedMulti: ["b1"] }),
    ).toEqual(["a1"]);
    expect(
      visibleSelectedMeasures({ ...s, selectedMulti: ["a2", "b1"], selectedMeasure: "a1" }),
    ).toEqual(["a2"]);
  });

  it("in side-by-side, a selection only on another pane is returned unfiltered", () => {
    const s = { ...base, compareSet: ["a", "b"], compareMode: "sidebyside" as const };
    expect(visibleSelectedMeasures({ ...s, selectedMeasure: "b1" })).toEqual(["b1"]);
    expect(visibleSelectedMeasures({ ...s, selectedMulti: ["b1"] })).toEqual(["b1"]);
  });
});

describe("liveMulti", () => {
  it("keeps only ids present in the list", () => {
    expect(liveMulti(["a1", "x"], [m("a1")])).toEqual(["a1"]);
    expect(liveMulti([], [m("a1")])).toEqual([]);
  });
});
