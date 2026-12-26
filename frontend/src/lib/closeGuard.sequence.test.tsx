// The close guard's interleavings, forced: a decision is held before the shell
// has it or before the page has the reply, and the next thing is made to
// happen in between. The shell is the model in test/fakeShell.ts, which takes
// each decision by the real shell's rule (only the newest request's number
// counts). The rows are those of quantized's
// plans/close_guard_sequence_2026-12-26.md.
//
// What must hold in every one: the window closes only on an answer the user
// gave (or with nothing to ask), a close pressed again is never dropped, there
// is at most one question, and nothing leaves the user unable to close.

import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../components/overlays/UnsavedCloseDialog";
import { useViewer } from "../store/viewer";
import { fakeShell, turn, until, type FakeShell } from "../test/fakeShell";
import { attachShell, detachShell } from "../test/nativeShell";
import { armingSettled, HELD_REQUEST_WINDOW_MS, installCloseGuard, resetArming } from "./closeGuard";
import { DEFAULTS, savePrefs } from "./prefs";
import { markWorkSaved, resetSavedWork, workFingerprint } from "./unsavedWork";

const initial = useViewer.getState();

let shell: FakeShell;
let dispose: () => void;
let clock = 0;

const questions = () => screen.queryAllByRole("dialog");
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const press = (how?: Parameters<FakeShell["press"]>[0]) => act(() => void shell.press(how));
const deliver = (seq: number | null) => act(() => shell.deliver(seq));
const asked = () => until(() => expect(questions()).toHaveLength(1));
const decisions = () =>
  shell.notices.filter((n) => n["op"] === "close_decision").map((n) => `${n["close"] ? "close" : "keep"} ${String(n["seq"])}`);
const acks = () => shell.notices.filter((n) => n["op"] === "close_ack").length;
/** Everything the page has on its way has arrived and been answered. */
const quiet = async () => {
  for (let i = 0; i < 5; i++) await act(turn);
};
const edit = () =>
  useViewer.getState().addMeasure("a", { kind: "distance", pts: [[0, 0], [1, 1]] } as never);

beforeEach(async () => {
  useViewer.setState(initial, true);
  resetSavedWork();
  resetArming();
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  shell = fakeShell();
  attachShell();
  savePrefs({ ...DEFAULTS, confirmUnsavedClose: true });
  useViewer.setState({
    order: ["a"],
    images: { a: { id: "a", name: "a.dm4", shape: [4, 4], pixel_size: 1, pixel_unit: "nm" } as never },
  });
  dispose = installCloseGuard();
  await armingSettled();
});

