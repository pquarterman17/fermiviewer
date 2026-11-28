// An in-progress draft in a window field must not follow the user onto a
// different image whose stored value happens to be equal.

import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useStageInfo } from "../../store/stage";
import { useViewer } from "../../store/viewer";
import AdjustPanel from "./AdjustPanel";

vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  fetchHistogram: vi.fn().mockResolvedValue({ bins: [0, 1], counts: [1, 1] }),
}));

const mk = (id: string) =>
  ({ id, name: `${id}.tif`, kind: "image", shape: [10, 10], dtype: "uint8",
     pixel_size: null, pixel_unit: "", value_unit: "", meta: {} }) as ImageMeta;

beforeEach(() => {
  localStorage.setItem("fv_cards_v2", JSON.stringify({ Adjust: true }));
  useViewer.setState({ images: {}, order: [], activeId: null, display: {}, history: {}, historyAt: {} });
  useViewer.getState().ingest([mk("a"), mk("b")]);
  useViewer.setState({ activeId: "a" });
  useStageInfo.setState({ raster: { data: new Uint16Array(4), vmin: 0, vmax: 100 } as never });
});

describe("AdjustPanel number fields on target switch", () => {
  it("drops the typed draft when another image becomes active", async () => {
    const user = userEvent.setup();
    render(<AdjustPanel />);
    const tick = () => document.querySelector<HTMLInputElement>('input[title^="Colorbar tick interval"]')!;
    await user.click(tick());
    await user.type(tick(), "7");
    expect(tick().value).toBe("7");
    act(() => useViewer.setState({ activeId: "b" }));
    expect(tick().value).toBe("");
    expect(useViewer.getState().display.b?.tickStep ?? 0).toBe(0);
  });
});
