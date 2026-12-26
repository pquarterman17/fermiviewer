// viewer store — ingest seeding (#34 tilt), measures + undo wiring,
// per-image slices. Pure state tests: no network actions are called.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadWorkspaceNamed as apiLoadWorkspaceNamed,
  saveWorkspaceNamed as apiSaveWorkspaceNamed,
} from "../lib/api";
import type { ImageMeta } from "../lib/api";
import type { ImageGroup } from "../lib/groups";
import { regionRows } from "../lib/regionTable";
import { hasUnsavedWork, resetSavedWork } from "../lib/unsavedWork";
import { useBrowseScale } from "./browseScale";
import { useAfmForce } from "./afmForce";
import type { Measure } from "./viewerTypes";
import { useViewer } from "./viewer";

// closeImage awaits a network DELETE — stub it so the cleanup logic runs
// without a server. The named-workspace actions also hit the network, so
// stub them too (every other store action exercised here is pure state).
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    closeImage: vi.fn(() => Promise.resolve()),
    saveWorkspaceNamed: vi.fn((name: string) =>
      Promise.resolve({
        slug: name.toLowerCase().replace(/\s+/g, "-"),
        name,
        n_images: 1,
      }),
    ),
    loadWorkspaceNamed: vi.fn((slug: string) =>
      Promise.resolve({
        images: [
          {
            id: "x",
            name: "x.dm4",
            kind: "image",
            shape: [4, 4],
            dtype: "float64",
            pixel_size: 0.5,
            pixel_unit: "nm",
            n_channels: null,
            energy_first: null,
            energy_last: null,
            energy_units: "",
            stage_tilt_deg: null,
            meta: {},
          },
        ],
        client_state: { order: ["x"], activeId: "x" },
        name: slug === "study" ? "Study" : slug,
        // a workspace is a `.fvp` since plan #32, so its load response carries
        // the project's identity and any placeholders alongside the images
        unavailable: [],
        results: [],
        project: {
          path: `/cfg/workspaces/${slug}.fvp`,
          name: slug === "study" ? "Study" : slug,
          payload_mode: "light" as const,
          loaded_payload_mode: "light" as const,
          data_root_hint: null,
          primary_param: null,
          n_unavailable: 0,
          n_results: 0,
        },
      }),
    ),
  };
});

// snapshot at import time = pristine state incl. actions; setState
// with replace=true restores it between tests
const initialState = useViewer.getState();

function meta(id: string, extra: Partial<ImageMeta> = {}): ImageMeta {
  return {
    id,
    name: `${id}.dm4`,
    kind: "image",
    shape: [96, 128],
    dtype: "float64",
    pixel_size: 0.5,
    pixel_unit: "nm",
    n_channels: null,
    energy_first: null,
    energy_last: null,
    energy_units: "",
    stage_tilt_deg: null,
    meta: {},
    ...extra,
  } as ImageMeta;
}

beforeEach(() => {
  useViewer.setState(initialState, true);
  useBrowseScale.setState({ locked: false, scale: null });
  useAfmForce.getState().reset();
  localStorage.clear();
});

/** The project fields every /workspaces/load response carries (a workspace IS
 *  a `.fvp` since plan #32). Spread into the mocks below so they stay whole
 *  responses rather than partial ones the real endpoint never sends. */
const LOADED_PROJECT = {
  unavailable: [],
  results: [],
  regions: { schema: 1 as const, classes: [], sets: [] },
  project: {
    path: "/cfg/workspaces/saved.fvp",
    name: "Saved",
    payload_mode: "light",
    loaded_payload_mode: "light",
    data_root_hint: null,
    primary_param: null,
    n_unavailable: 0,
    n_results: 0,
    n_region_sets: 0,
  },
} satisfies Pick<
  Awaited<ReturnType<typeof apiLoadWorkspaceNamed>>,
  "unavailable" | "results" | "regions" | "project"
>;

// measureSeq/groupSeq are module-level counters, not part of the Zustand
// state that beforeEach resets — this suite MUST run before any other test
// calls addMeasure/createGroup, or the asserted "m10"/"g4" ids below will be
// off by however much those other tests already bumped the counters.
describe("id counter reseed on restore (dup-id fix)", () => {
  it("bumps measureSeq/groupSeq past restored ids so new mints don't collide", async () => {
    const images: ImageMeta[] = [meta("a")];
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...LOADED_PROJECT,
      images,
      name: "Saved",
      client_state: {
        order: ["a"],
        activeId: "a",
        measures: {
          a: [
            {
              id: "m9",
              kind: "distance",
              pts: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
              ],
            },
          ],
        },
        imageGroups: [{ id: "g3", name: "G", ids: ["a"] }],
      },
    });

    await useViewer.getState().loadWorkspaceNamed("saved");

    const newMeasureId = useViewer.getState().addMeasure("a", {
      kind: "distance",
      pts: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
    });
    expect(newMeasureId).toBe("m10");

    useViewer.getState().createGroup(["a"]);
    expect(useViewer.getState().imageGroups.some((g) => g.id === "g4")).toBe(
      true,
    );
  });
});

describe("ingest", () => {
  it("adds images, preserves order, activates the last", () => {
    useViewer.getState().ingest([meta("a"), meta("b")]);
    const s = useViewer.getState();
    expect(s.order).toEqual(["a", "b"]);
    expect(s.activeId).toBe("b");
    expect(s.images["a"].name).toBe("a.dm4");
  });

  it("drops FourD-flagged entries from a mixed open-result instead of crashing, even when malformed", () => {
    // a real 4D-STEM open result carries no `shape`/`kind`/`dtype` at all
    // (see lib/api/core.ts's FourDMeta doc comment) — ingestImages must
    // never try to treat one as an ImageMeta, whether or not the rest of
    // its FourD-specific fields (scan_axes etc.) are even present.
    const malformedFourD = { id: "d1", name: "d1.mib", is_fourd: true } as unknown as ImageMeta;
    useViewer.getState().ingest([meta("a"), malformedFourD]);
    const s = useViewer.getState();
    expect(s.order).toEqual(["a"]);
    expect(s.images["d1"]).toBeUndefined();
    expect(s.activeId).toBe("a");
  });

  it("re-ingesting an id updates meta without duplicating order", () => {
    const { ingest } = useViewer.getState();
    ingest([meta("a")]);
    ingest([meta("a", { name: "renamed.dm4" })]);
    const s = useViewer.getState();
    expect(s.order).toEqual(["a"]);
    expect(s.images["a"].name).toBe("renamed.dm4");
  });

  it("#34: seeds tilt hint from stage_tilt_deg — angle stays 0 (off)", () => {
    useViewer.getState().ingest([
      meta("tilted", { stage_tilt_deg: 52.3 }),
      meta("flat"),
    ]);
    const s = useViewer.getState();
    expect(s.tilts["tilted"]).toEqual({
      angle: 0, // NEVER auto-applied
      seedAngle: 52.3,
      axis: "Y",
      geometry: "cross-section",
    });
    expect(s.tilts["flat"]).toBeUndefined();
  });

  it("#34: re-ingest does not clobber a user-set tilt", () => {
    const { ingest, setTilt } = useViewer.getState();
    ingest([meta("a", { stage_tilt_deg: 52.3 })]);
    setTilt("a", { angle: 52.3, axis: "X", geometry: "surface" });
    ingest([meta("a", { stage_tilt_deg: 52.3 })]);
    expect(useViewer.getState().tilts["a"].angle).toBe(52.3);
    expect(useViewer.getState().tilts["a"].axis).toBe("X");
  });
});

describe("specnav pixel (#10 main-stage spectrum navigation)", () => {
  it("defaults null; setSpecnavPixel stores a [row, col]", () => {
    expect(useViewer.getState().specnavPixel).toBeNull();
    useViewer.getState().setSpecnavPixel([7, 12]);
    expect(useViewer.getState().specnavPixel).toEqual([7, 12]);
  });

  it("entering specnav keeps the pixel; leaving specnav clears it", () => {
    const s = useViewer.getState();
    s.setSpecnavPixel([3, 4]);
    s.setCaptureMode("specnav"); // entering must not wipe a fresh pick
    expect(useViewer.getState().specnavPixel).toEqual([3, 4]);
    s.setCaptureMode("none"); // leaving clears the stale marker
    expect(useViewer.getState().specnavPixel).toBeNull();
  });
});

