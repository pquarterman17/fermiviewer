// Where the keyboard goes after a menu command (quantized UX-022). Driven
// through the REAL menu bar, the REAL global hotkeys and the REAL measure
// overlay: after a command is chosen by keyboard or by mouse, focus must not
// stay parked in the menu bar, so the next key (arrows cycling images, polygon
// nudges, Delete on the selected measure) reaches the workspace.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppHotkeys } from "../../hooks/useAppHotkeys";
import type { ImageMeta } from "../../lib/api";
import { fitView } from "../../lib/geometry";
import { useViewer, type Measure } from "../../store/viewer";
import Filmstrip from "../Library/Filmstrip";
import MeasureOverlay from "../Stage/MeasureOverlay";
import { ScaleBarCtxMenu } from "../Stage/StageCtxMenu";
import MenuBar from "./MenuBar";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  supportedExtensions: vi.fn(() => Promise.resolve([])),
}));

beforeAll(() => {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});

const meta = (id: string): ImageMeta => ({
  id,
  name: `${id}.dm4`,
  kind: "image",
  shape: [100, 100],
  dtype: "uint8",
  pixel_size: null,
  pixel_unit: "px",
  value_unit: "",
  n_channels: null,
  energy_first: null,
  energy_last: null,
  energy_units: "",
  stage_tilt_deg: null,
  meta: {},
});

const IMG = { w: 100, h: 100 };
const VP = { w: 400, h: 400 };
const SQUARE: Measure["pts"] = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];
const fit = vi.fn();

function Harness() {
  useAppHotkeys({ stageRef: { current: null } });
  // stands in for any control a command can switch off (a toolbar button
  // whose precondition the command removes)
  const minimap = useViewer((s) => s.minimap);
  return (
    <>
      <MenuBar onFit={fit} onActualSize={() => {}} />
      <button disabled={!minimap}>Needs minimap</button>
      <div className="stage">
        <MeasureOverlay
          imageId="img1"
          pixelSize={null}
          pixelUnit="px"
          view={fitView(IMG, VP)}
          img={IMG}
          vp={VP}
          pending={null}
        />
      </div>
    </>
  );
}

const state = () => useViewer.getState();
const inBar = () => document.activeElement?.closest('[role="menubar"]') != null;

/** Alt+V, then Enter on View's first entry (Fit). */
async function fitByKeyboard(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Alt>}v{/Alt}");
  const item = await screen.findByRole("menuitem", { name: /^Fit/ });
  await waitFor(() => expect(item).toHaveFocus());
  await user.keyboard("{Enter}");
}

async function fitByMouse(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("menuitem", { name: "View" }));
  await user.click(screen.getByRole("menuitem", { name: /^Fit/ }));
}

describe("keyboard focus after a menu-bar command", () => {
  let view: ReturnType<typeof render>;
  beforeEach(() => {
    fit.mockClear();
    useViewer.setState({
      order: ["img1", "img2"],
      activeId: "img1",
      images: { img1: meta("img1"), img2: meta("img2") },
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
      minimap: true,
    });
    view = render(<Harness />);
  });
  afterEach(() => view.unmount());

  for (const [how, choose] of [
    ["keyboard", fitByKeyboard],
    ["mouse", fitByMouse],
  ] as const) {
    describe(`chosen by ${how}`, () => {
      it("leaves the menu bar, and the arrows cycle images again", async () => {
        const user = userEvent.setup();
        await choose(user);
        expect(fit).toHaveBeenCalledOnce();
        expect(screen.queryByRole("menu")).toBeNull();
        expect(inBar()).toBe(false);
        expect(document.activeElement).toBe(document.body);
        await user.keyboard("{ArrowRight}");
        expect(state().activeId).toBe("img2");
      });

      it("Delete removes the measure that shows as selected", async () => {
        useViewer.setState({ selectedMeasure: "m1" });
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        const user = userEvent.setup();
        await choose(user);
        await user.keyboard("{Delete}");
        expect(state().measures.img1).toEqual([]);
        expect(state().order).toEqual(["img1", "img2"]);
        expect(confirm).not.toHaveBeenCalled();
        confirm.mockRestore();
      });

      it("the polygon keys still edit the selected polygon", async () => {
        useViewer.setState({ selectedMeasure: "m1" });
        const user = userEvent.setup();
        await choose(user);
        await user.keyboard("{ArrowRight}");
        expect(state().measures.img1[0].pts[0].x).toBeCloseTo(0.21);
        expect(state().activeId).toBe("img1");
      });

      it("returns to the control that had focus before the menus", async () => {
        const before = screen.getByRole("button", { name: "Keyboard shortcuts" });
        before.focus();
        const user = userEvent.setup();
        await choose(user);
        expect(before).toHaveFocus();
      });
    });
  }

  // A command can switch off the control focus came from. React applies the
  // disabled state after the command returns, so focus has already left the
  // bar by then; this pins that it does not end up back in it.
  it("a command that switches off the control focus came from does not trap focus in the bar", async () => {
    const before = screen.getByRole("button", { name: "Needs minimap" });
    before.focus();
    const user = userEvent.setup();
    await user.keyboard("{Alt>}v{/Alt}");
    const hide = await screen.findByRole("menuitem", { name: "Hide Minimap" });
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /^Fit/ })).toHaveFocus());
    hide.focus();
    await user.keyboard("{Enter}");
    expect(state().minimap).toBe(false);
    expect(before).toBeDisabled();
    expect(inBar()).toBe(false);
    // the next arrow cycles images instead of walking the menu titles
    await user.keyboard("{ArrowRight}");
    expect(state().activeId).toBe("img2");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

