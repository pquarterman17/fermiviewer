// The Tilt-correction angle and the profile width write to the store (and, for
// the width, to the preferences). Both used to write every valid keystroke, so
// typing 45 stored 4 first. They now write once, on Enter or edited blur.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useViewer } from "../../store/viewer";
import MeasurePanel from "./MeasurePanel";
import TiltCorrectionCard from "./TiltCorrectionCard";

describe("TiltCorrectionCard angle", () => {
  it("writes once on Enter, as the full value, and nothing on an unedited blur", async () => {
    const user = userEvent.setup();
    const setTilt = vi.fn();
    render(<TiltCorrectionCard activeId="a" tilt={null} setTilt={setTilt} />);
    await user.click(screen.getByText("Tilt correction")); // cards start collapsed
    const angle = screen.getByRole("spinbutton") as HTMLInputElement;
    await user.click(angle);
    await user.tab();
    expect(setTilt).not.toHaveBeenCalled();
    await user.click(angle);
    await user.clear(angle);
    await user.type(angle, "45");
    expect(setTilt).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(setTilt).toHaveBeenCalledTimes(1);
    expect(setTilt.mock.calls[0][1].angle).toBe(45);
  });
});

describe("MeasurePanel profile width", () => {
  beforeEach(() => {
    useViewer.setState(useViewer.getInitialState(), true);
    useViewer.getState().ingest([
      {
        id: "a", name: "a.dm4", kind: "image", shape: [100, 100], dtype: "float64",
        pixel_size: 1, pixel_unit: "nm", n_channels: null, energy_first: null,
        energy_last: null, energy_units: "", stage_tilt_deg: null, meta: {},
      } as unknown as ImageMeta,
    ]);
    useViewer.getState().setActive("a");
  });

  it("typing 12 writes 12 once, never 1", async () => {
    const user = userEvent.setup();
    render(<MeasurePanel />);
    const width = screen.getByTitle(/averaging width/) as HTMLInputElement;
    const writes: number[] = [];
    const unsub = useViewer.subscribe((s, p) => {
      if (s.profileWidth !== p.profileWidth) writes.push(s.profileWidth);
    });
    await user.click(width);
    await user.clear(width);
    await user.type(width, "12");
    expect(writes).toEqual([]);
    await user.tab();
    unsub();
    expect(writes).toEqual([12]);
  });
});
