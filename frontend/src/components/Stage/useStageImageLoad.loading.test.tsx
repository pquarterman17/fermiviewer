// The stage shows a loading sign while a (possibly huge) image is fetched.
// The flag follows the same latest-load guard as the pixel upload: a
// superseded load never clears the newer load's sign, a failed load does.
import { act, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useViewer } from "../../store/viewer";
import StageLoadingSign from "./StageLoadingSign";

const loadImagePixels = vi.fn();
vi.mock("../../gl/loadPixels", () => ({
  loadImagePixels: (...a: unknown[]) => loadImagePixels(...a),
}));

import { useStageImageLoad } from "./useStageImageLoad";

const meta = (id: string): ImageMeta =>
  ({
    id, name: id, kind: "image", shape: [4, 4], dtype: "uint16",
    pixel_size: null, pixel_unit: "px", meta: {},
  }) as unknown as ImageMeta;

function mount() {
  const ctx = {
    glRef: { current: { clear: vi.fn() } as never },
    rasterRef: { current: null },
    setImgSize: vi.fn(),
    setPending: vi.fn(),
    setNFrames: vi.fn(),
  };
  return renderHook(() => useStageImageLoad(ctx));
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  loadImagePixels.mockReset();
  useViewer.setState({
    activeId: "a",
    order: ["a", "b"],
    images: { a: meta("a"), b: meta("b") },
    stackFrames: {},
    display: {},
  });
});

describe("useStageImageLoad loading flag", () => {
  it("is true while the pixels load and false once they land", async () => {
    const d = deferred<{ w: number; h: number; raster: null }>();
    loadImagePixels.mockReturnValue(d.promise);
    const { result } = mount();
    expect(result.current).toBe(true);
    await act(async () => d.resolve({ w: 4, h: 4, raster: null }));
    expect(result.current).toBe(false);
  });

  it("a superseded load does not clear the newer load's flag", async () => {
    const first = deferred<{ w: number; h: number; raster: null }>();
    const second = deferred<{ w: number; h: number; raster: null }>();
    loadImagePixels.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = mount();
    act(() => useViewer.setState({ activeId: "b" }));
    await act(async () => first.resolve({ w: 4, h: 4, raster: null }));
    expect(result.current).toBe(true);
    await act(async () => second.resolve({ w: 4, h: 4, raster: null }));
    expect(result.current).toBe(false);
  });

  it("a failed load clears the flag", async () => {
    const d = deferred<never>();
    loadImagePixels.mockReturnValue(d.promise);
    const { result } = mount();
    expect(result.current).toBe(true);
    await act(async () => d.reject(new Error("boom")));
    expect(result.current).toBe(false);
  });

  it("is false with no active image", () => {
    useViewer.setState({ activeId: null });
    const { result } = mount();
    expect(result.current).toBe(false);
  });
});

describe("StageLoadingSign", () => {
  it("is a polite busy status that fades in after a delay", () => {
    render(<StageLoadingSign loading />);
    const sign = screen.getByRole("status");
    expect(sign).toHaveAttribute("aria-busy", "true");
    expect(sign).toHaveClass("fvd-stage-busy");
    expect(sign.style.animationDelay).toBe("150ms");
  });

  it("renders nothing when not loading", () => {
    render(<StageLoadingSign loading={false} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