describe("fourdNavPixel (#14 main-Stage 4D-STEM probe picking)", () => {
  it("defaults null; setFourdNavPixel stores a [row, col]", () => {
    expect(useViewer.getState().fourdNavPixel).toBeNull();
    useViewer.getState().setFourdNavPixel([7, 12]);
    expect(useViewer.getState().fourdNavPixel).toEqual([7, 12]);
  });

  it("entering fourdnav keeps the pixel; leaving fourdnav clears it", () => {
    const s = useViewer.getState();
    s.setFourdNavPixel([3, 4]);
    s.setCaptureMode("fourdnav"); // entering must not wipe a fresh pick
    expect(useViewer.getState().fourdNavPixel).toEqual([3, 4]);
    s.setCaptureMode("none"); // leaving clears the stale marker
    expect(useViewer.getState().fourdNavPixel).toBeNull();
  });

  it("specnav and fourdnav pixels don't clobber each other across a mode switch", () => {
    const s = useViewer.getState();
    s.setSpecnavPixel([1, 1]);
    s.setCaptureMode("specnav");
    s.setFourdNavPixel([2, 2]);
    // switching TO fourdnav clears the now-stale specnav pixel, but the
    // fourdnav pixel just set survives the same setCaptureMode call
    s.setCaptureMode("fourdnav");
    expect(useViewer.getState().specnavPixel).toBeNull();
    expect(useViewer.getState().fourdNavPixel).toEqual([2, 2]);

    // and the reverse: switching back to specnav clears fourdnav
    s.setSpecnavPixel([5, 5]);
    s.setCaptureMode("specnav");
    expect(useViewer.getState().fourdNavPixel).toBeNull();
    expect(useViewer.getState().specnavPixel).toEqual([5, 5]);
  });
});

describe("derivedTick lineage signal (#7 Live FFT)", () => {
  it("starts at 0 and bumps once per ingestDerived, not on plain ingest", () => {
    expect(useViewer.getState().derivedTick).toBe(0);
    useViewer.getState().ingest([meta("a")]); // plain open → no bump
    expect(useViewer.getState().derivedTick).toBe(0);
    useViewer
      .getState()
      .ingestDerived([meta("d1", { meta: { derived_from: "a" } })]);
    expect(useViewer.getState().derivedTick).toBe(1);
    useViewer
      .getState()
      .ingestDerived([meta("d2", { meta: { derived_from: "a" } })]);
    expect(useViewer.getState().derivedTick).toBe(2);
  });
});

describe("setTilt", () => {
  it("sets and clears the per-image entry", () => {
    const { setTilt } = useViewer.getState();
    setTilt("img", { angle: 30, axis: "Y", geometry: "cross-section" });
    expect(useViewer.getState().tilts["img"].angle).toBe(30);
    setTilt("img", null);
    expect(useViewer.getState().tilts["img"]).toBeUndefined();
  });
});

describe("measures + undo", () => {
  it("addMeasure selects it and pushes one undo entry", () => {
    const { addMeasure } = useViewer.getState();
    const id = addMeasure("img", {
      kind: "distance",
      pts: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
    });
    const s = useViewer.getState();
    expect(s.measures["img"]).toHaveLength(1);
    expect(s.selectedMeasure).toBe(id);
    expect(s.undoStack.at(-1)).toMatchObject({ t: "measure-add" });
    expect(s.redoStack).toEqual([]);
  });

  it("undo removes the measure; redo restores it", () => {
    const { addMeasure } = useViewer.getState();
    addMeasure("img", {
      kind: "distance",
      pts: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
    });
    useViewer.getState().undo();
    expect(useViewer.getState().measures["img"] ?? []).toHaveLength(0);
    useViewer.getState().redo();
    expect(useViewer.getState().measures["img"]).toHaveLength(1);
  });

  it("updateMeasure replaces pts; removeMeasure drops it and deselects", () => {
    const { addMeasure, updateMeasure, removeMeasure } = useViewer.getState();
    const id = addMeasure("img", {
      kind: "distance",
      pts: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
    });
    updateMeasure("img", id, [
      { x: 0.2, y: 0.2 },
      { x: 0.8, y: 0.8 },
    ]);
    expect(useViewer.getState().measures["img"][0].pts[0].x).toBe(0.2);
    removeMeasure("img", id);
    expect(useViewer.getState().measures["img"]).toHaveLength(0);
    expect(useViewer.getState().selectedMeasure).toBeNull();
  });
});

describe("draw a hole (plan item 4)", () => {
  // 100x100 image; outer ring fills it, ring2 is a 20x20 square in the
  // centre — the exact known-answer shape used in lib/regionTable.test.ts
  // (100x100 - 20x20 = 9600 px^2), but exercised end-to-end THROUGH the
  // store's addHole/removeHole/undo/redo rather than the pure helper
  // directly, so a regression in the wiring (not just the math) fails
  // this test.
  const IMG = { shape: [100, 100], pixel_size: null, pixel_unit: "px" };
  const OUTER: Measure["pts"] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const INNER: Measure["pts"] = [
    { x: 0.4, y: 0.4 },
    { x: 0.6, y: 0.4 },
    { x: 0.6, y: 0.6 },
    { x: 0.4, y: 0.6 },
  ];

  it("addHole moves the ring into the host's holes and nets the reported area", () => {
    const { addMeasure, addHole } = useViewer.getState();
    const hostId = addMeasure("img", { kind: "polygon", pts: OUTER });
    const ringId = addMeasure("img", { kind: "polygon", pts: INNER });
    expect(regionRows(useViewer.getState().measures["img"], IMG)[0].areaPx2).toBeCloseTo(
      10000,
      6,
    );

    addHole("img", hostId, ringId);

    const measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(1); // the ring is no longer a separate top-level measure
    expect(measures[0].id).toBe(hostId);
    expect(measures[0].holes).toEqual([INNER]);
    const rows = regionRows(measures, IMG);
    expect(rows).toHaveLength(1);
    expect(rows[0].areaPx2).toBeCloseTo(10000 - 400, 6); // known-answer net area
    expect(rows[0].holeCount).toBe(1);
  });

  it("undo restores the ring as its own measure and the gross area; redo re-nets it", () => {
    const { addMeasure, addHole, undo, redo } = useViewer.getState();
    const hostId = addMeasure("img", { kind: "polygon", pts: OUTER });
    const ringId = addMeasure("img", { kind: "polygon", pts: INNER });
    addHole("img", hostId, ringId);

    undo();
    let measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(2);
    expect(measures.find((m) => m.id === ringId)).toBeTruthy();
    expect(regionRows(measures, IMG).reduce((s, r) => s + r.areaPx2, 0)).toBeCloseTo(
      10000 + 400,
      6,
    ); // gross: outer (10000) + the ring counted on its own (400)

    redo();
    measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(1);
    expect(regionRows(measures, IMG)[0].areaPx2).toBeCloseTo(10000 - 400, 6);
  });

  it("removeHole detaches the hole back into its own top-level measure with a fresh id", () => {
    const { addMeasure, addHole, removeHole } = useViewer.getState();
    const hostId = addMeasure("img", { kind: "polygon", pts: OUTER });
    const ringId = addMeasure("img", { kind: "polygon", pts: INNER });
    addHole("img", hostId, ringId);

    removeHole("img", hostId, 0);

    const measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(2);
    const host = measures.find((m) => m.id === hostId)!;
    expect(host.holes ?? []).toHaveLength(0);
    const restored = measures.find((m) => m.id !== hostId)!;
    expect(restored.id).not.toBe(ringId); // a hole carries no id — this is a fresh measure
    expect(restored.pts).toEqual(INNER);
    expect(regionRows(measures, IMG).reduce((s, r) => s + r.areaPx2, 0)).toBeCloseTo(
      10000 + 400,
      6,
    );
  });

  it("undo of removeHole puts the ring back as a hole", () => {
    const { addMeasure, addHole, removeHole, undo } = useViewer.getState();
    const hostId = addMeasure("img", { kind: "polygon", pts: OUTER });
    const ringId = addMeasure("img", { kind: "polygon", pts: INNER });
    addHole("img", hostId, ringId);
    removeHole("img", hostId, 0);

    undo();

    const measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(1);
    expect(measures[0].holes).toEqual([INNER]);
    expect(regionRows(measures, IMG)[0].areaPx2).toBeCloseTo(10000 - 400, 6);
  });

  it("addHole is a no-op when the ring doesn't exist, the host doesn't exist, or the ring isn't an area kind", () => {
    // addHole itself only checks existence + kind — WHICH host a ring
    // should attach to (including "none, nothing contains it") is decided
    // upstream by pointerDecisions.ts findHoleHost, exercised against this
    // exact geometry in pointerDecisions.test.ts and end-to-end through
    // the context menu in MeasureCtxMenu.test.tsx.
    const { addMeasure, addHole } = useViewer.getState();
    const hostId = addMeasure("img", { kind: "polygon", pts: OUTER });
    const lineId = addMeasure("img", {
      kind: "distance",
      pts: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }],
    });
    addHole("img", hostId, "nonexistent-id");
    addHole("img", "nonexistent-host", lineId);
    addHole("img", hostId, lineId); // wrong kind (distance, not polygon/lasso)
    const measures = useViewer.getState().measures["img"];
    expect(measures).toHaveLength(2); // unchanged
    expect(measures.find((m) => m.id === hostId)?.holes ?? []).toHaveLength(0);
  });
});

