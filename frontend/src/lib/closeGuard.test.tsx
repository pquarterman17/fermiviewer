// The page's half of the desktop close guard, against a model of the shell
// (test/fakeShell.ts): arming follows the preference, and each of the three
// answers does what it says. The forced interleavings are in
// closeGuard.sequence.test.tsx.

import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Loaded up front so the guard's lazy import of it resolves without a wait.
import * as unsavedCloseDialog from "../components/overlays/UnsavedCloseDialog";
import { useViewer } from "../store/viewer";
import { fakeShell, turn, until, type FakeShell } from "../test/fakeShell";
import { attachShell, detachShell } from "../test/nativeShell";
import { armingSettled, installCloseGuard, resetArming } from "./closeGuard";
import { DEFAULTS, savePrefs } from "./prefs";
import { markWorkSaved, resetSavedWork, workFingerprint } from "./unsavedWork";

const initial = useViewer.getState();
const IMAGE = {
  id: "a",
  name: "a.dm4",
  kind: "image",
  shape: [4, 4],
  dtype: "float32",
  pixel_size: 0.5,
  pixel_unit: "nm",
  value_unit: "",
  n_channels: null,
  energy_first: null,
  energy_last: null,
  energy_units: "",
  stage_tilt_deg: null,
  meta: {},
} as const;

let shell: FakeShell;
let dispose: (() => void) | null = null;

const prefer = (on: boolean) => savePrefs({ ...DEFAULTS, confirmUnsavedClose: on });
const openImage = () => useViewer.setState({ order: ["a"], images: { a: { ...IMAGE, shape: [4, 4] } } });
const question = () => screen.queryByRole("dialog");
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

/** Install the guard and wait until the shell has heard what it will hear. */
async function install(): Promise<void> {
  dispose = installCloseGuard();
  await armingSettled();
}

/** Press close and wait for the page's question. */
async function pressAndAsk(): Promise<void> {
  act(() => void shell.press());
  await until(() => expect(question()).not.toBeNull());
}

/** Click an answer and wait until the shell has the page's decision. */
async function answer(name: RegExp): Promise<void> {
  const before = shell.notices.length;
  choose(name);
  await until(() => expect(shell.notices.slice(before).map((n) => n["op"])).toContain("close_decision"));
  await act(turn); // and the page has the reply
}

beforeEach(() => {
  useViewer.setState(initial, true);
  resetSavedWork();
  resetArming();
  shell = fakeShell();
});

