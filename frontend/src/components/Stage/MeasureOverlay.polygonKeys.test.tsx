// Keyboard editing of polygon / lasso measures, driven through the REAL
// MeasureOverlay and the REAL global hotkeys (useAppHotkeys): arrows move the
// polygon or the selected vertex, [ ] I Delete edit vertices, Esc peels the
// vertex before the selection, and with no polygon selected the global
// shortcuts behave as before. Geometry: a 100x100 image, so one step is 0.01.

import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { useAppHotkeys } from "../../hooks/useAppHotkeys";
import { fitView } from "../../lib/geometry";
import { useViewer, type Measure } from "../../store/viewer";
import MeasureOverlay from "./MeasureOverlay";

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});

const IMG = { w: 100, h: 100 };
const VP = { w: 400, h: 400 };
const stageRef = { current: null };
const SQUARE: Measure["pts"] = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

function Harness() {
  useAppHotkeys({ stageRef });
  return (
    <div className="stage">
      <MeasureOverlay
        imageId="img1"
        pixelSize={0.5}
        pixelUnit="nm"
        view={fitView(IMG, VP)}
        img={IMG}
        vp={VP}
        pending={null}
      />
    </div>
  );
}

const pts = () => useViewer.getState().measures.img1[0].pts;
const key = (k: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
  act(() => {
    fireEvent.keyDown(target, { key: k, ...init });
  });

function setup(kind: Measure["kind"] = "polygon", selected: string | null = "m1") {
  useViewer.setState({
    measures: { img1: [{ id: "m1", kind, pts: SQUARE }] },
    selectedMeasure: selected,
    selectedMulti: [],
    undoStack: [],
    redoStack: [],
    captureMode: "none",
    shorts: false,
    cmdk: false,
    activeId: "img1",
    order: ["img1", "img2"],
    selected: ["img1"],
    status: "",
  });
  return render(<Harness />);
}

describe("polygon keyboard editing", () => {
  let view: ReturnType<typeof render>;
  afterEach(() => view?.unmount());
  beforeEach(() => {
    view = setup();
  });

  it("ArrowRight moves every point by one image pixel, Shift by ten, calibration ignored", () => {
    key("ArrowRight");
    expect(pts()[0].x).toBeCloseTo(0.21);
    expect(pts()[2].x).toBeCloseTo(0.81);
    expect(pts()[0].y).toBeCloseTo(0.2);
    key("ArrowDown", { shiftKey: true });
    expect(pts()[0].y).toBeCloseTo(0.3);
    key("ArrowUp");
    expect(pts()[0].y).toBeCloseTo(0.29);
    expect(useViewer.getState().activeId).toBe("img1");
  });

  it("clamps at the image edge without squeezing the shape", () => {
    for (let i = 0; i < 4; i++) key("ArrowRight", { shiftKey: true });
    expect(Math.max(...pts().map((p) => p.x))).toBeCloseTo(1);
    expect(pts()[1].x - pts()[0].x).toBeCloseTo(0.6);
  });

  it("] then ArrowUp moves only that vertex, and the vertex is highlighted", () => {
    key("]");
    expect(view.container.querySelector("[data-vertex-selected]")).not.toBeNull();
    expect(useViewer.getState().status).toContain("vertex 1 of 4");
    key("ArrowUp");
    expect(pts()[0].y).toBeCloseTo(0.19);
    expect(pts()[1].y).toBeCloseTo(0.2);
    key("[");
    expect(view.container.querySelector("[data-vertex-selected]")).toBeNull();
  });

  it("clicking a vertex selects it for the keys", () => {
    const handles = view.container.querySelectorAll("svg > g > g");
    fireEvent.pointerDown(handles[2], { pointerId: 1, clientX: 320, clientY: 320 });
    fireEvent.pointerUp(handles[2], { pointerId: 1 });
    key("ArrowLeft");
    expect(pts()[2].x).toBeCloseTo(0.79);
    expect(pts()[3].x).toBeCloseTo(0.2);
  });

  it("I inserts a vertex at the edge midpoint after the selected one", () => {
    key("]");
    key("i");
    expect(pts()).toHaveLength(5);
    expect(pts()[1].x).toBeCloseTo(0.5);
    expect(pts()[1].y).toBeCloseTo(0.2);
    // the new vertex is now the selected one
    key("ArrowDown");
    expect(pts()[1].y).toBeCloseTo(0.21);
  });

  it("Delete removes the selected vertex but never goes below three; with none selected it deletes the measure", () => {
    key("]");
    key("Delete");
    expect(pts()).toHaveLength(3);
    expect(useViewer.getState().measures.img1).toHaveLength(1);
    key("]");
    key("Delete");
    expect(pts()).toHaveLength(3);
    expect(useViewer.getState().status).toContain("at least 3");
    expect(useViewer.getState().measures.img1).toHaveLength(1);
  });

  it("Delete with no vertex selected deletes the whole measure as before", () => {
    key("Delete");
    expect(useViewer.getState().measures.img1).toHaveLength(0);
  });

  it("Esc clears the vertex first, then falls through to deselect the measure", () => {
    key("]");
    key("Escape");
    expect(view.container.querySelector("[data-vertex-selected]")).toBeNull();
    expect(useViewer.getState().selectedMeasure).toBe("m1");
    key("Escape");
    expect(useViewer.getState().selectedMeasure).toBeNull();
  });

  it("one undo reverts a whole run of nudges; redo reapplies it", () => {
    key("ArrowRight");
    key("ArrowRight");
    key("ArrowRight", { shiftKey: true });
    expect(useViewer.getState().undoStack).toHaveLength(1);
    expect(pts()[0].x).toBeCloseTo(0.32);
    act(() => void useViewer.getState().undo());
    expect(pts()).toEqual(SQUARE);
    act(() => void useViewer.getState().redo());
    expect(pts()[0].x).toBeCloseTo(0.32);
  });

  it("a nudge after an undo starts a fresh undo step", () => {
    key("ArrowRight");
    act(() => void useViewer.getState().undo());
    key("ArrowRight");
    expect(useViewer.getState().undoStack).toHaveLength(1);
    expect(pts()[0].x).toBeCloseTo(0.21);
  });

  it("vertex edits and whole moves are separate undo steps", () => {
    key("ArrowRight");
    key("]");
    key("ArrowRight");
    expect(useViewer.getState().undoStack).toHaveLength(2);
  });

  it("leaves keys alone while a text field has focus", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    key("ArrowRight", {}, input);
    expect(pts()).toEqual(SQUARE);
    input.remove();
  });

  it("leaves keys alone while a modal dialog is open", () => {
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    dlg.setAttribute("aria-modal", "true");
    document.body.appendChild(dlg);
    key("ArrowRight");
    expect(pts()).toEqual(SQUARE);
    dlg.remove();
  });

  it("describes the shortcuts on the measure layer while a polygon is selected", () => {
    const layer = view.container.querySelector("svg.fvd-measure-layer")!;
    expect(layer.getAttribute("aria-description")).toContain("Arrow keys");
  });
});

describe("without a polygon selected", () => {
  it("ArrowRight still cycles images", () => {
    const v = setup("polygon", null);
    key("ArrowRight");
    expect(useViewer.getState().activeId).toBe("img2");
    expect(pts()).toEqual(SQUARE);
    v.unmount();
  });

  it("a selected non-polygon measure is not intercepted", () => {
    const v = setup("distance", "m1");
    key("ArrowRight");
    expect(useViewer.getState().activeId).toBe("img2");
    expect(view_attr(v)).toBeNull();
    v.unmount();
  });

  it("works for a lasso too", () => {
    const v = setup("lasso", "m1");
    key("ArrowRight");
    expect(pts()[0].x).toBeCloseTo(0.21);
    v.unmount();
  });
});

const view_attr = (v: ReturnType<typeof render>) =>
  v.container.querySelector("svg.fvd-measure-layer")!.getAttribute("aria-description");
