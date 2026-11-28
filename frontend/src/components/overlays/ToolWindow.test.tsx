// ToolWindow frame behaviour, driven through ToolWindows (the real entry point):
// focus return on close, viewport clamp, pointercancel, edge handles, the
// expanded-mode Escape listener and the window's accessible semantics.

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../../store/viewer";
import ToolWindows from "./ToolWindows";

vi.mock("../workshops/ColorOverlayWorkshop", () => ({
  default: () => <div>Overlay content</div>,
}));
vi.mock("../workshops/ProjectResultsWorkshop", () => ({
  default: () => <div>Results content</div>,
}));
vi.mock("../workshops/ElementalWorkshop", () => ({
  default: () => <input aria-label="Workshop field" />,
}));

const realW = window.innerWidth;
const realH = window.innerHeight;

function setViewport(width: number, height: number) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

function frame(): HTMLElement {
  return document.querySelector(".fvd-tool-window") as HTMLElement;
}

/** jsdom has no layout: give the frame the box its inline style describes. */
function measure(x: number, y: number, width: number, height: number) {
  vi.spyOn(frame(), "getBoundingClientRect").mockReturnValue({
    x, y, width, height, top: y, left: x, right: x + width, bottom: y + height,
    toJSON: () => ({}),
  });
}

beforeEach(() => {
  localStorage.clear();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  useViewer.setState({ tools: [] });
});

afterEach(() => {
  Object.assign(window, { innerWidth: realW, innerHeight: realH });
});

describe("ToolWindow focus return", () => {
  it("gives focus back to the control that opened the tool when it is closed", async () => {
    function Launcher() {
      const openTool = useViewer((s) => s.openTool);
      return <button onClick={() => openTool("overlay")}>Open overlay</button>;
    }
    render(
      <>
        <Launcher />
        <ToolWindows />
      </>,
    );
    const opener = screen.getByRole("button", { name: "Open overlay" });
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByText("Overlay content")).toBeVisible();
    // A real click on the close button moves focus onto it first.
    const close = screen.getByRole("button", { name: /^Close/ });
    close.focus();
    fireEvent.click(close);
    expect(screen.queryByText("Overlay content")).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("ToolWindow size", () => {
  it("clamps to the viewport when the viewport shrinks", () => {
    // Results opens 580 wide; at x=10 it overflows a 500px viewport.
    useViewer.setState({ tools: [{ kind: "results", x: 10, y: 20, z: 1 }] });
    render(<ToolWindows />);
    setViewport(500, 400);
    expect(parseFloat(frame().style.width)).toBeLessThanOrEqual(500 - 10 - 8);
  });

  it("stops resizing on pointercancel", () => {
    useViewer.setState({ tools: [{ kind: "overlay", x: 10, y: 20, z: 1 }] });
    render(<ToolWindows />);
    measure(10, 20, 360, 300);
    const grip = screen.getByRole("separator", { name: /Resize/ });
    fireEvent.pointerDown(grip, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 150, clientY: 100, pointerId: 1 });
    const widened = frame().style.width;
    fireEvent.pointerCancel(grip, { pointerId: 1 });
    fireEvent.pointerMove(grip, { clientX: 250, clientY: 100, pointerId: 1 });
    expect(frame().style.width).toBe(widened);
  });

  it("resizes from the west edge, keeping the right edge fixed", () => {
    useViewer.setState({ tools: [{ kind: "overlay", x: 400, y: 20, z: 1 }] });
    render(<ToolWindows />);
    const handle = document.querySelector('[data-resize-edge="w"]') as HTMLElement;
    expect(handle).not.toBeNull();
    const startWidth = parseFloat(frame().style.width);
    measure(400, 20, startWidth, 300);
    fireEvent.pointerDown(handle, { clientX: 400, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 350, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(parseFloat(frame().style.width)).toBe(startWidth + 50);
    expect(useViewer.getState().tools[0].x).toBe(350);
  });
});

describe("ToolWindow keyboard", () => {
  it("does not leave full-workspace mode when Escape is pressed in a field", async () => {
    useViewer.setState({ tools: [{ kind: "eds", x: 10, y: 20, z: 1 }] });
    render(<ToolWindows />);
    fireEvent.click(screen.getByRole("button", { name: /Use full workspace/ }));
    const field = await screen.findByLabelText("Workshop field");
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(frame()).toHaveClass("expanded");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(frame()).not.toHaveClass("expanded");
  });
});

describe("ToolWindow semantics", () => {
  it("is a labelled dialog with a named close button", () => {
    useViewer.setState({ tools: [{ kind: "overlay", x: 10, y: 20, z: 1 }] });
    render(<ToolWindows />);
    const dialog = screen.getByRole("dialog", { name: "Color Overlay" });
    expect(dialog).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Close Color Overlay" }),
    ).toBeVisible();
  });
});
