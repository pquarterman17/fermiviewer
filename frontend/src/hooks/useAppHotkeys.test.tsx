import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../store/viewer";
import { useAppHotkeys } from "./useAppHotkeys";

const stageRef = { current: null };

function press(target: Element, init: KeyboardEventInit): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

describe("useAppHotkeys", () => {
  let unmount: () => void;
  beforeEach(() => {
    useViewer.setState({ captureMode: "none", activeId: null, order: ["a", "b", "c"] });
    unmount = renderHook(() => useAppHotkeys({ stageRef })).unmount;
  });
  afterEach(() => {
    unmount();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("does not run a key a focused control already handled", () => {
    const cycle = vi.fn();
    useViewer.setState({ cycleImage: cycle });
    const btn = document.createElement("button");
    btn.addEventListener("keydown", (e) => e.preventDefault());
    document.body.appendChild(btn);
    press(btn, { key: "ArrowDown" });
    expect(cycle).not.toHaveBeenCalled();
  });

  it("does not arm a tool on Alt+letter", () => {
    press(document.body, { key: "d", altKey: true });
    expect(useViewer.getState().captureMode).toBe("none");
    press(document.body, { key: "d" });
    expect(useViewer.getState().captureMode).toBe("distance");
  });

  it("does not close images on Shift+Delete or Alt+Backspace", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    useViewer.setState({ activeId: "a" });
    press(document.body, { key: "Delete", shiftKey: true });
    press(document.body, { key: "Backspace", altKey: true });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("ignores Delete from a button inside a tool window", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    useViewer.setState({ activeId: "a" });
    const win = document.createElement("div");
    win.className = "fvd-tool-window";
    const btn = document.createElement("button");
    win.appendChild(btn);
    document.body.appendChild(win);
    press(btn, { key: "Delete" });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("one Escape closes one layer: shortcuts, tool, compare, then selection", () => {
    useViewer.setState({
      shorts: true,
      captureMode: "distance",
      compareSet: ["a", "b"],
      selectedMulti: ["a"],
    });
    const state = () => useViewer.getState();
    press(document.body, { key: "Escape" });
    expect(state().shorts).toBe(false);
    expect(state().captureMode).toBe("distance");
    press(document.body, { key: "Escape" });
    expect(state().captureMode).toBe("none");
    expect(state().compareSet).not.toBeNull();
    press(document.body, { key: "Escape" });
    expect(state().compareSet).toBeNull();
    expect(state().selectedMulti).toEqual(["a"]);
    press(document.body, { key: "Escape" });
    expect(state().selectedMulti).toEqual([]);
  });

  it("leaves Escape in a text field alone", () => {
    useViewer.setState({ captureMode: "distance" });
    const input = document.createElement("input");
    document.body.appendChild(input);
    press(input, { key: "Escape" });
    expect(useViewer.getState().captureMode).toBe("distance");
  });

  it("redoes on Ctrl+Y", () => {
    const redo = vi.fn(() => null);
    useViewer.setState({ redo });
    press(document.body, { key: "y", ctrlKey: true });
    expect(redo).toHaveBeenCalledTimes(1);
  });
});
