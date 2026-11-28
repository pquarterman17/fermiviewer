// First-paint race of AdjustPanel's number fields (quantized #1228/#1229).

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { actOnFirstCommit, settle } from "../../test/firstCommit";
import { useStageInfo } from "../../store/stage";
import { useViewer } from "../../store/viewer";
import AdjustPanel from "./AdjustPanel";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  fetchHistogram: vi.fn().mockResolvedValue({ bins: [0, 1], counts: [1, 1] }),
}));

const image = {
  id: "a", name: "a.tif", kind: "image", shape: [10, 10], dtype: "uint8",
  pixel_size: null, pixel_unit: "", value_unit: "", meta: {},
} as ImageMeta;

beforeEach(() => {
  localStorage.setItem("fv_cards_v2", JSON.stringify({ Adjust: true }));
  useViewer.setState({ images: {}, order: [], activeId: null, display: {}, history: {}, historyAt: {} });
  useViewer.getState().ingest([image]);
  useStageInfo.setState({ raster: { data: new Uint16Array(4), vmin: 0, vmax: 100 } as never });
});

describe("AdjustPanel NumField first commit", () => {
  it("paints the stored window on the first frame, not an empty box", async () => {
    let first = "unset";
    const { unmount } = await actOnFirstCommit(
      <AdjustPanel />,
      () => document.querySelector<HTMLInputElement>('input[title^="Minimum"]'),
      (el) => {
        first = el.value;
      },
    );
    await settle();
    unmount();
    expect(first).not.toBe("");
  });
});