// The three right-click menus, each opened through its real entry point.
describe("keyboard focus after a context-menu command", () => {
  beforeEach(() => {
    useViewer.setState({
      order: ["img1", "img2"],
      activeId: "img1",
      images: { img1: meta("img1"), img2: meta("img2") },
      selected: ["img1"],
      imageGroups: [],
      measures: { img1: [{ id: "m1", kind: "polygon", pts: SQUARE }] },
      selectedMeasure: null,
      selectedMulti: [],
      captureMode: "none",
      compareSet: null,
      cmdk: false,
      shorts: false,
      scaleBarVisible: true,
    });
  });

  const onPage = () => {
    const a = document.activeElement;
    expect(a?.isConnected).toBe(true);
    expect(a?.closest('[role="menu"], [role="menubar"]') ?? null).toBeNull();
  };

  for (const how of ["keyboard", "mouse"] as const) {
    it(`measure menu, Delete chosen by ${how}: the menu is gone and the arrows cycle images`, async () => {
      const view = render(<Harness />);
      const user = userEvent.setup();
      fireEvent.contextMenu(view.container.querySelector(".stage polygon")!, {
        clientX: 20,
        clientY: 20,
      });
      const del = screen.getByRole("menuitem", { name: "Delete" });
      if (how === "keyboard") {
        del.focus();
        await user.keyboard("{Enter}");
      } else {
        await user.click(del);
      }
      expect(screen.queryByRole("menu")).toBeNull();
      expect(state().measures.img1).toEqual([]);
      onPage();
      await user.keyboard("{ArrowRight}");
      expect(state().activeId).toBe("img2");
      view.unmount();
    });

    it(`scale-bar menu, chosen by ${how}: the arrows cycle images`, async () => {
      function Host() {
        const [open, setOpen] = useState(true);
        useAppHotkeys({ stageRef: { current: null } });
        return open ? <ScaleBarCtxMenu x={5} y={5} onClose={() => setOpen(false)} /> : null;
      }
      const view = render(<Host />);
      const user = userEvent.setup();
      const item = screen.getByRole("menuitem", { name: /Scale Bar/ });
      if (how === "keyboard") {
        item.focus();
        await user.keyboard("{Enter}");
      } else {
        await user.click(item);
      }
      expect(screen.queryByRole("menu")).toBeNull();
      onPage();
      await user.keyboard("{ArrowRight}");
      expect(state().activeId).toBe("img2");
      view.unmount();
    });

    it(`filmstrip menu, Show in stage chosen by ${how}: focus is back on the card and its keys work`, async () => {
      function Host() {
        useAppHotkeys({ stageRef: { current: null } });
        return <Filmstrip />;
      }
      const view = render(<Host />);
      const user = userEvent.setup();
      const card = screen.getAllByRole("option")[0];
      card.focus();
      if (how === "keyboard") await user.keyboard("{ContextMenu}");
      else fireEvent.contextMenu(card, { clientX: 20, clientY: 20 });
      const show = await screen.findByRole("menuitem", { name: "Show in stage" });
      if (how === "keyboard") {
        await waitFor(() => expect(show).toHaveFocus());
        await user.keyboard("{Enter}");
      } else {
        await user.click(show);
      }
      expect(screen.queryByRole("menu")).toBeNull();
      expect(card).toHaveFocus();
      // one press moves one image (the card handles it; the global map must
      // not act a second time)
      await user.keyboard("{ArrowDown}");
      expect(state().activeId).toBe("img2");
      view.unmount();
    });
  }
});
