// Selecting a profile measure fetches its profile; a slow response for an
// earlier selection, or for another image, must not replace the current one.

import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useStageInfo } from "../../store/stage";
import { useViewer } from "../../store/viewer";

const api = vi.hoisted(() => ({ measureProfile: vi.fn() }));
vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  measureProfile: api.measureProfile,
}));

import MeasurePanel from "./MeasurePanel";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function meta(id: string): ImageMeta {
  return {
    id,
    name: `${id}.dm4`,
    kind: "image",
    shape: [100, 100],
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

const line = { kind: "profile" as const, pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };

describe("MeasurePanel profile requests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useViewer.setState(useViewer.getInitialState(), true);
    useStageInfo.getState().setProfile(null);
    useViewer.getState().ingest([meta("a"), meta("b")]);
    useViewer.getState().setActive("a");
  });

  it("keeps the newest profile when an older click resolves last", async () => {
    const m1 = useViewer.getState().addMeasure("a", line);
    const m2 = useViewer.getState().addMeasure("a", line);
    const first = deferred<object>();
    const second = deferred<object>();
    api.measureProfile.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { container } = render(<MeasurePanel />);
    const rows = container.querySelectorAll(".fvd-measure-row");
    fireEvent.click(rows[0]!);
    fireEvent.click(rows[1]!);
    await act(async () => {
      second.resolve({ tag: "new" });
      await second.promise;
    });
    await act(async () => {
      first.resolve({ tag: "old" });
      await first.promise;
    });
    const p = useStageInfo.getState().profile as unknown as { measureId: string };
    expect(p.measureId).toBe(m2);
    expect(m1).not.toBe(m2);
  });

  it("drops a profile that resolves after the active image changed", async () => {
    useViewer.getState().addMeasure("a", line);
    const slow = deferred<object>();
    api.measureProfile.mockReturnValueOnce(slow.promise);
    const { container } = render(<MeasurePanel />);
    fireEvent.click(container.querySelector(".fvd-measure-row")!);
    act(() => useViewer.getState().setActive("b"));
    await act(async () => {
      slow.resolve({ tag: "from-a" });
      await slow.promise;
    });
    expect(useStageInfo.getState().profile).toBeNull();
  });
});