afterEach(async () => {
  dispose();
  await armingSettled();
  detachShell();
  localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a close pressed again", () => {
  it("while Cancel is on its way back is answered (row 2)", async () => {
    press();
    await asked();
    const reply = shell.holdReply();
    choose(/Cancel/);
    await act(() => reply.reached);
    // the shell has "keep 1" and is armed again; the page does not know yet
    expect(shell.guard.phase).toBe("armed");
    press();
    expect(shell.guard.held).toBe(2);
    await quiet();
    expect(questions()).toHaveLength(0); // not before the first answer has ended
    reply.release();
    await asked();
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["keep 1", "close 2"]);
  });

  it("before the shell has the Cancel is answered too (row 3)", async () => {
    press();
    await asked();
    const arrival = shell.holdArrival();
    choose(/Cancel/);
    await act(() => arrival.reached);
    press();
    expect(shell.guard.held).toBe(2);
    arrival.release();
    // "keep 1" is stale: it must not answer request 2
    await asked();
    expect(shell.guard.held).toBe(2);
    choose(/Cancel/);
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(decisions()).toEqual(["keep 1", "keep 2"]);
    expect(shell.closed).toEqual([]);
  });

  it("with the question on screen is covered by that question (row 4)", async () => {
    press();
    await asked();
    press();
    await quiet();
    expect(questions()).toHaveLength(1);
    expect(acks()).toBe(2); // acknowledged every time, or the shell calls the page hung
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["close 2"]);
  });

  it("while Save is still choosing a file is covered by the save (row 5)", async () => {
    press();
    await asked();
    const dialog = shell.holdDialog();
    choose(/Save Project…/);
    await act(() => dialog.reached);
    press();
    dialog.release();
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(shell.saves).toEqual(["/data/study.fvp"]);
    expect(decisions()).toEqual(["close 2"]);
    expect(questions()).toHaveLength(0);
  });

  it("several times during one delivery gets one more question (row 12)", async () => {
    press();
    await asked();
    const reply = shell.holdReply();
    choose(/Cancel/);
    await act(() => reply.reached);
    press();
    press();
    press();
    reply.release();
    await asked();
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["keep 1", "close 4"]);
  });

  it("is not asked about when the work was saved meanwhile (row 13)", async () => {
    press();
    await asked();
    const reply = shell.holdReply();
    choose(/Cancel/);
    await act(() => reply.reached);
    press();
    markWorkSaved(workFingerprint(useViewer.getState()));
    reply.release();
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(questions()).toHaveLength(0);
    expect(decisions()).toEqual(["keep 1", "close 2"]);
  });

  it("after a Cancel that could not be delivered is asked about (row 10)", async () => {
    press();
    await asked();
    shell.window = "broken";
    choose(/Cancel/);
    await until(() => expect(useViewer.getState().status).toMatch(/Could not reach the desktop shell/));
    shell.window = "ok";
    // the shell still holds request 1; the user presses close again
    press();
    await asked();
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["close 2"]);
  });

  it("is not answered once the guard is taken down (row 11)", async () => {
    press();
    await asked();
    const reply = shell.holdReply();
    choose(/Cancel/);
    await act(() => reply.reached);
    press();
    dispose();
    reply.release();
    await quiet();
    expect(questions()).toHaveLength(0);
    expect(decisions()).toEqual(["keep 1"]);
    // disarmed by the teardown: the next close goes ahead, as for any page
    // that does not ask
    expect(shell.guard.phase).toBe("disarmed");
    expect(shell.press()).toBe("proceed exit");
  });
});

