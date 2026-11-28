// A pending edited draft must not be lost when its field unmounts (a blur is
// not dispatched for a removed node).

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useViewer } from "../../store/viewer";
import NumField from "./NumField";
import ScaleBarCard from "./ScaleBarCard";

describe("NumField unmount commit", () => {
  it("commits an edited draft when unmounted without blur", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const { unmount } = render(<NumField value={1} onCommit={onCommit} />);
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "7");
    expect(onCommit).not.toHaveBeenCalled();
    unmount();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(7);
  });

  it("does not commit after Esc reverted, an unedited field, or invalid text", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const a = render(<NumField value={1} onCommit={onCommit} />);
    await user.click(screen.getByRole("spinbutton"));
    a.unmount();
    const b = render(<NumField value={1} onCommit={onCommit} />);
    await user.clear(screen.getByRole("spinbutton"));
    await user.type(screen.getByRole("spinbutton"), "9");
    await user.keyboard("{Escape}");
    b.unmount();
    const c = render(<NumField value={1} onCommit={onCommit} validate={(v) => (v < 5 ? null : "no")} />);
    await user.clear(screen.getByRole("spinbutton"));
    await user.type(screen.getByRole("spinbutton"), "8");
    c.unmount();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not double-commit when blur already committed", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    const { unmount } = render(<NumField value={1} onCommit={onCommit} />);
    await user.clear(screen.getByRole("spinbutton"));
    await user.type(screen.getByRole("spinbutton"), "4");
    await user.tab();
    unmount();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("ScaleBarCard unmount commit", () => {
  const img = {
    id: "img", name: "a.dm4", kind: "image", shape: [200, 300], dtype: "float32",
    pixel_size: 1, pixel_unit: "nm", value_unit: "", n_channels: null,
    energy_first: null, energy_last: null, energy_units: "", stage_tilt_deg: null, meta: {},
  } as unknown as ImageMeta;
  beforeEach(() => {
    useViewer.setState({ images: { img }, order: ["img"], activeId: "img", scaleBars: {} });
  });

  it("stores typed length text when the card unmounts mid-edit", () => {
    const { unmount } = render(<ScaleBarCard />);
    fireEvent.click(screen.getByText("Scale Bar"));
    fireEvent.change(screen.getByPlaceholderText("auto"), { target: { value: "40" } });
    unmount();
    expect(useViewer.getState().scaleBars.img?.lengthPhys).toBe(40);
  });
});