afterEach(async () => {
  dispose?.();
  dispose = null;
  await armingSettled();
  detachShell();
  localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("arming follows the preference", () => {
  it("does nothing in a browser tab, whatever the preference", async () => {
    prefer(true);
    openImage();
    await install();
    shell.deliver(1);
    await turn();
    expect(shell.fetch).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it("with the preference off, sends nothing and the window closes as before", async () => {
    attachShell();
    openImage();
    await install();
    expect(shell.fetch).not.toHaveBeenCalled();
    expect(shell.guard.phase).toBe("disarmed");
    // unarmed, the shell does not ask: the close goes straight ahead
    expect(shell.press()).toBe("proceed exit");
    await turn();
    expect(shell.fetch).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });

  it("is off by default", () => {
    expect(DEFAULTS.confirmUnsavedClose).toBe(false);
  });

  it("arms when the preference is on at start", async () => {
    attachShell();
    prefer(true);
    await install();
    expect(shell.notices).toEqual([{ op: "close_guard", armed: true }]);
    expect(shell.guard.phase).toBe("armed");
  });

  it("arms and disarms as the preference is switched, once per change", async () => {
    attachShell();
    await install();
    prefer(true);
    prefer(true); // any other preference saved: nothing more to tell
    await armingSettled();
    expect(shell.guard.phase).toBe("armed");
    prefer(false);
    await armingSettled();
    expect(shell.guard.phase).toBe("disarmed");
    expect(shell.notices).toEqual([
      { op: "close_guard", armed: true },
      { op: "close_guard", armed: false },
    ]);
    openImage();
    expect(shell.press()).toBe("proceed exit");
  });

  it("disarms when the guard is taken down", async () => {
    attachShell();
    prefer(true);
    await install();
    dispose?.();
    await armingSettled();
    expect(shell.guard.phase).toBe("disarmed");
    // and a request that still arrives is no longer answered
    shell.deliver(1);
    await turn();
    expect(shell.notices.map((n) => n["op"])).toEqual(["close_guard", "close_guard"]);
  });

  it.each(["unsupported", "absent"] as const)(
    "says nothing when the shell cannot hold a close back (%s)",
    async (kind) => {
      attachShell(kind === "unsupported" ? "pywebview" : "tauri");
      prefer(true);
      shell.window = kind;
      await install();
      expect(shell.guard.phase).toBe("disarmed");
      expect(useViewer.getState().status).toBe(initial.status);
    },
  );

  it("says so when arming fails, and tries again at the next change", async () => {
    attachShell();
    prefer(true);
    shell.window = "broken";
    await install();
    expect(useViewer.getState().status).toMatch(/question before closing is off.*closed/);
    shell.window = "ok";
    prefer(true);
    await armingSettled();
    expect(shell.guard.phase).toBe("armed");
  });
});

describe("the three answers", () => {
  beforeEach(async () => {
    attachShell();
    prefer(true);
    await install();
  });

  it("closes without a question when nothing is open", async () => {
    expect(shell.press()).toBe("ask 1");
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(question()).toBeNull();
    expect(shell.notices.slice(1)).toEqual([
      { op: "close_ack" },
      { op: "close_decision", close: true, seq: 1 },
    ]);
  });

  it("closes without a question when the work is saved", async () => {
    openImage();
    markWorkSaved(workFingerprint(useViewer.getState()));
    shell.press();
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(question()).toBeNull();
  });

  it("asks when images are open and were never saved as a project", async () => {
    openImage();
    await pressAndAsk();
    expect(question()).toHaveAccessibleName("Save this session as a project?");
    expect(shell.guard.phase).toBe("acknowledged");
    expect(shell.closed).toEqual([]);
    for (const name of [/Save Project…/, /Don't save/, /Cancel/]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("names the open project in the question", async () => {
    openImage();
    useViewer.setState({ currentProject: { path: "/data/run 7/study.fvp", name: null } });
    await pressAndAsk();
    expect(question()).toHaveAccessibleName("Save changes to /data/run 7/study.fvp?");
  });

  it("Don't save closes and saves nothing", async () => {
    openImage();
    await pressAndAsk();
    await answer(/Don't save/);
    expect(shell.closed).toEqual(["exit"]);
    expect(question()).toBeNull();
    expect(shell.dialogs).toEqual([]);
    expect(shell.saves).toEqual([]);
  });

  it("Cancel keeps the window, and the next close asks again", async () => {
    openImage();
    await pressAndAsk();
    await answer(/Cancel/);
    expect(shell.closed).toEqual([]);
    expect(question()).toBeNull();
    expect(shell.guard.phase).toBe("armed");
    expect(shell.notices.at(-1)).toEqual({ op: "close_decision", close: false, seq: 1 });
    await pressAndAsk();
    await answer(/Don't save/);
    expect(shell.notices.at(-1)).toEqual({ op: "close_decision", close: true, seq: 2 });
    expect(shell.closed).toEqual(["exit"]);
  });

  it("Escape is Cancel", async () => {
    openImage();
    await pressAndAsk();
    fireEvent.keyDown(question()!, { key: "Escape" });
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(question()).toBeNull();
    expect(shell.closed).toEqual([]);
    expect(shell.guard.phase).toBe("armed");
  });

  it("Save Project… asks where, saves there, then closes", async () => {
    openImage();
    useViewer.setState({ currentProject: { path: "C:\\data\\run 7\\study.fvp", name: "Study" } });
    await pressAndAsk();
    choose(/Save Project…/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    // the native save dialog, started beside the open project
    expect(shell.dialogs).toEqual([
      { kind: "save-project", directory: "C:\\data\\run 7", filename: "study.fvp" },
    ]);
    expect(shell.saves).toEqual(["/data/study.fvp"]);
    // saved before the shell was told to close
    const order = shell.fetch.mock.calls.map((call) => String(call[0]));
    expect(order.indexOf("/api/project/save")).toBeLessThan(order.lastIndexOf("/api/desktop/window/close_decision"));
    expect(shell.notices.at(-1)).toEqual({ op: "close_decision", close: true, seq: 1 });
  });

  it("Save Project… with the save dialog cancelled keeps the window open", async () => {
    openImage();
    shell.saveAnswer = null;
    await pressAndAsk();
    choose(/Save Project…/);
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(shell.dialogs).toEqual([{ kind: "save-project" }]);
    expect(shell.saves).toEqual([]);
    expect(shell.closed).toEqual([]);
    expect(shell.notices.at(-1)).toEqual({ op: "close_decision", close: false, seq: 1 });
  });

  it("a save that fails keeps the window open and says why", async () => {
    openImage();
    shell.saveFails = "cannot write project: disk full";
    await pressAndAsk();
    choose(/Save Project…/);
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(shell.closed).toEqual([]);
    expect(useViewer.getState().status).toBe("Not saved: cannot write project: disk full");
    // still unsaved: the next close asks again
    await pressAndAsk();
  });

  it("a save dialog that cannot be shown keeps the window open and says why", async () => {
    openImage();
    shell.saveAnswer = { status: 409, detail: "another file dialog is already open" };
    await pressAndAsk();
    choose(/Save Project…/);
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(shell.closed).toEqual([]);
    expect(useViewer.getState().status).toBe("Not saved: another file dialog is already open");
  });

  it("a question that cannot be shown keeps the window open and says why", async () => {
    // e.g. the dialog's chunk would not load
    vi.spyOn(unsavedCloseDialog, "openUnsavedCloseDialog").mockImplementation(() => {
      throw new Error("chunk failed to load");
    });
    openImage();
    act(() => void shell.press());
    // the shell is told to keep the window, not left holding the request
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(shell.closed).toEqual([]);
    expect(question()).toBeNull();
    expect(useViewer.getState().status).toBe("Could not ask about unsaved work: chunk failed to load");
    // and the next close is asked about as usual
    vi.restoreAllMocks();
    await act(turn);
    await pressAndAsk();
  });

  it("after a save, a change is asked about and no change is not", async () => {
    openImage();
    await pressAndAsk();
    choose(/Save Project…/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(useViewer.getState().currentProject?.path).toBe("/data/study.fvp");
    // (a model shell can be "closed" and pressed again: closing is terminal
    // there, so look at what the page would ask instead)
    const { needsCloseQuestion } = await import("./closeGuard");
    expect(needsCloseQuestion()).toBe(false);
    useViewer.getState().addMeasure("a", { kind: "distance", pts: [[0, 0], [1, 1]] } as never);
    expect(needsCloseQuestion()).toBe(true);
  });

  it("with the preference switched off meanwhile, a held close goes ahead unasked", async () => {
    openImage();
    // the shell took the press before it heard the disarm
    savePrefs({ ...DEFAULTS, confirmUnsavedClose: false });
    shell.press();
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(question()).toBeNull();
  });

  it("an update about to install is asked about like a close", async () => {
    openImage();
    act(() => void shell.press({ intent: "update" }));
    await until(() => expect(question()).not.toBeNull());
    await answer(/Don't save/);
    expect(shell.closed).toEqual(["update"]);
  });
});
