import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULTS, savePrefs } from "../../lib/prefs";

import type { ImageMeta } from "../../lib/api";
import { useStageInfo } from "../../store/stage";
import { useViewer } from "../../store/viewer";
import { FloatTools, TOOLS_BOTTOM_VAR, ZoomChip } from "./FloatTools";

const image = {
  id: "a",
  name: "a.tif",
  kind: "image",
  shape: [10, 10],
  dtype: "uint8",
  pixel_size: null,
  pixel_unit: "",
  meta: {},
} as ImageMeta;

beforeEach(() => {
  useViewer.setState({
    activeId: "a",
    order: ["a"],
    images: { a: image },
    measures: {},
    captureMode: "none",
    panTool: false,
  });
  useStageInfo.setState({ zoom: 1 });
});

describe("FloatTools accessibility", () => {
  it("names glyph-only controls and exposes toggle state", () => {
    render(<FloatTools />);
    expect(
      screen.getByRole("toolbar", { name: "Image and measurement tools" }),
    ).toBeVisible();
    const rotate = screen.getByRole("button", { name: "Rotate 90° CCW" });
    expect(rotate).toBeVisible();
    expect(rotate.querySelector("svg.fvd-icon")).not.toBeNull();

    const hand = screen.getByRole("button", { name: "Hand tool" });
    expect(hand).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(hand);
    expect(hand).toHaveAttribute("aria-pressed", "true");

    expect(screen.getByRole("button", { name: "Side-by-side compare" })).toBeDisabled();
  });

  it("gives the zoom controls useful names", () => {
    render(<ZoomChip onZoom={() => undefined} />);
    const out = screen.getByRole("button", { name: "Zoom out" });
    const inside = screen.getByRole("button", { name: "Zoom in" });
    expect(out.querySelector("svg.fvd-icon")).not.toBeNull();
    expect(inside.querySelector("svg.fvd-icon")).not.toBeNull();
  });

  it("every tipped toolbar button carries an explanatory detail", () => {
    // the old Record<string, string> lookup typed missing entries away — the
    // transform buttons shipped without details for months
    render(<FloatTools />);
    const tipped = screen
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("data-tip"));
    expect(tipped.length).toBeGreaterThanOrEqual(16);
    for (const b of tipped) {
      expect(b).toHaveAttribute("data-tip-detail");
    }
  });

  it("moves the compare tip to a hoverable wrapper while disabled, with the why", () => {
    render(<FloatTools />); // default store: one image → compare unavailable
    const btn = screen.getByRole("button", { name: "Side-by-side compare" });
    expect(btn).toBeDisabled();
    // a disabled control swallows pointer events, so the tip must NOT live on
    // the button — the wrapper is what the browser lets the pointer reach
    expect(btn).not.toHaveAttribute("data-tip");
    expect(btn.parentElement).toHaveAttribute("data-tip", "Side-by-side compare");
    expect(btn.parentElement).toHaveAttribute(
      "data-tip-detail",
      "Open at least two images to compare side-by-side.",
    );
  });

  it("keeps the compare tip on the focusable button when enabled", () => {
    useViewer.setState({ order: ["a", "b"] });
    render(<FloatTools />);
    const btn = screen.getByRole("button", { name: "Side-by-side compare" });
    expect(btn).toBeEnabled();
    expect(btn).toHaveAttribute("data-tip", "Side-by-side compare");
    expect(btn).toHaveAttribute(
      "data-tip-detail",
      "Open loaded images in linked panes for visual comparison.",
    );
    expect(btn.parentElement).not.toHaveAttribute("data-tip");
  });
});

describe("FloatTools text labels", () => {
  it("adds no label markup by default", () => {
    localStorage.clear();
    const { container } = render(<FloatTools />);
    expect(container.querySelector(".fvd-tool-label")).toBeNull();
    expect(container.querySelector(".fvd-float-tools--labels")).toBeNull();
  });

  it("shows visible text labels when the pref is on; aria-label unchanged", () => {
    savePrefs({ ...DEFAULTS, showToolbarLabels: true });
    render(<FloatTools />);
    const hand = screen.getByRole("button", { name: "Hand tool" });
    expect(hand.querySelector(".fvd-tool-label")?.textContent).toBe("Hand tool");
    expect(hand).toHaveAttribute("aria-label", "Hand tool");
  });
});

describe("FloatTools extent", () => {
  afterEach(() => vi.restoreAllMocks());

  // jsdom has no layout, so fake the two rects the publisher reads: the
  // stage (parent) starts at y=40 and the toolbar ends at toolbarBottom.
  function mockRects(toolbarBottom: number) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const isTools = this.getAttribute("role") === "toolbar";
        return { top: isTools ? 0 : 40, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0,
          bottom: isTools ? toolbarBottom : 900, toJSON: () => ({}) } as DOMRect;
      },
    );
  }

  it("publishes the toolbar's bottom edge, relative to the stage, on the stage", () => {
    mockRects(218.2);
    render(
      <div data-testid="stage">
        <FloatTools />
      </div>,
    );
    // 218.2 - 40, rounded up
    expect(
      screen.getByTestId("stage").style.getPropertyValue(TOOLS_BOTTOM_VAR),
    ).toBe("179px");
  });

  it("clears the variable when the toolbar unmounts", () => {
    mockRects(100);
    const { unmount } = render(
      <div data-testid="stage">
        <FloatTools />
      </div>,
    );
    const stage = screen.getByTestId("stage");
    expect(stage.style.getPropertyValue(TOOLS_BOTTOM_VAR)).toBe("60px");
    unmount();
    expect(stage.style.getPropertyValue(TOOLS_BOTTOM_VAR)).toBe("");
  });
});
