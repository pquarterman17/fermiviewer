import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useAppHotkeys } from "../hooks/useAppHotkeys";
import { useViewer } from "../store/viewer";
import { onTabListKeyDown } from "./tabListKeys";

function Strip({ activate = true, vertical = false }: { activate?: boolean; vertical?: boolean }) {
  const [sel, setSel] = useState("a");
  return (
    <div
      role="tablist"
      aria-label="demo"
      aria-orientation={vertical ? "vertical" : undefined}
      onKeyDown={(e) => onTabListKeyDown(e, activate)}
    >
      {["a", "b", "c"].map((id) => (
        <button key={id} role="tab" aria-selected={sel === id} tabIndex={sel === id ? 0 : -1} onClick={() => setSel(id)}>
          {id}
        </button>
      ))}
    </div>
  );
}
const tab = (n: string) => screen.getByRole("tab", { name: n });

afterEach(() => useViewer.setState({ activeId: null, order: [], images: {} }));

describe("onTabListKeyDown", () => {
  it("steps with Left/Right, wraps, and moves focus with selection", () => {
    render(<Strip />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowRight" });
    expect(tab("b")).toHaveFocus();
    expect(tab("b")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tab("b"), { key: "ArrowLeft" });
    fireEvent.keyDown(tab("a"), { key: "ArrowLeft" });
    expect(tab("c")).toHaveFocus();
    fireEvent.keyDown(tab("c"), { key: "ArrowRight" });
    expect(tab("a")).toHaveFocus();
  });

  it("jumps with Home/End", () => {
    render(<Strip />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "End" });
    expect(tab("c")).toHaveFocus();
    fireEvent.keyDown(tab("c"), { key: "Home" });
    expect(tab("a")).toHaveFocus();
  });

  it("only moves focus (manual activation) when activate is false", () => {
    render(<Strip activate={false} />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowRight" });
    expect(tab("b")).toHaveFocus();
    expect(tab("a")).toHaveAttribute("aria-selected", "true");
  });

  it("leaves Up/Down to the app in a horizontal strip, uses them when vertical", () => {
    const { unmount } = render(<Strip />);
    tab("a").focus();
    expect(fireEvent.keyDown(tab("a"), { key: "ArrowDown" })).toBe(true);
    expect(tab("a")).toHaveFocus();
    unmount();
    render(<Strip vertical />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowDown" });
    expect(tab("b")).toHaveFocus();
  });

  it("ignores modified keys and prevents default only when it acts", () => {
    render(<Strip />);
    tab("a").focus();
    expect(fireEvent.keyDown(tab("a"), { key: "ArrowRight", ctrlKey: true })).toBe(true);
    expect(tab("a")).toHaveFocus();
    expect(fireEvent.keyDown(tab("a"), { key: "ArrowRight" })).toBe(false);
  });

  it("does not also trigger the global image-cycling hotkeys", () => {
    useViewer.setState({ order: ["x", "y", "z"], activeId: "x" });
    const { unmount } = renderHook(() => useAppHotkeys({ stageRef: { current: null } }));
    render(<Strip />);
    tab("a").focus();
    fireEvent.keyDown(tab("a"), { key: "ArrowRight" });
    expect(useViewer.getState().activeId).toBe("x");
    unmount();
  });
});
