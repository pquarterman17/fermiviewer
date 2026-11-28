import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import EdsSpectrumZoomBar from "./SpectrumZoomBar";

describe("EdsSpectrumZoomBar full-range typing", () => {
  const setup = (range: [number, number]) => {
    const onChange = vi.fn();
    render(<EdsSpectrumZoomBar range={range} bounds={[0, 10]} minSpan={0.1} unit="keV" onChange={onChange} />);
    return {
      onChange,
      low: screen.getByLabelText("View energy low") as HTMLInputElement,
      high: screen.getByLabelText("View energy high") as HTMLInputElement,
    };
  };

  it("typing the full span resets the zoom (onChange(null))", async () => {
    const user = userEvent.setup();
    const { onChange, high } = setup([0, 5]);
    await user.clear(high);
    await user.type(high, "10{Enter}");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("typing a high edge past the bounds also resets", async () => {
    const user = userEvent.setup();
    const { onChange, high } = setup([0, 5]);
    await user.clear(high);
    await user.type(high, "20{Enter}");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("still rejects equal edges", async () => {
    const user = userEvent.setup();
    const { onChange, high } = setup([0, 5]);
    await user.clear(high);
    await user.type(high, "0{Enter}");
    expect(onChange).not.toHaveBeenCalled();
  });
});
