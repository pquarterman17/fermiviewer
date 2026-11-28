// The shared context-menu shell (item 7 of plans/QUANTIZED_PORT_PLAN.md):
// every right-click menu must stay on screen, be a real role="menu" with
// arrow-key navigation, and own Escape (closing the menu without clearing the
// selection behind it). Each test drives a menu through its real entry point:
// the stage scale-bar menu, the measure overlay's right-click, the filmstrip.

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppHotkeys } from "../../hooks/useAppHotkeys";
import type { ImageMeta } from "../../lib/api";
import { fitView } from "../../lib/geometry";
import ContextMenuShell from "./ContextMenuShell";
import { useViewer, type Measure } from "../../store/viewer";
import Filmstrip from "../Library/Filmstrip";
import MeasureOverlay from "../Stage/MeasureOverlay";
import { ScaleBarCtxMenu } from "../Stage/StageCtxMenu";

beforeEach(() => {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => vi.restoreAllMocks());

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

const IMG = { w: 100, h: 100 };
const VP = { w: 400, h: 400 };
const RING: Measure = {
  id: "m1",
  kind: "polygon",
  pts: [
    { x: 0.2, y: 0.2 },
    { x: 0.8, y: 0.2 },
    { x: 0.8, y: 0.8 },
    { x: 0.2, y: 0.8 },
  ],
};

function mockMenuSize(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

function Hotkeys() {
  useAppHotkeys({ stageRef: { current: null } });
  return null;
}

/** Each entry opens one menu at (x, y) through its real entry point. */
const openers: Record<string, (x: number, y: number) => void> = {
  "scale-bar menu": (x, y) => {
    render(<ScaleBarCtxMenu x={x} y={y} onClose={() => {}} />);
  },
  "measure menu": (x, y) => {
    useViewer.setState({ measures: { img1: [RING] }, selectedMeasure: null });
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
    fireEvent.contextMenu(container.querySelector("polygon")!, {
      clientX: x,
      clientY: y,
    });
  },
  "filmstrip menu": (x, y) => {
    useViewer.setState({
      order: ["a"],
      activeId: "a",
      images: { a: meta("a") },
      selected: [],
      imageGroups: [],
    });
    render(<Filmstrip />);
    fireEvent.contextMenu(screen.getAllByRole("option")[0], {
      clientX: x,
      clientY: y,
    });
  },
};

describe.each(Object.keys(openers))("%s placement", (name) => {
  it("flips/clamps into the viewport when opened at the bottom-right corner", () => {
    mockMenuSize(220, 300);
    openers[name](window.innerWidth - 4, window.innerHeight - 4);
    const menu = screen.getByRole("menu");
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(
      window.innerWidth - 220,
    );
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(
      window.innerHeight - 300,
    );
  });

  it("caps a menu taller than the viewport and lets it scroll", () => {
    mockMenuSize(220, window.innerHeight + 400);
    openers[name](10, 10);
    const menu = screen.getByRole("menu");
    expect(parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(
      window.innerHeight,
    );
    expect(parseFloat(menu.style.top)).toBeGreaterThanOrEqual(0);
  });
});

describe.each(["scale-bar menu", "measure menu"])("%s keyboard", (name) => {
  it("is a role=menu whose items arrow keys walk, and Esc leaves the selection alone", () => {
    useViewer.setState({ selectedMulti: ["a", "b"] });
    render(<Hotkeys />);
    openers[name](20, 20);
    const menu = screen.getByRole("menu");
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(1);

    // opening moves focus into the menu; arrows walk it, wrapping
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(items[items.length - 1]);

    // Esc closes THE MENU only
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(useViewer.getState().selectedMulti).toEqual(["a", "b"]);
  });
});

describe("scale-bar menu Esc", () => {
  it("calls onClose", () => {
    const onClose = vi.fn();
    render(<ScaleBarCtxMenu x={5} y={5} onClose={onClose} />);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ContextMenuShell horizontal arrows", () => {
  it("swallows ArrowLeft/Right so they cannot cycle images", () => {
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    render(
      <ContextMenuShell x={0} y={0} ariaLabel="m" className="c" onClose={() => {}}>
        <button role="menuitem">One</button>
      </ContextMenuShell>,
    );
    const item = screen.getByRole("menuitem");
    item.focus();
    fireEvent.keyDown(item, { key: "ArrowLeft" });
    fireEvent.keyDown(item, { key: "ArrowRight" });
    window.removeEventListener("keydown", seen);
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("choosing a menu item restores focus to the opener", () => {
  it("scale-bar menu", () => {
    const { container } = render(
      <>
        <button>Opener</button>
      </>,
    );
    const opener = container.querySelector("button")!;
    opener.focus();
    function Host() {
      const [open, setOpen] = useState(true);
      return open ? <ScaleBarCtxMenu x={5} y={5} onClose={() => setOpen(false)} /> : null;
    }
    render(<Host />);
    expect(document.activeElement).not.toBe(opener);
    fireEvent.click(screen.getByRole("menuitem", { name: /Scale Bar/ }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("measure menu", () => {
    useViewer.setState({ measures: { img1: [RING] }, selectedMeasure: null });
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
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
    fireEvent.contextMenu(container.querySelector("polygon")!, { clientX: 20, clientY: 20 });
    expect(screen.getByRole("menu")).toBeVisible();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