describe("Don't save", () => {
  /** Don't save for request 1, with request 2 pressed before the shell has
   *  that close, so the shell ignores it. `late`: request 2 has not reached
   *  the page yet. Returns once the page has the reply to its close. */
  async function ignoredDontSave(late: boolean): Promise<void> {
    press();
    await asked();
    const arrival = shell.holdArrival();
    choose(/Don't save/);
    await act(() => arrival.reached);
    press({ late });
    arrival.release();
    await quiet();
  }

  it("also answers a request that arrived while it was delivered (row 7)", async () => {
    await ignoredDontSave(false);
    expect(shell.closed).toEqual(["exit"]);
    expect(decisions()).toEqual(["close 1", "close 2"]);
    expect(questions()).toHaveLength(0);
  });

  it("also answers the held request that arrives just after the reply (row 8)", async () => {
    await ignoredDontSave(true);
    expect(shell.closed).toEqual([]); // "close 1" was not for the request the shell holds
    clock = HELD_REQUEST_WINDOW_MS - 1;
    deliver(2);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(questions()).toHaveLength(0);
    expect(decisions()).toEqual(["close 1", "close 2"]);
  });

  it("does not answer a close pressed later: that one is asked about (row 9b)", async () => {
    await ignoredDontSave(true);
    clock = HELD_REQUEST_WINDOW_MS + 1;
    deliver(2);
    await asked();
    expect(shell.closed).toEqual([]);
    choose(/Cancel/);
    await until(() => expect(shell.guard.phase).toBe("armed"));
    expect(decisions()).toEqual(["close 1", "keep 2"]);
  });

  it("answers only one request after the reply (row 9b)", async () => {
    await ignoredDontSave(true);
    // the model shell is made to forget request 2, as after a native "Keep open"
    shell.advance(3_000);
    shell.override(false);
    clock = 10;
    deliver(2);
    await quiet();
    expect(decisions()).toEqual(["close 1", "close 2"]); // used up here, and ignored by the shell
    expect(shell.closed).toEqual([]);
    clock = 20;
    press();
    await asked(); // the same work, moments later: asked, not closed
  });

  it("does not answer for work that has changed since (row 9)", async () => {
    await ignoredDontSave(true);
    edit();
    clock = 10;
    deliver(2);
    await asked();
    expect(shell.closed).toEqual([]);
  });

  it("is taken back by a Cancel", async () => {
    await ignoredDontSave(true);
    edit(); // so request 2, which carries the answer, is asked about after all
    clock = 10;
    deliver(2);
    await asked();
    const reply = shell.holdReply();
    choose(/Cancel/);
    await act(() => reply.reached);
    press(); // remembered while the Cancel is delivered
    useViewer.setState({ measures: {} }); // the work is what it was at "Don't save"
    reply.release();
    await asked(); // asked all the same: the Cancel took the answer back
    expect(shell.closed).toEqual([]);
    expect(decisions()).toEqual(["close 1", "keep 2"]);
  });
});

describe("requests that go wrong", () => {
  it("an event without a number is not acknowledged; the shell asks natively (row 19)", async () => {
    deliver(null);
    await quiet();
    expect(shell.notices.map((n) => n["op"])).toEqual(["close_guard"]);
    expect(questions()).toHaveLength(0);
  });

  it("a repeated number asks once", async () => {
    press();
    await asked();
    deliver(1);
    deliver(1);
    await quiet();
    expect(questions()).toHaveLength(1);
    expect(acks()).toBe(3);
  });

  it("numbers that arrive out of order: the newest is asked about, the older dropped (row 24)", async () => {
    press({ late: true });
    press({ late: true });
    deliver(2);
    await asked();
    deliver(1);
    await quiet();
    expect(questions()).toHaveLength(1);
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["close 2"]);
  });

  it("a request lost on the way: the question in hand still closes the window (row 20)", async () => {
    press();
    await asked();
    press({ lost: true });
    // the page never got request 2, so the shell holds request 1 again
    expect(shell.guard.held).toBe(1);
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["close 1"]);
  });

  it("a lost first request: the native question lets the user close (row 23)", async () => {
    press({ lost: true });
    await quiet();
    expect(questions()).toHaveLength(0);
    expect(acks()).toBe(0);
    shell.advance(2_999);
    expect(shell.nativeQuestions).toBe(0);
    shell.advance(1);
    expect(shell.nativeQuestions).toBe(1);
    shell.override(true);
    expect(shell.closed).toEqual(["exit"]);
  });

  it("a lost first request, Keep open: the next close reaches the page", async () => {
    press({ lost: true });
    shell.advance(3_000);
    shell.override(false);
    expect(shell.guard.phase).toBe("armed");
    press();
    await asked();
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
    expect(decisions()).toEqual(["close 2"]);
  });

  it("a page whose acknowledgement does not arrive cannot trap the user", async () => {
    shell.window = "broken"; // the page's messages no longer reach the shell
    press();
    await asked(); // it shows its question all the same
    expect(shell.guard.phase).toBe("asked");
    shell.advance(3_000);
    expect(shell.nativeQuestions).toBe(1);
    shell.override(true);
    expect(shell.closed).toEqual(["exit"]);
    shell.window = "ok"; // so the teardown's disarm is heard
  });

  it("the native question answered Keep open: the page's own answer still counts", async () => {
    press({ late: true });
    shell.advance(3_000); // the page was slow to get the request
    expect(shell.nativeQuestions).toBe(1);
    deliver(1);
    await asked();
    await until(() => expect(shell.guard.phase).toBe("acknowledged"));
    shell.override(false);
    choose(/Don't save/);
    await until(() => expect(shell.closed).toEqual(["exit"]));
  });
});
