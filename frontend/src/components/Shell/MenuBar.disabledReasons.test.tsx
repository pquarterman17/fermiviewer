// Every greyed-out entry in the real menu bar explains itself. Opens each top
// menu (and every submenu that can be opened) with nothing loaded and checks
// that each aria-disabled entry carries a reason as title.

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../../store/viewer";
import MenuBar from "./MenuBar";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  supportedExtensions: vi.fn(() => Promise.resolve([])),
}));

beforeEach(() => {
  useViewer.setState({
    order: [],
    activeId: null,
    images: {},
    selected: [],
    imageGroups: [],
    measures: {},
    undoStack: [],
    redoStack: [],
  });
});

describe("MenuBar disabled entries", () => {
  it("every greyed-out entry gives a reason", () => {
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    const bar = screen.getByRole("menubar");
    const tops = within(bar)
      .getAllByRole("menuitem")
      .filter((el) => el.parentElement?.classList.contains("fvd-menu-root"));
    expect(tops.length).toBeGreaterThan(3);
    const missing: string[] = [];
    let seenDisabled = 0;
    for (const top of tops) {
      fireEvent.click(top);
      // open every submenu we can reach
      for (let pass = 0; pass < 4; pass++) {
        for (const sub of Array.from(
          document.querySelectorAll<HTMLElement>(
            '.fvd-menu-dropdown [aria-haspopup="menu"]:not([aria-disabled="true"])',
          ),
        )) {
          if (sub.getAttribute("aria-expanded") !== "true") fireEvent.click(sub);
        }
      }
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>(
          '.fvd-menu-dropdown [role="menuitem"][aria-disabled="true"]',
        ),
      )) {
        seenDisabled++;
        if (!el.getAttribute("title")?.trim()) {
          missing.push(`${top.textContent} > ${el.textContent}`);
        }
      }
      fireEvent.click(top); // close
    }
    expect(seenDisabled).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });
});