describe("overlay style", () => {
  it('default endSymbol is "bar" (user request 2026-06-09)', () => {
    expect(useViewer.getState().overlay.endSymbol).toBe("bar");
  });

  it("setOverlay merges and persists to fv_overlay (incl. #42 endSymbol)", () => {
    useViewer.getState().setOverlay({ endSymbol: "circle" });
    expect(useViewer.getState().overlay.endSymbol).toBe("circle");
    const stored = JSON.parse(localStorage.getItem("fv_overlay") ?? "{}") as {
      endSymbol?: string;
    };
    expect(stored.endSymbol).toBe("circle");
  });
});

describe("theming — accent scheme + density", () => {
  it("defaults to the violet scheme at regular density", () => {
    expect(useViewer.getState().accent).toBe("violet");
    expect(useViewer.getState().density).toBe("regular");
  });

  it("setAccent applies data-accent, persists to fv_prefs, updates state", () => {
    useViewer.getState().setAccent("teal");
    expect(useViewer.getState().accent).toBe("teal");
    expect(document.documentElement.getAttribute("data-accent")).toBe("teal");
    const p = JSON.parse(localStorage.getItem("fv_prefs") ?? "{}") as {
      accent?: string;
    };
    expect(p.accent).toBe("teal");
  });

  it("setDensity applies data-density, persists, updates state", () => {
    useViewer.getState().setDensity("compact");
    expect(useViewer.getState().density).toBe("compact");
    expect(document.documentElement.getAttribute("data-density")).toBe(
      "compact",
    );
    const p = JSON.parse(localStorage.getItem("fv_prefs") ?? "{}") as {
      density?: string;
    };
    expect(p.density).toBe("compact");
  });
});

describe("named workspaces (WS4b)", () => {
  it("currentWorkspace defaults to null (an unsaved session)", () => {
    expect(useViewer.getState().currentWorkspace).toBeNull();
  });

  it("saveWorkspaceNamed records the named workspace + status", async () => {
    useViewer.getState().ingest([meta("a")]);
    await useViewer.getState().saveWorkspaceNamed("My Study");
    const s = useViewer.getState();
    expect(s.currentWorkspace).toEqual({ slug: "my-study", name: "My Study" });
    expect(s.status).toContain("My Study");
  });

  it("saving or loading a named workspace leaves no unsaved work", async () => {
    resetSavedWork();
    useViewer.getState().ingest([meta("a")]);
    expect(hasUnsavedWork(useViewer.getState())).toBe(true);
    await useViewer.getState().saveWorkspaceNamed("My Study");
    expect(hasUnsavedWork(useViewer.getState())).toBe(false);
    useViewer.getState().ingest([meta("b")]);
    expect(hasUnsavedWork(useViewer.getState())).toBe(true);
    await useViewer.getState().loadWorkspaceNamed("study");
    expect(hasUnsavedWork(useViewer.getState())).toBe(false);
  });

  it("loadWorkspaceNamed replaces the session and tags it", async () => {
    const s0 = useViewer.getState();
    s0.ingest([meta("old1"), meta("old2")]);
    useAfmForce.getState().adopt([{
      id: "force1", name: "old.001", is_force: true, parser: "nanoscope",
      n_curves: 1, grid: null, map_pitch_nm: null, spring_constant: null,
      invols: null, deflection_unit: "nm", z_source: "piezo",
    }]);
    s0.setView("old1", { z: 2, px: 0.5, py: 0.5 }); // pre-load per-image state
    await useViewer.getState().loadWorkspaceNamed("study");
    const s = useViewer.getState();
    expect(s.order).toEqual(["x"]); // old session replaced
    expect(s.activeId).toBe("x");
    expect(s.currentWorkspace).toEqual({ slug: "study", name: "Study" });
    expect(s.undoStack).toEqual([]); // a load is a fresh session
    expect(s.views["old1"]).toBeUndefined(); // stale per-image state cleared
    expect(useAfmForce.getState().files).toEqual([]); // session-only, absent from .fvp
  });

  // item 11: browseScale lives in its own store, so this named-workspace
  // call site needs the SAME restoreBrowseScale wiring openProject has.
  it("saveWorkspaceNamed includes the browse-scale lock", async () => {
    useBrowseScale.getState().enable(2);
    await useViewer.getState().saveWorkspaceNamed("My Study");
    // mocks in this file are never cleared between tests, so the LAST call
    // (not [0]) is the one this test just made
    expect(vi.mocked(apiSaveWorkspaceNamed).mock.lastCall?.[1].browseScale).toEqual({
      locked: true,
      scale: 2,
    });
  });

  it("loadWorkspaceNamed restores the browse-scale lock", async () => {
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...(await apiLoadWorkspaceNamed("study")),
      client_state: { order: ["x"], browseScale: { locked: true, scale: 4 } },
    });
    await useViewer.getState().loadWorkspaceNamed("study");
    expect(useBrowseScale.getState()).toMatchObject({ locked: true, scale: 4 });
  });

  it("a workspace saved before item 11 loads with the lock off", async () => {
    useBrowseScale.getState().enable(9);
    await useViewer.getState().loadWorkspaceNamed("study"); // default mock: no browseScale key
    expect(useBrowseScale.getState()).toMatchObject({ locked: false, scale: null });
  });
});

