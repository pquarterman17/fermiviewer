import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import EdsSpectrumZoomBar from "./SpectrumZoomBar";

describe("EdsSpectrumZoomBar", () => {
  it("offers fitted signal and complete acquired views explicitly", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <EdsSpectrumZoomBar
        range={[0, 10]}
        bounds={[-0.5, 40]}
        minSpan={0.6}
        unit="keV"
        usefulRange={[0, 12]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Fit signal" }));
    expect(onChange).toHaveBeenLastCalledWith([0, 12]);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onChange).toHaveBeenLastCalledWith(null);

    rerender(
      <EdsSpectrumZoomBar
        range={null}
        bounds={[0, 10]}
        minSpan={0.6}
        unit="keV"
        usefulRange={null}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "Fit signal" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
  });

  describe("edge inputs commit once (quantized #966)", () => {
    const setup = () => {
      const onChange = vi.fn();
      render(
        <EdsSpectrumZoomBar range={[1, 4]} bounds={[0, 10]} minSpan={0.1} unit="keV" onChange={onChange} />,
      );
      return { onChange, low: screen.getByLabelText("View energy low") as HTMLInputElement };
    };

    it("writes nothing per keystroke, once on Enter", async () => {
      const user = userEvent.setup();
      const { onChange, low } = setup();
      await user.clear(low);
      await user.type(low, "2.5");
      expect(onChange).not.toHaveBeenCalled();
      await user.keyboard("{Enter}");
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith([2.5, 4]);
    });

    it("writes once on blur of edited text and nothing on an unedited blur", async () => {
      const user = userEvent.setup();
      const { onChange, low } = setup();
      await user.click(low);
      await user.tab();
      expect(onChange).not.toHaveBeenCalled();
      await user.click(low);
      await user.clear(low);
      await user.type(low, "2");
      await user.tab();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith([2, 4]);
    });

    it("Esc on an edited field reverts without writing; on an unedited field it bubbles", async () => {
      const user = userEvent.setup();
      const { onChange, low } = setup();
      const outer = vi.fn();
      document.addEventListener("keydown", (e) => e.key === "Escape" && outer());
      await user.click(low);
      await user.keyboard("{Escape}");
      expect(outer).toHaveBeenCalledTimes(1);
      await user.click(low);
      await user.clear(low);
      await user.type(low, "3");
      await user.keyboard("{Escape}");
      expect(outer).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled();
      expect(low.value).toBe("1.000");
    });

    it("reverts invalid input instead of writing", async () => {
      const user = userEvent.setup();
      const { onChange, low } = setup();
      await user.clear(low);
      await user.type(low, "4");
      await user.tab();
      expect(onChange).not.toHaveBeenCalled();
      expect(low.value).toBe("1.000");
    });

    it("follows an outside change (undo) over half-typed text", () => {
      const onChange = vi.fn();
      const { rerender } = render(
        <EdsSpectrumZoomBar range={[1, 4]} bounds={[0, 10]} minSpan={0.1} unit="keV" onChange={onChange} />,
      );
      const low = screen.getByLabelText("View energy low") as HTMLInputElement;
      fireEvent.focus(low);
      fireEvent.change(low, { target: { value: "7" } });
      rerender(
        <EdsSpectrumZoomBar range={[2, 4]} bounds={[0, 10]} minSpan={0.1} unit="keV" onChange={onChange} />,
      );
      expect(low.value).toBe("2.000");
    });
  });
});
