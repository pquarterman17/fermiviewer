// Disabled entries in the right-click menus (item 4): focusable, inert,
// aria-disabled, with the reason as title and accessible description.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { fitView } from "../../lib/geometry";
import { useViewer, type Measure } from "../../store/viewer";
import Filmstrip from "../Library/Filmstrip";
import MeasureOverlay from "../Stage/MeasureOverlay";

const meta = (id: string): ImageMeta => ({
  id,
  name: `${id}.dm4`,
  kind: "image",
  shape: [10, 10],
  dtype: "uint8",
  pixel_size: null,
  pixel_unit: "px",
  value_unit: "",
  n_channels: null,
  energy_first: null,
  energy_last: null,
  energy_units: "",
  stage_tilt_deg: null,
  meta: {},
});

describe("filmstrip menu disabled entries", () => {
  it("Compare selected is focusable, inert and says why", () => {
    useViewer.setState({
      order: ["a"],
      activeId: "a",
      images: { a: meta("a") },
      selected: ["a"],
      imageGroups: [],
      compareSet: null,
    });
    render(<Filmstrip />);
    fireEvent.contextMenu(screen.getAllByRole("option")[0]);
    const first = screen.getByRole("menuitem", { name: "Show in stage" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const off = screen.getByRole("menuitem", { name: "Compare selected" });
    expect(off).toHaveFocus();
    expect(off).toHaveAttribute("aria-disabled", "true");
    expect(off).not.toBeDisabled();
    expect(off.getAttribute("title")).toMatch(/two or more/i);
    expect(off).toHaveAccessibleDescription(off.getAttribute("title")!);

    fireEvent.click(off);
    // inert: the menu is still open and nothing started comparing
    expect(screen.getByRole("menu", { name: "Image actions" })).toBeVisible();
    expect(useViewer.getState().compareSet).toBeNull();
  });
});

describe("annotation menu disabled entries", () => {
  it("the Units group on an uncalibrated image is focusable and gives its reason", () => {
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    const ring: Measure = {
      id: "m1",
      kind: "polygon",
      pts: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
    };
    useViewer.setState({ measures: { img1: [ring] }, selectedMeasure: null });
    const IMG = { w: 100, h: 100 };
    const VP = { w: 400, h: 400 };
    const { container } = render(
      <MeasureOverlay
        imageId="img1"
        pixelSize={null}
        pixelUnit="px"
        view={fitView(IMG, VP)}
        img={IMG}
        vp={VP}
        pending={null}
      />,
    );
    fireEvent.contextMenu(container.querySelector("polygon")!);
    const auto = screen.getByRole("menuitem", { name: "Auto" });
    expect(auto).toHaveAttribute("aria-disabled", "true");
    expect(auto).not.toBeDisabled();
    auto.focus();
    expect(auto).toHaveFocus();
    expect(auto).toHaveAccessibleDescription(/uncalibrated/);
  });
});
