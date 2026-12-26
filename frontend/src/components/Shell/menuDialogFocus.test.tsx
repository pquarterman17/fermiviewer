// Where the keyboard goes after a dialog opened from the menu bar closes
// (the dialog half of quantized UX-022). Driven through the REAL menu bar,
// the REAL global hotkeys and a REAL dialog (Help > Keyboard Shortcuts): once
// the dialog is closed, focus must be on the workspace, not parked on the
// menu title, so the next key (arrows cycling images, Delete on the selected
// measure) acts there.

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppHotkeys } from "../../hooks/useAppHotkeys";
import { useViewer, type Measure } from "../../store/viewer";
import ShortcutsOverlay from "../overlays/ShortcutsOverlay";
import MenuBar from "./MenuBar";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  supportedExtensions: vi.fn(() => Promise.resolve([])),
}));

const SQUARE: Measure["pts"] = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

function Harness() {
  useAppHotkeys({ stageRef: { current: null } });
  return (
    <>
      <MenuBar onFit={() => {}} onActualSize={() => {}} />
      <button>Elsewhere</button>
      <div className="fvd-stage" />
      <ShortcutsOverlay />
    </>
  );
}

const state = () => useViewer.getState();
const inBar = () => document.activeElement?.closest('[role="menubar"]') != null;
type User = ReturnType<typeof userEvent.setup>;

async function shortcutsByKeyboard(user: User) {
  await user.keyboard("{Alt>}h{/Alt}");
  const item = await screen.findByRole("menuitem", { name: /^Keyboard Shortcuts/ });
  item.focus();
  await user.keyboard("{Enter}");
}

async function shortcutsByMouse(user: User) {
  await user.click(screen.getByRole("menuitem", { name: "Help" }));
  await user.click(screen.getByRole("menuitem", { name: /^Keyboard Shortcuts/ }));
}

async function openThenClose(user: User, choose: (u: User) => Promise<void>) {
  await choose(user);
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
}

describe("keyboard focus after a dialog opened from the menu bar closes", () => {
  let view: ReturnType<typeof render>;
  beforeEach(() => {
    useViewer.setState({
      order: ["img1", "img2"],
      activeId: "img1",
      images: {},
      selected: ["img1"],
      imageGroups: [],
      measures: { img1: [{ id: "m1", kind: "polygon", pts: SQUARE }] },
      selectedMeasure: null,
      selectedMulti: [],
      undoStack: [],
      redoStack: [],
      captureMode: "none",
      compareSet: null,
      cmdk: false,
      shorts: false,
    });
    view = render(<Harness />);
  });
  afterEach(() => view.unmount());

  for (const [how, choose] of [
    ["keyboard", shortcutsByKeyboard],
    ["mouse", shortcutsByMouse],
  ] as const) {
    describe(`chosen by ${how}`, () => {
      it("focus is on the stage, and the arrows cycle images", async () => {
        const user = userEvent.setup();
        await openThenClose(user, choose);
        expect(inBar()).toBe(false);
        expect(document.querySelector(".fvd-stage")).toHaveFocus();
        await user.keyboard("{ArrowRight}");
        expect(state().activeId).toBe("img2");
        expect(screen.queryByRole("menu")).toBeNull();
      });

      it("Delete removes the selected measure", async () => {
        useViewer.setState({ selectedMeasure: "m1" });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        const user = userEvent.setup();
        await openThenClose(user, choose);
        await user.keyboard("{Delete}");
        expect(state().measures.img1).toEqual([]);
        expect(state().order).toEqual(["img1", "img2"]);
        expect(confirm).not.toHaveBeenCalled();
        confirm.mockRestore();
      });

      it("returns to the control that had focus before the menus", async () => {
        const before = screen.getByRole("button", { name: "Elsewhere" });
        before.focus();
        const user = userEvent.setup();
        await openThenClose(user, choose);
        expect(before).toHaveFocus();
      });
    });
  }
});
