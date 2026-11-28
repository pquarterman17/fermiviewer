// Dragging and viewport shrinking must keep the title bar reachable.

import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../../store/viewer";
import ToolWindows from "./ToolWindows";

vi.mock("../workshops/ColorOverlayWorkshop", () => ({ default: () => <div>Overlay content</div> }));

const realW = window.innerWidth;
const realH = window.innerHeight;

function setViewport(width: number, height: number) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

const tool = () => useViewer.getState().tools[0];
const title = () => document.querySelector(".fvd-tool-title") as HTMLElement;

function dragTo(x: number, y: number) {
  // grab at the title's (offset 0,0 from the window origin) and move
  const t = tool();
  fireEvent.pointerDown(title(), { pointerId: 1, clientX: t.x, clientY: t.y });
  fireEvent.pointerMove(title(), { pointerId: 1, clientX: x, clientY: y });
  fireEvent.pointerUp(title(), { pointerId: 1, clientX: x, clientY: y });
}

beforeEach(() => {
  localStorage.clear();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  useViewer.setState({ tools: [{ kind: "overlay", x: 100, y: 100, z: 1 }] });
  setViewport(1024, 768);
});
afterEach(() => {
  Object.assign(window, { innerWidth: realW, innerHeight: realH });
});

describe("ToolWindow position clamp", () => {
  it("keeps the title bar below the menu bar when dragged to the top-left", () => {
    render(<ToolWindows />);
    dragTo(0, 0);
    expect(tool().x).toBe(0);
    expect(tool().y).toBeGreaterThanOrEqual(34);
  });

  it("keeps the title bar on screen when dragged past the right/bottom edges", () => {
    render(<ToolWindows />);
    dragTo(5000, 5000);
    expect(tool().x).toBeLessThan(1024);
    expect(tool().x).toBeGreaterThan(1024 - 400);
    expect(tool().y).toBeLessThanOrEqual(768 - 34);
    expect(tool().y).toBeGreaterThan(768 - 100);
  });

  it("re-clamps the position when the viewport shrinks", () => {
    useViewer.setState({ tools: [{ kind: "overlay", x: 880, y: 390, z: 1 }] });
    render(<ToolWindows />);
    setViewport(700, 500);
    expect(tool().x).toBeLessThan(700);
    expect(tool().y).toBeLessThanOrEqual(500 - 34);
    expect(tool().x + 100).toBeLessThan(700 + 1);
  });
});
