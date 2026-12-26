// Delete acts only on measures the user can see as selected (the Delete half
// of quantized UX-022). Driven through the REAL global hotkeys and the REAL
// measure overlay, mounted as the app mounts it: one overlay for the active
// image, and none while the overlay compare views (split / flicker /
// subtract) replace the stage.
//
// `selectedMulti` is what a shift-drag marquee on the stage leaves in the
// store; it is set directly here because the marquee itself needs a laid-out
// stage. Nothing clears it when the active image changes or compare starts.

import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import MeasureOverlay from "../components/Stage/MeasureOverlay";
import { fitView } from "../lib/geometry";
import { useViewer, type Measure } from "../store/viewer";
import { useAppHotkeys } from "./useAppHotkeys";

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});

const IMG = { w: 100, h: 100 };
const VP = { w: 400, h: 400 };
const ring = (id: string, x0: number): Measure => ({
  id,
  kind: "polygon",
  pts: [
    { x: x0, y: 0.2 },
    { x: x0 + 0.2, y: 0.2 },
    { x: x0 + 0.2, y: 0.6 },
    { x: x0, y: 0.6 },
  ],
});

function Harness() {
  useAppHotkeys({ stageRef: { current: null } });
  const activeId = useViewer((s) => s.activeId);
  const overlayCompare = useViewer(
    (s) => s.compareSet !== null && s.compareMode !== "sidebyside",
  );
  if (!activeId || overlayCompare) return <div className="stage" />;
  return (
    <div className="stage">
      <MeasureOverlay
        imageId={activeId}
        pixelSize={null}
        pixelUnit="px"
        view={fitView(IMG, VP)}
        img={IMG}
        vp={VP}
        pending={null}
      />
    </div>
  );
}

const state = () => useViewer.getState();
const ids = (image: string) => (state().measures[image] ?? []).map((m) => m.id);
const key = (k: string) =>
  act(() => {
    fireEvent.keyDown(document.body, { key: k });
  });

describe("Delete and the measure selection the user can see", () => {
  let view: ReturnType<typeof render>;
  let confirm: ReturnType<typeof vi.fn<() => boolean>>;
  beforeEach(() => {
    confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    useViewer.setState({
      order: ["a", "b", "c"],
      activeId: "a",
      selected: ["a"],
      images: {},
      measures: {
        a: [ring("a1", 0.1), ring("a2", 0.5)],
        b: [ring("b1", 0.3)],
        c: [ring("c1", 0.3)],
      },
      selectedMeasure: null,
      selectedMulti: ["a1", "a2"],
      undoStack: [],
      redoStack: [],
      captureMode: "none",
      compareSet: null,
      compareMode: "split",
      shorts: false,
      cmdk: false,
      status: "",
    });
    view = render(<Harness />);
  });
  afterEach(() => {
    view.unmount();
    vi.unstubAllGlobals();
  });

  it("deletes a marquee selection that is on screen (baseline)", () => {
    key("Delete");
    expect(ids("a")).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("deletes the measure selected on this image, not a marquee left on another image", () => {
    key("ArrowRight"); // next image; nothing on it shows as selected
    expect(state().activeId).toBe("b");
    act(() => state().setSelectedMeasure("b1"));
    key("Delete");
    expect(ids("b")).toEqual([]);
    expect(ids("a")).toEqual(["a1", "a2"]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a marquee left on another image does not switch the polygon keys off", () => {
    key("ArrowRight");
    act(() => state().setSelectedMeasure("b1"));
    key("ArrowRight"); // nudges b1; must not cycle to the next image
    expect(state().activeId).toBe("b");
    expect(state().measures.b[0].pts[0].x).toBeCloseTo(0.31);
  });

  it("does not delete measures while a compare view hides them", () => {
    act(() => state().startCompare(["a", "b"]));
    expect(state().compareSet).toEqual(["a", "b"]);
    expect(view.container.querySelector("polygon")).toBeNull();
    key("Delete");
    expect(ids("a")).toEqual(["a1", "a2"]);
    // with nothing showing as selected, Delete is the "close image" key: it
    // asks first, exactly as it does in a compare with no selection at all
    expect(confirm).toHaveBeenCalledOnce();
    expect(state().order).toEqual(["a", "b", "c"]);
  });

  it("does not delete a single selected measure while a compare view hides it", () => {
    useViewer.setState({ selectedMulti: [] });
    act(() => state().startCompare(["a", "b"]));
    // the selection can also be made from outside the stage (Results window)
    act(() => state().setSelectedMeasure("a1"));
    key("Delete");
    expect(ids("a")).toEqual(["a1", "a2"]);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("keeps a marquee held for another image when it deletes the measure selected here", () => {
    key("ArrowRight");
    act(() => state().setSelectedMeasure("b1"));
    key("Delete");
    expect(ids("b")).toEqual([]);
    // image a still draws a1 and a2 as selected when the user returns to it
    expect(state().selectedMulti).toEqual(["a1", "a2"]);
  });

  describe("side by side", () => {
    beforeEach(() => {
      // panes show a and b; the marquee was left on c, which no pane shows
      useViewer.setState({
        activeId: "b",
        selected: ["b"],
        compareSet: ["a", "b"],
        compareMode: "sidebyside",
        selectedMeasure: "b1",
        selectedMulti: ["c1"],
      });
    });

    it("deletes the measure selected on the active image on the first press", () => {
      key("Delete");
      expect(ids("b")).toEqual([]);
      expect(ids("c")).toEqual(["c1"]);
      expect(confirm).not.toHaveBeenCalled();
    });

    it("the arrows nudge that polygon", () => {
      key("ArrowRight");
      expect(state().measures.b[0].pts[0].x).toBeCloseTo(0.31);
    });

    it("a selection on a pane that is not the active image never becomes 'close image'", () => {
      // pane a shows a1 as selected while b is the active image
      useViewer.setState({ selectedMeasure: "a1", selectedMulti: [] });
      key("Delete");
      expect(confirm).not.toHaveBeenCalled();
      expect(state().order).toEqual(["a", "b", "c"]);
    });
  });
});
