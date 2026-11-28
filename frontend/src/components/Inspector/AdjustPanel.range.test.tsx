// Min/Max typed outside the data range: the field must show the value the
// store actually holds right after commit, and a commit that changes nothing
// must not add a history step.

import { render } from "@testing-library/react";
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

const image = {
  id: "a", name: "a.tif", kind: "image", shape: [10, 10], dtype: "uint16",
  pixel_size: null, pixel_unit: "", value_unit: "", meta: {},
} as ImageMeta;

beforeEach(() => {
  localStorage.setItem("fv_cards_v2", JSON.stringify({ Adjust: true }));
  useViewer.setState({ images: {}, order: [], activeId: null, display: {}, history: {}, historyAt: {} });
  useViewer.getState().ingest([image]);
  useStageInfo.setState({ raster: { data: new Uint16Array(4), vmin: 336, vmax: 866 } as never });
});

const field = (t: string) => document.querySelector<HTMLInputElement>(`input[title^="${t}"]`)!;
const steps = () => useViewer.getState().history.a?.length ?? 0;

describe("AdjustPanel window fields clamp to the data range", () => {
  it("min below the data: shows the stored value at once and adds no history step", async () => {
    const user = userEvent.setup();
    render(<AdjustPanel />);
    const before = steps();
    await user.clear(field("Minimum"));
    await user.type(field("Minimum"), "12{Enter}");
    expect(field("Minimum").value).toBe("336");
    expect(steps()).toBe(before);
    await user.tab();
    expect(field("Minimum").value).toBe("336");
    expect(steps()).toBe(before);
  });

  it("max above the data: shows the data max and adds no history step", async () => {
    const user = userEvent.setup();
    render(<AdjustPanel />);
    const before = steps();
    await user.clear(field("Maximum"));
    await user.type(field("Maximum"), "99999{Enter}");
    expect(field("Maximum").value).toBe("866");
    expect(steps()).toBe(before);
  });

  it("an in-range value still commits", async () => {
    const user = userEvent.setup();
    render(<AdjustPanel />);
    await user.clear(field("Minimum"));
    await user.type(field("Minimum"), "400{Enter}");
    expect(field("Minimum").value).toBe("400");
    expect(useViewer.getState().display.a?.lo).toBeCloseTo((400 - 336) / 530, 5);
  });
});
