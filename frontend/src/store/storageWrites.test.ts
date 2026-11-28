// A full or blocked localStorage must never break the in-memory state
// change that triggered the write: pan/zoom, overlay edits, closing an
// image, saving prefs. Each persistent write goes through trySetItem.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../lib/api";
import { storeBatchRecipePresets } from "../lib/batchRecipePresets";
import { setCustomColormap } from "../lib/colormaps";
import { savePrefs, loadPrefs } from "../lib/prefs";
import { useViewer } from "./viewer";

vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  closeImage: vi.fn(() => Promise.resolve()),
}));

function meta(id: string): ImageMeta {
  return {
    id,
    name: `${id}.dm4`,
    kind: "image",
    shape: [10, 10],
    dtype: "float64",
    pixel_size: 1,
    pixel_unit: "nm",
    n_channels: null,
    energy_first: null,
    energy_last: null,
    energy_units: "",
    stage_tilt_deg: null,
    meta: {},
  } as ImageMeta;
}

describe("a failing localStorage.setItem", () => {
  beforeEach(() => {
    useViewer.setState(useViewer.getInitialState(), true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("still applies setView", () => {
    useViewer.getState().ingest([meta("a")]);
    const view = { zoom: 2, cx: 0.5, cy: 0.5 } as never;
    expect(() => useViewer.getState().setView("a", view)).not.toThrow();
    expect(useViewer.getState().views["a"]).toBe(view);
  });

  it("still applies setOverlay", () => {
    expect(() => useViewer.getState().setOverlay({} as never)).not.toThrow();
  });

  it("still closes an image", async () => {
    useViewer.getState().ingest([meta("a")]);
    await useViewer.getState().closeImage("a");
    expect(useViewer.getState().images["a"]).toBeUndefined();
  });

  it("savePrefs, preset storage and the custom colormap do not throw", () => {
    expect(() => savePrefs(loadPrefs())).not.toThrow();
    expect(() => storeBatchRecipePresets([])).not.toThrow();
    expect(() => setCustomColormap("#000, #fff")).not.toThrow();
  });
});