describe("edit history (WS4d)", () => {
  it("ingest seeds an Opened origin step at cursor 0", () => {
    useViewer.getState().ingest([meta("a")]);
    const s = useViewer.getState();
    expect(s.history["a"]).toHaveLength(1);
    expect(s.history["a"][0].label).toBe("Opened");
    expect(s.history["a"][0].field).toBe("open");
    expect(s.historyAt["a"]).toBe(0);
  });

  it("a derived image's origin step is labelled Derived", () => {
    useViewer
      .getState()
      .ingestDerived([meta("d", { meta: { derived_from: "a" } })]);
    expect(useViewer.getState().history["d"][0].label).toBe("Derived");
  });

  it("setDisplay logs a labelled step and advances the cursor", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.setDisplay("a", { cmap: "viridis" });
    const h = useViewer.getState().history["a"];
    expect(h).toHaveLength(2);
    expect(h[1].label).toBe("Colormap → viridis");
    expect(h[1].display.cmap).toBe("viridis");
    expect(useViewer.getState().historyAt["a"]).toBe(1);
  });

  it("coalesces consecutive same-control edits into one step", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.setDisplay("a", { gamma: 0.9 });
    s.setDisplay("a", { gamma: 0.8 });
    s.setDisplay("a", { gamma: 0.7 });
    const h = useViewer.getState().history["a"];
    expect(h).toHaveLength(2); // origin + one coalesced gamma step
    expect(h[1].label).toBe("Gamma 0.70");
    expect(h[1].display.gamma).toBe(0.7);
  });

  it("different controls append distinct steps (matches the design example)", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.setDisplay("a", { cmap: "viridis" });
    s.setDisplay("a", { lo: 0.02, hi: 0.98 }); // auto-window pair
    s.setDisplay("a", { gamma: 0.8 });
    expect(useViewer.getState().history["a"].map((x) => x.label)).toEqual([
      "Opened",
      "Colormap → viridis",
      "Auto contrast",
      "Gamma 0.80",
    ]);
  });

  it("a silent setDisplay folds into the current step (no new entry)", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.setDisplay("a", { lo: 0.1, hi: 0.9 }, { silent: true });
    const h = useViewer.getState().history["a"];
    expect(h).toHaveLength(1); // still just Opened
    expect(h[0].display.lo).toBe(0.1); // but its snapshot updated
    expect(useViewer.getState().display["a"].hi).toBe(0.9);
  });

  it("revertHistory scrubs display + cursor; a new edit truncates ahead", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.setDisplay("a", { cmap: "viridis" }); // step 1
    s.setDisplay("a", { gamma: 0.5 }); // step 2
    s.revertHistory("a", 1); // back to the colormap step
    expect(useViewer.getState().historyAt["a"]).toBe(1);
    expect(useViewer.getState().display["a"].gamma).toBe(1); // gamma undone
    expect(useViewer.getState().display["a"].cmap).toBe("viridis");
    // editing from here drops the now-ahead gamma step
    s.setDisplay("a", { invert: true });
    expect(useViewer.getState().history["a"].map((x) => x.label)).toEqual([
      "Opened",
      "Colormap → viridis",
      "Invert on",
    ]);
    expect(useViewer.getState().historyAt["a"]).toBe(2);
  });

  it("revertHistory(id, 0) resets all corrections to the Opened snapshot (WS5a)", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    // the load-time window seed folds into "Opened" — a reset must return to
    // the image as first shown, not to bare defaults
    s.setDisplay("a", { lo: 0.1, hi: 0.9 }, { silent: true });
    s.setDisplay("a", { cmap: "viridis" });
    s.setDisplay("a", { gamma: 0.5 });
    s.setDisplay("a", { invert: true });
    useViewer.getState().revertHistory("a", 0);
    const st = useViewer.getState();
    expect(st.historyAt["a"]).toBe(0);
    expect(st.display["a"]).toEqual(st.history["a"][0].display);
    expect(st.display["a"].lo).toBe(0.1); // seed preserved
    expect(st.display["a"].hi).toBe(0.9);
    expect(st.display["a"].gamma).toBe(1);
    expect(st.display["a"].invert).toBe(false);
    // the corrected steps remain scrub-forwardable until the next edit
    expect(st.history["a"].length).toBeGreaterThan(1);
  });
});

describe("stack frames (#40)", () => {
  it("tracks the per-image frame index", () => {
    useViewer.getState().setStackFrame("cube", 7);
    expect(useViewer.getState().stackFrames["cube"]).toBe(7);
  });
});

describe("closeImage cleanup", () => {
  it("drops every per-image slice for the closed image (no leaks)", async () => {
    const s = useViewer.getState();
    s.ingest([meta("a"), meta("b")]);
    s.setTilt("a", { angle: 30, axis: "Y", geometry: "cross-section" });
    s.setScaleBar("a", { lengthPhys: 10 });
    s.setStackFrame("a", 3);
    s.setDisplay("a", { gamma: 2 });
    s.setView("a", { z: 2, px: 0.5, py: 0.5 });
    const rid = s.addMeasure("a", {
      kind: "roi",
      pts: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    s.setRoiStats(rid, { mean: 1, std: 1, min: 0, max: 2, area: 4, unit: "nm" });

    await useViewer.getState().closeImage("a");

    const t = useViewer.getState();
    expect(t.images["a"]).toBeUndefined();
    expect(t.measures["a"]).toBeUndefined();
    expect(t.tilts["a"]).toBeUndefined();
    expect(t.scaleBars["a"]).toBeUndefined();
    expect(t.stackFrames["a"]).toBeUndefined();
    expect(t.display["a"]).toBeUndefined();
    expect(t.history["a"]).toBeUndefined();
    expect(t.historyAt["a"]).toBeUndefined();
    expect(t.views["a"]).toBeUndefined();
    expect(t.roiStats[rid]).toBeUndefined();
    expect(t.images["b"]).toBeDefined(); // sibling untouched
    expect(t.history["b"]).toBeDefined(); // sibling history kept
  });
});

// ── audit #9/#10/#12 additions ────────────────────────────────────────

describe("setScaleBar color + unitOverride (audit #10)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("stores color and unitOverride in per-image scalebar slice", () => {
    useViewer.getState().setScaleBar("img1", { color: "#22d3ee", unitOverride: "Å" });
    const sb = useViewer.getState().scaleBars["img1"];
    expect(sb.color).toBe("#22d3ee");
    expect(sb.unitOverride).toBe("Å");
  });

  it("null color and unitOverride clear the overrides", () => {
    useViewer.getState().setScaleBar("img1", { color: "#ff0000", unitOverride: "µm" });
    useViewer.getState().setScaleBar("img1", { color: null, unitOverride: null });
    const sb = useViewer.getState().scaleBars["img1"];
    expect(sb.color).toBeNull();
    expect(sb.unitOverride).toBeNull();
  });
  it("clamps fontSize to the exportable range, null stays auto", () => {
    useViewer.getState().setScaleBar("img1", { fontSize: 999 });
    expect(useViewer.getState().scaleBars["img1"].fontSize).toBe(120);
    useViewer.getState().setScaleBar("img1", { fontSize: 3 });
    expect(useViewer.getState().scaleBars["img1"].fontSize).toBe(8);
    useViewer.getState().setScaleBar("img1", { fontSize: null });
    expect(useViewer.getState().scaleBars["img1"].fontSize).toBeNull();
  });
});

describe("setMeasureFontSize (audit #12)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("sets per-annotation font size clamped to [6, 120]", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    const mid = s.addMeasure("a", {
      kind: "box", pts: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], text: "hi",
    });
    useViewer.getState().setMeasureFontSize("a", mid, 48);
    expect(useViewer.getState().measures["a"]?.find((m) => m.id === mid)?.fontSize).toBe(48);
    // above ceiling clamps to 120
    useViewer.getState().setMeasureFontSize("a", mid, 999);
    expect(useViewer.getState().measures["a"]?.find((m) => m.id === mid)?.fontSize).toBe(120);
    // null clears the override
    useViewer.getState().setMeasureFontSize("a", mid, null);
    expect(useViewer.getState().measures["a"]?.find((m) => m.id === mid)?.fontSize).toBeUndefined();
  });
});

describe("tickCount + tickFontSize in Display (audit #9)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("stores tickCount and tickFontSize in per-image display", () => {
    useViewer.getState().ingest([meta("a")]);
    useViewer.getState().setDisplay("a", { tickCount: 8, tickFontSize: 14 });
    const d = useViewer.getState().display["a"];
    expect(d?.tickCount).toBe(8);
    expect(d?.tickFontSize).toBe(14);
  });
});

// ── audit #11/#13/#15/#16 additions ────────────────────────────────────

describe("deleteLastAnnotation (audit #11)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("removes the last measure when several exist", () => {
    const s = useViewer.getState();
    s.ingest([meta("a")]);
    s.addMeasure("a", { kind: "distance", pts: [{ x: 0, y: 0 }, { x: 1, y: 0 }] });
    const last = s.addMeasure("a", {
      kind: "text", pts: [{ x: 0.5, y: 0.5 }], text: "label",
    });
    expect(useViewer.getState().measures["a"]).toHaveLength(2);
    useViewer.getState().deleteLastAnnotation("a");
    const remaining = useViewer.getState().measures["a"];
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).not.toBe(last);
  });

  it("is a no-op when there are no measures", () => {
    useViewer.getState().ingest([meta("a")]);
    // must not throw
    useViewer.getState().deleteLastAnnotation("a");
    expect(useViewer.getState().measures["a"] ?? []).toHaveLength(0);
  });
});

