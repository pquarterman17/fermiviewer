import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Measure } from "../../store/viewer";
import { useViewer } from "../../store/viewer";

const api = vi.hoisted(() => ({
  measureProfile: vi.fn(),
  measurePolyline: vi.fn(),
  measureRoi: vi.fn(),
}));
vi.mock("../../lib/api", () => api);

import { beginProfileRequest } from "../../lib/profileRequest";
import { useMeasureRefresh } from "./useMeasureRefresh";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const line = (id: string): Measure =>
  ({ id, kind: "profile", pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }) as unknown as Measure;
const box = (id: string): Measure =>
  ({ id, kind: "roi", pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }) as unknown as Measure;

describe("useMeasureRefresh", () => {
  const setProfile = vi.fn();
  const setStatus = vi.fn();
  const setRoiStats = vi.fn();
  const mk = (imageId: string) => ({
    imageId,
    img: { w: 10, h: 10 },
    tilt: null,
    setProfile,
    setStatus,
    setRoiStats,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useViewer.setState({ activeId: "a" });
  });

  it("shares one latest-wins channel with profile requests started elsewhere (Inspector select)", async () => {
    const refresh = deferred<object>();
    api.measureProfile.mockReturnValueOnce(refresh.promise);
    const { result } = renderHook(() => useMeasureRefresh(mk("a")));
    result.current(line("m1")); // stage refresh starts first ...
    const selectIsCurrent = beginProfileRequest(); // ... then an Inspector select starts
    await act(async () => {
      refresh.resolve({ tag: "refresh" });
      await refresh.promise;
    });
    expect(selectIsCurrent()).toBe(true);
    expect(setProfile).not.toHaveBeenCalled(); // the older refresh must not win
  });

  it("shows the newest profile when an older request resolves last", async () => {
    const first = deferred<object>();
    const second = deferred<object>();
    api.measureProfile.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useMeasureRefresh(mk("a")));
    result.current(line("m1"));
    result.current(line("m1"));
    await act(async () => {
      second.resolve({ tag: "new" });
      await second.promise;
    });
    await act(async () => {
      first.resolve({ tag: "old" });
      await first.promise;
    });
    expect(setProfile).toHaveBeenCalledTimes(1);
    expect(setProfile).toHaveBeenCalledWith(expect.objectContaining({ tag: "new" }));
  });

  it("drops a profile that resolves after the image changed", async () => {
    const slow = deferred<object>();
    api.measureProfile.mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(({ id }) => useMeasureRefresh(mk(id)), {
      initialProps: { id: "a" },
    });
    result.current(line("m1"));
    useViewer.setState({ activeId: "b" });
    rerender({ id: "b" });
    await act(async () => {
      slow.resolve({ tag: "from-a" });
      await slow.promise;
    });
    expect(setProfile).not.toHaveBeenCalled();
  });

  it("drops ROI stats that resolve after the image changed", async () => {
    const slow = deferred<object>();
    api.measureRoi.mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(({ id }) => useMeasureRefresh(mk(id)), {
      initialProps: { id: "a" },
    });
    result.current(box("r1"));
    useViewer.setState({ activeId: "b" });
    rerender({ id: "b" });
    await act(async () => {
      slow.resolve({ mean: 1 });
      await slow.promise;
    });
    expect(setRoiStats).not.toHaveBeenCalled();
  });

  it("keeps ROI stats for different measures independent", async () => {
    const a = deferred<object>();
    const b = deferred<object>();
    api.measureRoi.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const { result } = renderHook(() => useMeasureRefresh(mk("a")));
    result.current(box("r1"));
    result.current(box("r2"));
    await act(async () => {
      b.resolve({ mean: 2 });
      a.resolve({ mean: 1 });
      await Promise.all([a.promise, b.promise]);
    });
    expect(setRoiStats).toHaveBeenCalledTimes(2);
  });
});
