// First-paint race of the zoom bar's draft inputs (quantized #1228/#1229): the
// boxes must show the view range on the FIRST commit, and a gesture landing
// before passive effects run must not be overwritten.

import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { actOnFirstCommit, settle } from "../../test/firstCommit";
import EdsSpectrumZoomBar from "./SpectrumZoomBar";

const ui = (onChange: () => void) => (
  <EdsSpectrumZoomBar range={[1, 4]} bounds={[0, 10]} minSpan={0.1} unit="keV" onChange={onChange} />
);
const low = () => screen.queryByLabelText("View energy low") as HTMLInputElement | null;

describe("EdsSpectrumZoomBar first commit", () => {
  it("paints the current range, not empty boxes, on the first frame", async () => {
    let first = "unset";
    const { unmount } = await actOnFirstCommit(ui(vi.fn()), low, (el) => {
      first = el.value;
    });
    await settle();
    unmount();
    expect(first).toBe("1.000");
  });

  it("an Enter in the first-paint gap writes nothing (an empty draft would read as 0)", async () => {
    const onChange = vi.fn();
    const { unmount } = await actOnFirstCommit(ui(onChange), low, (el) => {
      el.focus();
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    unmount();
    expect(onChange).not.toHaveBeenCalled();
  });
});