describe("resetToOriginal (audit #11)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("walks derived_from chain and activates the root ancestor", () => {
    const s = useViewer.getState();
    // a → b → c (c is derived from b, b from a)
    s.ingest([meta("a")]);
    s.ingestDerived([meta("b", { meta: { derived_from: "a" } })]);
    s.ingestDerived([meta("c", { meta: { derived_from: "b" } })]);
    s.setActive("c");
    expect(useViewer.getState().activeId).toBe("c");
    useViewer.getState().resetToOriginal("c");
    expect(useViewer.getState().activeId).toBe("a");
  });

  it("is a no-op on a non-derived image", () => {
    useViewer.getState().ingest([meta("a")]);
    useViewer.getState().setActive("a");
    useViewer.getState().resetToOriginal("a");
    expect(useViewer.getState().activeId).toBe("a");
  });
});

describe("compare flicker rate + A/B pair (audit #15)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("compareFlickerMs defaults to 600 ms and is clamped >= 100", () => {
    expect(useViewer.getState().compareFlickerMs).toBe(600);
    useViewer.getState().setCompareFlickerMs(250);
    expect(useViewer.getState().compareFlickerMs).toBe(250);
    useViewer.getState().setCompareFlickerMs(50); // below floor
    expect(useViewer.getState().compareFlickerMs).toBe(100);
  });

  it("compareAB defaults to null; can be set and cleared", () => {
    expect(useViewer.getState().compareAB).toBeNull();
    useViewer.getState().setCompareAB([0, 2]);
    expect(useViewer.getState().compareAB).toEqual([0, 2]);
    useViewer.getState().setCompareAB(null);
    expect(useViewer.getState().compareAB).toBeNull();
  });

  it("startCompare resets compareAB to null", () => {
    const s = useViewer.getState();
    s.ingest([meta("a"), meta("b"), meta("c")]);
    s.setCompareAB([0, 2]);
    s.startCompare(["a", "b", "c"]);
    expect(useViewer.getState().compareAB).toBeNull();
  });

  it("startCompare leaves out 1-D spectra and says so", () => {
    const s = useViewer.getState();
    s.ingest([meta("a"), meta("b"), meta("sp", { kind: "spectrum" })]);
    s.startCompare(["a", "sp", "b"]);
    expect(useViewer.getState().compareSet).toEqual(["a", "b"]);
    expect(useViewer.getState().status).toMatch(/1 spectrum left out/);
    useViewer.getState().exitCompare();
    s.startCompare(["a", "sp"]);
    expect(useViewer.getState().compareSet).toBeNull();
    expect(useViewer.getState().status).toMatch(/needs 2 images/);
  });

  it("exitCompare clears both compareSet and compareAB", () => {
    const s = useViewer.getState();
    s.ingest([meta("a"), meta("b")]);
    s.startCompare(["a", "b"]);
    s.setCompareAB([0, 1]);
    s.exitCompare();
    expect(useViewer.getState().compareSet).toBeNull();
    expect(useViewer.getState().compareAB).toBeNull();
  });
});

describe("side-by-side compare (N-pane grid)", () => {
  beforeEach(() => {
    // a fresh store each test so the grid/group state never leaks between them
    useViewer.setState(initialState, true);
    useViewer.getState().ingest([meta("a"), meta("b"), meta("c")]);
  });

  it("startSideBySide seeds pane0=active, pane1=next-in-order, enters mode", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide();
    const s = useViewer.getState();
    expect(s.compareMode).toBe("sidebyside");
    expect(s.compareSet).toEqual(["a", "b"]);
    expect(s.sbsPanes.map((p) => p.imageId)).toEqual(["a", "b"]);
    expect(s.sbsActive).toBe(0);
  });

  it("startSideBySide wraps pane1 to the first image when active is last", () => {
    useViewer.getState().setActive("c");
    useViewer.getState().startSideBySide();
    const s = useViewer.getState();
    expect(s.sbsPanes.map((p) => p.imageId)).toEqual(["c", "a"]);
  });

  it("stepPane steps only the targeted pane (wrapping); the others freeze", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide(); // 0=a, 1=b
    useViewer.getState().stepPane(0, 1); // a → b
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("b");
    expect(useViewer.getState().sbsPanes[1].imageId).toBe("b"); // frozen
    expect(useViewer.getState().sbsActive).toBe(0);
    useViewer.getState().stepPane(0, -1); // b → a
    useViewer.getState().stepPane(0, -1); // a → c (wrap back)
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("c");
  });

  it("setPaneImage sets a pane directly, focuses it, and syncs compareSet", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide();
    useViewer.getState().setPaneImage(1, "c");
    const s = useViewer.getState();
    expect(s.sbsPanes[1].imageId).toBe("c");
    expect(s.sbsActive).toBe(1);
    expect(s.compareSet).toEqual(["a", "c"]);
  });

  it("setPaneImage ignores unknown image ids", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide();
    useViewer.getState().setPaneImage(1, "nope");
    expect(useViewer.getState().sbsPanes[1].imageId).toBe("b");
  });

  it("setCompareMode('sidebyside') seeds empty panes from the compareSet", () => {
    useViewer.getState().startCompare(["b", "c"]);
    useViewer.getState().setCompareMode("sidebyside");
    const s = useViewer.getState();
    expect(s.sbsPanes.map((p) => p.imageId)).toEqual(["b", "c"]);
    expect(s.compareSet).toEqual(["b", "c"]);
  });

  it("setSbsLinked / setActivePane toggle their flags", () => {
    useViewer.getState().setSbsLinked(false);
    expect(useViewer.getState().sbsLinked).toBe(false);
    useViewer.getState().setActivePane(1);
    expect(useViewer.getState().sbsActive).toBe(1);
  });

  it("startSideBySide needs >=2 images (no-op with 1)", () => {
    useViewer.setState(initialState, true);
    useViewer.getState().ingest([meta("only")]);
    useViewer.getState().startSideBySide();
    const s = useViewer.getState();
    expect(s.compareSet).toBeNull();
    expect(s.compareMode).not.toBe("sidebyside");
  });

  it("startCompare and exitCompare reset compareMode to split", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide();
    expect(useViewer.getState().compareMode).toBe("sidebyside");
    // a fresh multi-image compare must not inherit the stale sidebyside mode
    useViewer.getState().startCompare(["a", "b", "c"]);
    expect(useViewer.getState().compareMode).toBe("split");
    useViewer.getState().setCompareMode("sidebyside");
    useViewer.getState().exitCompare();
    expect(useViewer.getState().compareMode).toBe("split");
    expect(useViewer.getState().compareSet).toBeNull();
  });

  it("closeImage drops a pane ref that held the closed image", async () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide(); // 0=a, 1=b
    await useViewer.getState().closeImage("a");
    expect(useViewer.getState().sbsPanes[0].imageId).toBeNull();
    expect(useViewer.getState().sbsPanes[1].imageId).toBe("b");
  });

  it("setGrid grows the grid, preserving existing panes and seeding new ones", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide(); // 0=a, 1=b
    useViewer.getState().setGrid(2, 2);
    const s = useViewer.getState();
    expect(s.sbsRows).toBe(2);
    expect(s.sbsCols).toBe(2);
    expect(s.sbsPanes).toHaveLength(4);
    expect(s.sbsPanes[0].imageId).toBe("a");
    expect(s.sbsPanes[1].imageId).toBe("b");
    // freshly-added panes are seeded, never left blank
    expect(s.sbsPanes[2].imageId).not.toBeNull();
    expect(s.sbsPanes[3].imageId).not.toBeNull();
  });

  it("setGrid shrinks the grid and clamps the active index", () => {
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide();
    useViewer.getState().setGrid(2, 2);
    useViewer.getState().setActivePane(3);
    useViewer.getState().setGrid(1, 2); // back to two panes
    const s = useViewer.getState();
    expect(s.sbsPanes).toHaveLength(2);
    expect(s.sbsActive).toBe(1); // clamped from 3
  });
});

