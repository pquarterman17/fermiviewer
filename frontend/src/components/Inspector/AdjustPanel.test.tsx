// AdjustPanel "↺ Opened" reset-all-corrections button (WS5a): reverts the
// display to the seeded Opened history snapshot and disables itself once
// there is nothing to revert.

import { act, fireEvent, render, screen } from "@testing-library/react";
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
  id: "a",
  name: "a.tif",
  kind: "image",
  shape: [10, 10],
  dtype: "uint8",
  pixel_size: null,
  pixel_unit: "",
  value_unit: "",
  meta: {},
} as ImageMeta;

beforeEach(() => {
  localStorage.setItem("fv_cards_v2", JSON.stringify({ Adjust: true }));
  useViewer.setState({
    images: {},
    order: [],
    activeId: null,
    display: {},
    history: {},
    historyAt: {},
  });
  useViewer.getState().ingest([image]);
});

describe("AdjustPanel for colour composites (ADR 0003)", () => {
  it("replaces the controls with an explanation — colour has no window", () => {
    const rgb = {
      ...image,
      id: "c",
      name: "Composite — Fe, Cu",
      kind: "rgb_image",
      shape: [10, 10, 3],
    } as ImageMeta;
    act(() => {
      useViewer.getState().ingest([rgb]);
      useViewer.setState({ activeId: "c" });
    });
    render(<AdjustPanel />);
    expect(screen.getByText(/Colour composite/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Auto/ })).toBeNull();
  });
});

describe("AdjustPanel reset corrections (WS5a)", () => {
  it("is disabled at the Opened step and reverts corrections when clicked", () => {
    render(<AdjustPanel />);
    const btn = screen.getByRole("button", { name: /Opened/ });
    expect(btn).toBeDisabled(); // freshly opened image — nothing to reset

    act(() => {
      useViewer.getState().setDisplay("a", { gamma: 0.5 });
      useViewer.getState().setDisplay("a", { invert: true });
    });
    expect(btn).toBeEnabled();

    fireEvent.click(btn);
    const s = useViewer.getState();
    expect(s.historyAt["a"]).toBe(0);
    expect(s.display["a"].gamma).toBe(1);
    expect(s.display["a"].invert).toBe(false);
    expect(btn).toBeDisabled(); // back at Opened
  });
});

describe("AdjustPanel colour-range + tick validation", () => {
  beforeEach(() => {
    useStageInfo.setState({
      raster: { data: new Uint16Array(4), vmin: 0, vmax: 100 } as never,
    });
  });

  const field = (title: RegExp) => screen.getByTitle(title) as HTMLInputElement;

  it("refuses min > max instead of storing a window the slider disagrees with", () => {
    render(<AdjustPanel />);
    const before = useViewer.getState().display["a"];
    fireEvent.focus(field(/Minimum/));
    fireEvent.change(field(/Minimum/), { target: { value: "150" } });
    const min = screen.getByDisplayValue("150");
    expect(min).toHaveAttribute("aria-invalid", "true");
    expect(min.title).toMatch(/below the maximum/);
    expect(useViewer.getState().display["a"]?.lo).toBe(before?.lo);
  });

  it.each([
    [/tick interval/, "-1", "tickStep"],
    [/Number of colorbar ticks/, "100000", "tickCount"],
    [/tick-label font/, "-10", "tickFontSize"],
    [/tick-label font/, "1000", "tickFontSize"],
  ] as const)("refuses %s = %s", (title, value, key) => {
    render(<AdjustPanel />);
    fireEvent.focus(field(title));
    fireEvent.change(field(title), { target: { value } });
    expect(screen.getByDisplayValue(value)).toHaveAttribute("aria-invalid", "true");
    expect(useViewer.getState().display["a"]?.[key]).toBeFalsy();
  });

  describe("commit on Enter or blur (quantized #966)", () => {
    const font = () => field(/tick-label font/);

    it("typing 12 into tick font writes once, as 12, never 1", async () => {
      const user = userEvent.setup();
      render(<AdjustPanel />);
      const writes: unknown[] = [];
      const unsub = useViewer.subscribe((s) => writes.push(s.display["a"]?.tickFontSize));
      await user.click(font());
      await user.type(font(), "12");
      expect(writes).toEqual([]);
      await user.keyboard("{Enter}");
      unsub();
      expect(writes).toEqual([12]);
      expect(useViewer.getState().display["a"]?.tickFontSize).toBe(12);
    });

    it("blur of an edited field commits; blur of an unedited field writes nothing", async () => {
      const user = userEvent.setup();
      render(<AdjustPanel />);
      const before = useViewer.getState().history["a"]?.length;
      await user.click(font());
      await user.tab();
      expect(useViewer.getState().history["a"]?.length).toBe(before);
      await user.click(font());
      await user.type(font(), "20");
      await user.tab();
      expect(useViewer.getState().display["a"]?.tickFontSize).toBe(20);
    });

    it("Esc on an edited field reverts and does not bubble; on an unedited field it bubbles", async () => {
      const user = userEvent.setup();
      render(<AdjustPanel />);
      let esc = 0;
      const h = (e: KeyboardEvent) => e.key === "Escape" && esc++;
      document.addEventListener("keydown", h);
      await user.click(font());
      await user.keyboard("{Escape}");
      expect(esc).toBe(1);
      await user.click(font());
      await user.type(font(), "30");
      await user.keyboard("{Escape}");
      document.removeEventListener("keydown", h);
      expect(esc).toBe(1);
      expect(font().value).toBe("");
      expect(useViewer.getState().display["a"]?.tickFontSize).toBeFalsy();
    });

    it("invalid input flags the field while typing and reverts on Enter without writing", async () => {
      const user = userEvent.setup();
      render(<AdjustPanel />);
      const input = font(); // the title becomes the error message while invalid
      await user.click(input);
      await user.type(input, "1000");
      expect(input).toHaveAttribute("aria-invalid", "true");
      await user.keyboard("{Enter}");
      expect(useViewer.getState().display["a"]?.tickFontSize).toBeFalsy();
      await user.tab();
      expect(input.value).toBe("");
    });

    it("an outside change (undo) replaces half-typed text", async () => {
      const user = userEvent.setup();
      render(<AdjustPanel />);
      act(() => useViewer.getState().setDisplay("a", { tickFontSize: 24 }));
      expect(font().value).toBe("24");
      await user.click(font());
      await user.type(font(), "5");
      act(() => useViewer.getState().setDisplay("a", { tickFontSize: 30 }));
      expect(font().value).toBe("30");
    });
  });
});
