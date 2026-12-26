// What counts as unsaved work (lib/unsavedWork.ts), on the real store: each
// case does what a user does and asks whether a Save Project would now keep
// something the last save or open did not have.

import { beforeEach, describe, expect, it } from "vitest";

import type { ImageMeta } from "./api";
import { useViewer } from "../store/viewer";
import { hasUnsavedWork, markWorkSaved, resetSavedWork, workFingerprint } from "./unsavedWork";

const initial = useViewer.getState();

function meta(id: string): ImageMeta {
  return {
    id,
    name: `${id}.tif`,
    kind: "image",
    shape: [4, 4],
    dtype: "uint16",
    pixel_size: 0.5,
    pixel_unit: "nm",
    value_unit: "",
    n_channels: null,
    energy_first: null,
    energy_last: null,
    energy_units: "",
    stage_tilt_deg: null,
    content_rows: null,
    meta: {},
  };
}

const state = () => useViewer.getState();
const unsaved = () => hasUnsavedWork(state());
const save = () => markWorkSaved(workFingerprint(state()));

beforeEach(() => {
  useViewer.setState(initial, true);
  resetSavedWork();
});

describe("hasUnsavedWork", () => {
  it("is false with nothing open, saved or not", () => {
    expect(unsaved()).toBe(false);
    save();
    expect(unsaved()).toBe(false);
  });

  it("is true for images that were opened and never saved as a project", () => {
    state().ingest([meta("a")]);
    expect(unsaved()).toBe(true);
  });

  it("is false right after a save, and true again after a measurement", () => {
    state().ingest([meta("a")]);
    save();
    expect(unsaved()).toBe(false);
    const id = state().addMeasure("a", { kind: "distance", pts: [[0, 0], [3, 3]] } as never);
    expect(unsaved()).toBe(true);
    save();
    state().removeMeasure("a", id);
    expect(unsaved()).toBe(true);
  });

  it("is true when an image joins or leaves the session", () => {
    state().ingest([meta("a")]);
    save();
    state().ingest([meta("b")]);
    expect(unsaved()).toBe(true);
    save();
    useViewer.setState({ order: ["a"] });
    expect(unsaved()).toBe(true);
  });

  it("is true when an image's name or calibration changes", () => {
    state().ingest([meta("a")]);
    save();
    state().ingest([{ ...meta("a"), pixel_size: 0.25 }]);
    expect(unsaved()).toBe(true);
    save();
    state().ingest([{ ...meta("a"), pixel_size: 0.25, name: "renamed.tif" }]);
    expect(unsaved()).toBe(true);
  });

  it("is true when a sample is made, a ROI saved, a region drawn or a result recorded", () => {
    state().ingest([meta("a")]);
    for (const change of [
      { imageGroups: [{ id: "g1", name: "S1", imageIds: ["a"] }] },
      { savedRois: { a: [{ name: "r", rect: [0, 0, 2, 2] }] } },
      { regions: { schema: 1, classes: [], sets: [{ id: "s1", name: "Set", regions: [] }] } },
      { persistedResults: [{ id: "result-1", analysis: "x", created_at: "", status: "completed" }] },
    ]) {
      save();
      expect(unsaved()).toBe(false);
      useViewer.setState(change as never);
      expect(unsaved()).toBe(true);
    }
  });

  it("counts a project's unavailable placeholders as something to lose", () => {
    useViewer.setState({ unavailable: { gone: { id: "gone", name: "gone.tif", rel: null, source: null, size_bytes: null } } });
    expect(unsaved()).toBe(true);
    save();
    expect(unsaved()).toBe(false);
  });

  it("counts a placeholder that appears beside saved images as a change", () => {
    state().ingest([meta("a")]);
    save();
    useViewer.setState({ unavailable: { gone: { id: "gone", name: "gone.tif", rel: null, source: null, size_bytes: null } } });
    expect(unsaved()).toBe(true);
    useViewer.setState({ unavailable: {} });
    expect(unsaved()).toBe(false);
  });

  it("is not set off by looking around: active image, pan and zoom, selection", () => {
    state().ingest([meta("a"), meta("b")]);
    save();
    state().setActive("a");
    useViewer.setState({
      views: { a: { zoom: 3, panX: 10, panY: 10 } } as never,
      regionUi: { ...state().regionUi, selectedSetId: "s1" },
      sbsRows: 2,
    });
    expect(unsaved()).toBe(false);
  });

  it("is not set off by the display the app seeds on first view", () => {
    state().ingest([meta("a")]);
    save();
    // what Stage does when an image is first shown (auto contrast, DM window)
    state().setDisplay("a", { lo: 0.1, hi: 0.9 }, { silent: true });
    expect(unsaved()).toBe(false);
  });

  it("is set off by a display the user changed, until it is reverted", () => {
    state().ingest([meta("a")]);
    save();
    state().setDisplay("a", { cmap: "viridis" });
    expect(unsaved()).toBe(true);
    save();
    // a second tweak of the same control is folded into the same history step
    state().setDisplay("a", { cmap: "inferno" });
    expect(unsaved()).toBe(true);
    state().setDisplay("a", { cmap: "viridis" });
    expect(unsaved()).toBe(false);
    state().revertHistory("a", 0);
    expect(unsaved()).toBe(true); // differs from what was saved
  });

  it("a baseline is only ever what was marked: an edit during a save stays unsaved", () => {
    state().ingest([meta("a")]);
    const sent = workFingerprint(state());
    state().addMeasure("a", { kind: "distance", pts: [[0, 0], [3, 3]] } as never);
    markWorkSaved(sent); // the save answers after the edit
    expect(unsaved()).toBe(true);
  });
});