describe("named image groups", () => {
  beforeEach(() => {
    useViewer.setState(initialState, true);
    useViewer.getState().ingest([meta("a"), meta("b"), meta("c")]);
  });

  it("createGroup makes a named group from selected ids (default name)", () => {
    useViewer.getState().createGroup(["a", "c"]);
    const s = useViewer.getState();
    expect(s.imageGroups).toHaveLength(1);
    expect(s.imageGroups[0].name).toBe("Group 1");
    expect(s.imageGroups[0].ids).toEqual(["a", "c"]);
  });

  it("createGroup prunes ids that aren't open and honours a custom name", () => {
    useViewer.getState().createGroup(["a", "ghost", "b"], "My set");
    const g = useViewer.getState().imageGroups[0];
    expect(g.name).toBe("My set");
    expect(g.ids).toEqual(["a", "b"]); // ghost dropped
  });

  it("createGroup is a no-op when nothing valid is selected", () => {
    useViewer.getState().createGroup(["ghost"]);
    expect(useViewer.getState().imageGroups).toHaveLength(0);
  });

  it("createGroup returns the new group's id, or null when rejected", () => {
    const id = useViewer.getState().createGroup(["a"], "S1");
    expect(id).toBe(useViewer.getState().imageGroups[0].id);
    expect(useViewer.getState().createGroup(["ghost"])).toBeNull();
  });

  // ── project seeding (item 27) needs an image-less group creator ──
  it("createEmptyGroup makes a project with no images, never rejected", () => {
    const id = useViewer.getState().createEmptyGroup("Proj");
    const g = useViewer.getState().imageGroups[0];
    expect(g.id).toBe(id);
    expect(g.name).toBe("Proj");
    expect(g.ids).toEqual([]);
  });

  it("createEmptyGroup default-names like createGroup when given a blank name", () => {
    useViewer.getState().createEmptyGroup("   ");
    expect(useViewer.getState().imageGroups[0].name).toBe("Project 1");
  });

  it("renameGroup / setGroupMembers mutate the named group", () => {
    useViewer.getState().createGroup(["a", "b"], "one");
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().renameGroup(id, "two");
    expect(useViewer.getState().imageGroups[0].name).toBe("two");
    useViewer.getState().setGroupMembers(id, ["c", "ghost"]);
    expect(useViewer.getState().imageGroups[0].ids).toEqual(["c"]);
  });

  it("deleteGroup removes the group and unbinds it from any pane", () => {
    useViewer.getState().createGroup(["a", "b"]);
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().startSideBySide();
    useViewer.getState().setPaneGroup(0, id);
    expect(useViewer.getState().sbsPanes[0].groupId).toBe(id);
    useViewer.getState().deleteGroup(id);
    expect(useViewer.getState().imageGroups).toHaveLength(0);
    expect(useViewer.getState().sbsPanes[0].groupId).toBeNull();
  });

  it("deleteGroup reparents children instead of leaving dangling ids", () => {
    const root = useViewer.getState().createEmptyGroup("Root");
    const middle = useViewer.getState().createEmptyGroup("Middle");
    const child = useViewer.getState().createGroup(["a"], "Child")!;
    useViewer.getState().setGroupParent(middle, root);
    useViewer.getState().setGroupParent(child, middle);

    useViewer.getState().deleteGroup(middle);
    expect(useViewer.getState().imageGroups.find((g) => g.id === child)?.parent).toBe(
      root,
    );

    useViewer.getState().deleteGroup(root);
    expect(useViewer.getState().imageGroups.find((g) => g.id === child)?.parent).toBeNull();
  });

  it("setPaneGroup snaps the pane's image to the group's first member", () => {
    useViewer.getState().createGroup(["b", "c"]); // a not in the group
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide(); // pane0 = a
    useViewer.getState().setPaneGroup(0, id);
    expect(useViewer.getState().sbsPanes[0].groupId).toBe(id);
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("b"); // snapped
  });

  it("stepPane cycles within the bound group only (wrap + frozen others)", () => {
    useViewer.getState().createGroup(["a", "c"]); // skips b
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().setActive("a");
    useViewer.getState().startSideBySide(); // pane0 = a
    useViewer.getState().setPaneGroup(0, id); // a is a member → kept
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("a");
    useViewer.getState().stepPane(0, 1); // a → c (b skipped)
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("c");
    useViewer.getState().stepPane(0, 1); // c → a (wrap inside the group)
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("a");
  });

  it("keeps a pane bound to an empty group blank", () => {
    const id = useViewer.getState().createGroup(["a"], "only")!;
    useViewer.getState().setPaneGroup(0, id);
    useViewer.getState().removeGroupMember(id, "a");
    expect(useViewer.getState().sbsPanes[0]).toEqual({
      imageId: null,
      groupId: id,
    });

    useViewer.getState().stepPane(0, 1);
    expect(useViewer.getState().sbsPanes[0].imageId).toBeNull();
    useViewer.getState().setCompareMode("split");
    useViewer.getState().setCompareMode("sidebyside");
    expect(useViewer.getState().sbsPanes[0].imageId).toBeNull();
    useViewer.getState().startSideBySide();
    expect(useViewer.getState().sbsPanes[0].imageId).toBeNull();
  });

  it("preserves a valid out-of-group pane image when changing compare modes", () => {
    const id = useViewer.getState().createGroup(["a"], "only-a")!;
    useViewer.getState().setPaneGroup(0, id);
    useViewer.getState().setPaneImage(0, "b");
    useViewer.getState().setCompareMode("split");
    useViewer.getState().setCompareMode("sidebyside");
    expect(useViewer.getState().sbsPanes[0]).toEqual({
      imageId: "b",
      groupId: id,
    });
  });

  it("does not reseat a pane when removing an image that is not a member", () => {
    const id = useViewer.getState().createGroup(["a"], "only-a")!;
    useViewer.getState().setPaneGroup(0, id);
    useViewer.getState().setPaneImage(0, "b");
    useViewer.getState().removeGroupMember(id, "b");
    expect(useViewer.getState().sbsPanes[0]).toEqual({
      imageId: "b",
      groupId: id,
    });
    expect(useViewer.getState().imageGroups[0].ids).toEqual(["a"]);
  });

  it("reseats a removed pane member using group order, not library order", () => {
    const id = useViewer.getState().createGroup(["c", "a", "b"], "ordered")!;
    useViewer.getState().setPaneGroup(0, id);
    useViewer.getState().setPaneImage(0, "b");
    useViewer.getState().removeGroupMember(id, "b");
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("a");
  });

  // ── samples / projects (W4 #20) ──
  it("setGroupParams normalises values and replaces the map wholesale", () => {
    useViewer.getState().createGroup(["a"], "S1");
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().setGroupParams(id, {
      temp: { value: 450, unit: "degC" },
      substrate: { value: "MgO" }, // unit omitted → null
    });
    expect(useViewer.getState().imageGroups[0].params).toEqual({
      temp: { value: 450, unit: "degC" },
      substrate: { value: "MgO", unit: null },
    });
    // replace semantics (mirrors setGroupMembers): a one-field edit spreads
    const cur = useViewer.getState().imageGroups[0].params ?? {};
    useViewer
      .getState()
      .setGroupParams(id, { ...cur, temp: { value: 500, unit: "degC" } });
    expect(useViewer.getState().imageGroups[0].params).toEqual({
      temp: { value: 500, unit: "degC" },
      substrate: { value: "MgO", unit: null },
    });
  });

  it("setGroupParent nests a sample under a project and back to a root", () => {
    useViewer.getState().createGroup(["a"], "S1");
    useViewer.getState().createGroup(["b"], "Proj");
    const [s1, proj] = useViewer.getState().imageGroups.map((g) => g.id);
    useViewer.getState().setGroupParent(s1, proj);
    expect(useViewer.getState().imageGroups[0].parent).toBe(proj);
    useViewer.getState().setGroupParent(s1, null);
    expect(useViewer.getState().imageGroups[0].parent).toBeNull();
  });

  it("setGroupParent rejects a cycle and an unknown parent", () => {
    useViewer.getState().createGroup(["a"], "S1");
    useViewer.getState().createGroup(["b"], "Proj");
    const [s1, proj] = useViewer.getState().imageGroups.map((g) => g.id);
    useViewer.getState().setGroupParent(s1, proj);
    // proj is now s1's parent — nesting it under s1 would close the loop
    useViewer.getState().setGroupParent(proj, s1);
    expect(useViewer.getState().imageGroups[1].parent).toBeUndefined();
    expect(useViewer.getState().status).toMatch(/can't nest/);
    // a parent that doesn't exist leaves the group where it was
    useViewer.getState().setGroupParent(s1, "ghost");
    expect(useViewer.getState().imageGroups[0].parent).toBe(proj);
    // and a group can't parent itself
    useViewer.getState().setGroupParent(proj, proj);
    expect(useViewer.getState().imageGroups[1].parent).toBeUndefined();
  });

  it("add/removeGroupMember edit membership, keeping an emptied group", () => {
    useViewer.getState().createGroup(["a"], "S1");
    const id = useViewer.getState().imageGroups[0].id;
    useViewer.getState().addGroupMember(id, "b");
    expect(useViewer.getState().imageGroups[0].ids).toEqual(["a", "b"]);
    useViewer.getState().addGroupMember(id, "b"); // already a member
    useViewer.getState().addGroupMember(id, "ghost"); // not open
    expect(useViewer.getState().imageGroups[0].ids).toEqual(["a", "b"]);
    useViewer.getState().removeGroupMember(id, "a");
    expect(useViewer.getState().imageGroups[0].ids).toEqual(["b"]);
    useViewer.getState().removeGroupMember(id, "b");
    // emptied by hand ≠ pruned: an image-less group can be a project
    expect(useViewer.getState().imageGroups).toHaveLength(1);
    expect(useViewer.getState().imageGroups[0].ids).toEqual([]);
  });

  it("params and nesting survive an unrelated group edit", () => {
    useViewer.getState().createGroup(["a"], "S1");
    useViewer.getState().createGroup(["b"], "Proj");
    const [s1, proj] = useViewer.getState().imageGroups.map((g) => g.id);
    useViewer.getState().setGroupParent(s1, proj);
    useViewer.getState().setGroupParams(s1, { temp: { value: 450, unit: null } });
    useViewer.getState().renameGroup(s1, "Sample 1");
    useViewer.getState().setGroupMembers(s1, ["a", "c"]);
    const g = useViewer.getState().imageGroups[0];
    expect(g.name).toBe("Sample 1");
    expect(g.ids).toEqual(["a", "c"]);
    expect(g.parent).toBe(proj);
    expect(g.params).toEqual({ temp: { value: 450, unit: null } });
  });

  it("closeImage prunes the id from groups and drops empty ones", async () => {
    useViewer.getState().createGroup(["a", "b"], "ab");
    useViewer.getState().createGroup(["c"], "just-c");
    await useViewer.getState().closeImage("a");
    const s = useViewer.getState();
    expect(s.imageGroups.find((g) => g.name === "ab")?.ids).toEqual(["b"]);
    await useViewer.getState().closeImage("c");
    // the "just-c" group became empty → pruned entirely
    expect(useViewer.getState().imageGroups.find((g) => g.name === "just-c")).toBeUndefined();
  });

  it("closeImage keeps an image-less project when a sibling sample survives", async () => {
    // W4 #22 regression: the prune used to drop any group whose ids emptied,
    // which under nesting deleted the PROJECT — a project's own ids are empty
    // by design, it holds its images through its samples. pruneGroups keeps a
    // group with a live descendant, so closing out one sample must not take
    // the project (or the other sample) with it.
    useViewer.getState().createGroup(["a"], "Proj");
    useViewer.getState().createGroup(["a"], "S1");
    useViewer.getState().createGroup(["b"], "S2");
    const byName = (n: string) =>
      useViewer.getState().imageGroups.find((g) => g.name === n);
    const proj = byName("Proj")!.id;
    useViewer.getState().setGroupParent(byName("S1")!.id, proj);
    useViewer.getState().setGroupParent(byName("S2")!.id, proj);
    // the project itself holds no images, only its two samples do
    useViewer.getState().setGroupMembers(proj, []);

    await useViewer.getState().closeImage("a");
    expect(byName("S1")).toBeUndefined(); // its last image is gone
    expect(byName("S2")?.ids).toEqual(["b"]);
    const kept = byName("Proj");
    expect(kept?.ids).toEqual([]);
    expect(kept?.parent ?? null).toBeNull();
  });

  it("closeImage still drops a project once its last sample empties", async () => {
    useViewer.getState().createGroup(["c"], "Proj2");
    useViewer.getState().createGroup(["c"], "OnlySample");
    const byName = (n: string) =>
      useViewer.getState().imageGroups.find((g) => g.name === n);
    useViewer.getState().setGroupParent(byName("OnlySample")!.id, byName("Proj2")!.id);
    useViewer.getState().setGroupMembers(byName("Proj2")!.id, []);

    await useViewer.getState().closeImage("c");
    expect(byName("OnlySample")).toBeUndefined();
    expect(byName("Proj2")).toBeUndefined();
  });
});

// #26: sample stepping — pane i ← sampleIds[i], matched to one shared
// member index so arrow keys/◀▶ walk equivalent frames across samples.
describe("startSampleCompare (cross-sample stepping — item 26)", () => {
  beforeEach(() => {
    useViewer.setState(initialState, true);
    // two "samples" of 3 frames each, deliberately misaligned in `order`
    // so a correct implementation must key off each sample's OWN member
    // list, not a shared position in `order`.
    useViewer
      .getState()
      .ingest([
        meta("a1"),
        meta("b1"),
        meta("a2"),
        meta("b2"),
        meta("a3"),
        meta("b3"),
      ]);
    useViewer.getState().createGroup(["a1", "a2", "a3"], "Sample A");
    useViewer.getState().createGroup(["b1", "b2", "b3"], "Sample B");
  });

  const byName = (n: string) =>
    useViewer.getState().imageGroups.find((g) => g.name === n)!;

  it("moves a pane off an image removed from its group", () => {
    const sA = byName("Sample A").id;
    const sB = byName("Sample B").id;
    useViewer.getState().setActive("a2");
    useViewer.getState().startSampleCompare([sA, sB]);
    useViewer.getState().removeGroupMember(sA, "a2");
    // the member now at a2's position takes its place
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("a3");
    useViewer.getState().removeGroupMember(sA, "a3");
    expect(useViewer.getState().sbsPanes[0].imageId).toBe("a1");
    // an emptied group leaves its pane blank, not showing an unrelated image
    useViewer.getState().removeGroupMember(sA, "a1");
    expect(useViewer.getState().sbsPanes[0].imageId).toBeNull();
    // the other pane is untouched throughout
    expect(useViewer.getState().sbsPanes[1].imageId).toBe("b2");
  });

  it("seeds pane i from sample i, both at frame 0, and enters sidebyside", () => {
    const sA = byName("Sample A").id;
    const sB = byName("Sample B").id;
    useViewer.getState().setActive("a1"); // matched index 0
    useViewer.getState().startSampleCompare([sA, sB]);
    const s = useViewer.getState();
    expect(s.compareMode).toBe("sidebyside");
    expect(s.sbsRows).toBe(1);
    expect(s.sbsCols).toBe(2);
    expect(s.sbsPanes.map((p) => p.groupId)).toEqual([sA, sB]);
    expect(s.sbsPanes.map((p) => p.imageId)).toEqual(["a1", "b1"]);
  });

  it("matches every pane to the ACTIVE image's index within its own sample", () => {
    const sA = byName("Sample A").id;
    const sB = byName("Sample B").id;
    useViewer.getState().setActive("a2"); // index 1 within Sample A
    useViewer.getState().startSampleCompare([sA, sB]);
    // Sample B has no "a2" — the matched index (1) still applies to it
    expect(useViewer.getState().sbsPanes.map((p) => p.imageId)).toEqual([
      "a2",
      "b2",
    ]);
  });

  it("stepping a pane afterward stays within its own bound sample", () => {
    const sA = byName("Sample A").id;
    const sB = byName("Sample B").id;
    useViewer.getState().setActive("a1"); // matched index 0
    useViewer.getState().startSampleCompare([sA, sB]);
    useViewer.getState().stepPane(0, 1); // a1 → a2, pane 1 frozen
    const s = useViewer.getState();
    expect(s.sbsPanes[0].imageId).toBe("a2");
    expect(s.sbsPanes[1].imageId).toBe("b1");
  });

  it("clamps to the shorter sample's last frame when lengths differ", () => {
    useViewer.getState().createGroup(["b1"], "Short B");
    const sA = byName("Sample A").id;
    const sShort = byName("Short B").id;
    useViewer.getState().setActive("a3"); // index 2 within Sample A
    useViewer.getState().startSampleCompare([sA, sShort]);
    expect(useViewer.getState().sbsPanes.map((p) => p.imageId)).toEqual([
      "a3",
      "b1", // Short B only has index 0
    ]);
  });

  it("needs >=2 resolvable sample ids (no-op with 1, or an unknown id)", () => {
    const sA = byName("Sample A").id;
    useViewer.getState().startSampleCompare([sA]);
    expect(useViewer.getState().compareMode).not.toBe("sidebyside");
    expect(useViewer.getState().status).toMatch(/at least 2 samples/);

    useViewer.getState().startSampleCompare([sA, "ghost"]);
    expect(useViewer.getState().compareMode).not.toBe("sidebyside");
  });
});

describe("groups + grid persistence round-trip", () => {
  it("restores groups + pane bindings + grid shape on load, pruning stale refs", async () => {
    // a saved session whose payload references one image that didn't load
    // ("gone") and one stale group id bound to a pane — both must prune.
    const images: ImageMeta[] = [meta("a"), meta("b"), meta("c")];
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...LOADED_PROJECT,
      images,
      name: "Saved",
      client_state: {
        order: ["a", "b", "c"],
        activeId: "b",
        imageGroups: [
          { id: "g1", name: "AB", ids: ["a", "b"] },
          { id: "g2", name: "Gone", ids: ["gone"] }, // prunes to empty → dropped
        ],
        sbsRows: 2,
        sbsCols: 2,
        sbsPanes: [
          { imageId: "a", groupId: "g1" },
          { imageId: "gone", groupId: null }, // image not loaded → cleared
          { imageId: "c", groupId: "g2" }, // group pruned → unbound
          { imageId: "b", groupId: "g1" },
        ],
      },
    });

    await useViewer.getState().loadWorkspaceNamed("saved");
    const s = useViewer.getState();

    // only the live group survives, with its members intact
    expect(s.imageGroups).toEqual([{ id: "g1", name: "AB", ids: ["a", "b"] }]);
    // grid shape restored
    expect(s.sbsRows).toBe(2);
    expect(s.sbsCols).toBe(2);
    expect(s.sbsPanes).toHaveLength(4);
    // bindings restored where valid; pruned where dangling
    expect(s.sbsPanes[0]).toEqual({ imageId: "a", groupId: "g1" });
    expect(s.sbsPanes[1]).toEqual({ imageId: null, groupId: null }); // closed image
    expect(s.sbsPanes[2]).toEqual({ imageId: "c", groupId: null }); // group gone
    expect(s.sbsPanes[3]).toEqual({ imageId: "b", groupId: "g1" });
  });

  it("restores sample params + nesting, keeping an image-less project", async () => {
    // the project group holds no images of its own — it must survive on its
    // surviving sample, and the sample whose only image is gone must not
    // take its params with it into a dangling parent
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...LOADED_PROJECT,
      images: [meta("a"), meta("b")],
      name: "Study",
      client_state: {
        order: ["a", "b"],
        activeId: "a",
        imageGroups: [
          { id: "g1", name: "Project", ids: [], parent: null },
          {
            id: "g2",
            name: "S1",
            ids: ["a"],
            parent: "g1",
            params: { temp: { value: 450, unit: "degC" } },
            color: "#ff8800",
          },
          { id: "g3", name: "S2", ids: ["gone"], parent: "g1" },
        ],
      },
    });

    await useViewer.getState().loadWorkspaceNamed("study");
    const s = useViewer.getState();
    expect(s.imageGroups.map((g) => g.id)).toEqual(["g1", "g2"]); // g3 pruned
    expect(s.imageGroups[1].parent).toBe("g1");
    expect(s.imageGroups[1].params).toEqual({
      temp: { value: 450, unit: "degC" },
    });
    expect(s.imageGroups[1].color).toBe("#ff8800");
  });

  it("falls back to the default 1×2 grid when the payload omits grid state", async () => {
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...LOADED_PROJECT,
      images: [meta("a")],
      name: "Bare",
      client_state: { order: ["a"], activeId: "a" },
    });
    await useViewer.getState().loadWorkspaceNamed("bare");
    const s = useViewer.getState();
    expect(s.imageGroups).toEqual([]);
    expect(s.sbsRows).toBe(1);
    expect(s.sbsCols).toBe(2);
    expect(s.sbsPanes).toHaveLength(2);
  });
});

