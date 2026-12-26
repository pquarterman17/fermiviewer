// Enter and Escape inside a floating tool window, checked against quantized
// PR #2057 ("predictable Enter and Escape"). Driven through ToolWindows with
// the REAL global hotkeys and Escape ladder mounted. FermiViewer's windows do
// not close on Escape and have no default button; these pin that neither key
// does something the user did not ask for.

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAppHotkeys } from "../../hooks/useAppHotkeys";
import { useViewer } from "../../store/viewer";
import ToolWindows from "./ToolWindows";

vi.mock("../workshops/ElementalWorkshop", () => ({
  default: () => (
    <>
      <input aria-label="Workshop field" defaultValue="12" />
      <button type="button">Workshop action</button>
    </>
  ),
}));

function Harness() {
  useAppHotkeys({ stageRef: { current: null } });
  return <ToolWindows />;
}

const state = () => useViewer.getState();

beforeEach(() => {
  localStorage.clear();
  useViewer.setState({
    tools: [{ kind: "eds", x: 10, y: 20, z: 1 }],
    order: ["a", "b"],
    activeId: "a",
    selected: ["a"],
    measures: { a: [{ id: "m1", kind: "distance", pts: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] },
    selectedMeasure: "m1",
    selectedMulti: [],
    captureMode: "distance",
    compareSet: null,
    shorts: false,
    cmdk: false,
  });
});

describe("tool window Enter and Escape", () => {
  it("Escape in a field leaves the window, the armed tool and the selection alone", async () => {
    render(<Harness />);
    const field = await screen.findByLabelText("Workshop field");
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(state().tools).toHaveLength(1);
    expect(state().captureMode).toBe("distance");
    expect(state().selectedMeasure).toBe("m1");
  });

  it("Escape on a button never closes the window; it peels one layer behind it", async () => {
    render(<Harness />);
    const button = await screen.findByRole("button", { name: "Workshop action" });
    button.focus();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(state().tools).toHaveLength(1);
    // one Escape, one layer: the armed tool first, the selection is untouched
    expect(state().captureMode).toBe("none");
    expect(state().selectedMeasure).toBe("m1");
    fireEvent.keyDown(button, { key: "Escape" });
    expect(state().tools).toHaveLength(1);
    expect(state().selectedMeasure).toBeNull();
  });

  it("Enter in a field or on the frame runs nothing and closes nothing", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<Harness />);
    const field = await screen.findByLabelText("Workshop field");
    field.focus();
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter" });
    expect(state().tools).toHaveLength(1);
    expect(state().captureMode).toBe("distance");
    expect(state().measures.a).toHaveLength(1);
    expect(state().order).toEqual(["a", "b"]);
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("Delete on a button in the window does not delete the measure selected on the stage", async () => {
    render(<Harness />);
    const button = await screen.findByRole("button", { name: "Workshop action" });
    button.focus();
    fireEvent.keyDown(button, { key: "Delete" });
    expect(state().measures.a).toHaveLength(1);
  });
});