// ── field-loss guards on the restore path ────────────────────────────
//
// These exist because a GREEN suite missed a real bug: session restore
// rebuilt each group from a three-field whitelist
// (`{id, name, ids}`), so `params`, `parent` and `color` were silently
// dropped on every load — which would have destroyed sample parameters on
// the first save/load cycle. The type checker cannot see that, because
// rebuilding a type from named fields is always "valid".
//
// `satisfies Required<T>` is what makes these future-proof rather than a
// one-off regression test: add an optional field to ImageGroup or Measure
// and THIS FILE STOPS COMPILING until the fixture populates it — at which
// point the round-trip below covers the new field for free.
describe("restore preserves every field of persisted types", () => {
  const FULL_GROUP = {
    id: "gFull",
    name: "400C",
    ids: ["x"],
    parent: "gParent",
    params: { anneal_temp: { value: 400, unit: "degC" } },
    color: "#ff8800",
  } satisfies Required<ImageGroup>;

  const FULL_MEASURE = {
    id: "mFull",
    kind: "polygon",
    pts: [
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.1 },
      { x: 0.3, y: 0.5 },
    ],
    holes: [
      [
        { x: 0.2, y: 0.2 },
        { x: 0.25, y: 0.2 },
        { x: 0.22, y: 0.25 },
      ],
    ],
    text: "grain A",
    color: "#00ccff",
    labelDx: 7,
    labelDy: -3,
    endSymbol: "cross",
    width: 5,
    fontSize: 18,
    displayUnit: "nm",
  } satisfies Required<Measure>;

  beforeEach(() => {
    vi.mocked(apiLoadWorkspaceNamed).mockResolvedValueOnce({
      ...LOADED_PROJECT,
      images: [meta("x")],
      client_state: {
        order: ["x"],
        activeId: "x",
        imageGroups: [{ id: "gParent", name: "study", ids: ["x"] }, FULL_GROUP],
        measures: { x: [FULL_MEASURE] },
      },
      name: "saved",
    } as unknown as Awaited<ReturnType<typeof apiLoadWorkspaceNamed>>);
  });

  it("keeps every ImageGroup field, including ones it does not interpret", async () => {
    await useViewer.getState().loadWorkspaceNamed("saved");
    const g = useViewer.getState().imageGroups.find((x) => x.id === "gFull");
    expect(g).toBeDefined();
    // deep-equal, not field-by-field: a whitelist rebuild fails here even if
    // whoever added the field never thought to assert on it
    expect(g).toEqual(FULL_GROUP);
    expect(Object.keys(g!).sort()).toEqual(Object.keys(FULL_GROUP).sort());
  });

  it("keeps every Measure field across a restore", async () => {
    await useViewer.getState().loadWorkspaceNamed("saved");
    const m = useViewer.getState().measures.x?.[0];
    expect(m).toEqual(FULL_MEASURE);
    expect(Object.keys(m!).sort()).toEqual(Object.keys(FULL_MEASURE).sort());
  });
});

describe("one action = one undo step (menu QA sweep)", () => {
  beforeEach(() => useViewer.setState(useViewer.getInitialState()));

  it("clearMeasures over several items undoes and redoes in one step", () => {
    const s0 = useViewer.getState();
    for (const kind of ["distance", "distance", "arrow"] as const) {
      s0.addMeasure("img", { kind, pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });
    }
    useViewer.getState().clearMeasures("img", null);
    expect(useViewer.getState().measures["img"]).toHaveLength(0);
    useViewer.getState().undo();
    expect(useViewer.getState().measures["img"]).toHaveLength(3);
    useViewer.getState().redo();
    expect(useViewer.getState().measures["img"]).toHaveLength(0);
  });

  it("a batch ingestDerived is removed by a single undo", () => {
    useViewer.getState().ingest([meta("a")]);
    useViewer.getState().ingestDerived([
      meta("c1", { meta: { derived_from: "a" } }),
      meta("c2", { meta: { derived_from: "a" } }),
      meta("c3", { meta: { derived_from: "a" } }),
    ]);
    expect(useViewer.getState().order).toEqual(["a", "c1", "c2", "c3"]);
    useViewer.getState().undo();
    expect(useViewer.getState().order).toEqual(["a"]);
  });
});
