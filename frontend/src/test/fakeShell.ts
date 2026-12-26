// Test helper: a model of the Tauri shell's close guard, on the far side of
// the page's `/api/desktop/window/*` calls.
//
// `ShellGuard` is a line-for-line model of `Held` in
// src-tauri/src/close_guard.rs (the state machine, the request numbering and
// the ledger of requests on their way). It is not trusted on its own word:
// closeGuardModel.test.ts runs it through
// tests/fixtures/close_guard_sequences.jsonl, the same file the Rust machine
// is run through, so the two cannot drift apart unnoticed.
//
// `fakeShell()` wires one to a stubbed `fetch` and to the DOM event the real
// shell dispatches, and lets a test hold a decision at either end of its trip
// (before the shell has it, or before the page has the reply) to force an
// interleaving instead of hoping for it.

import { act } from "@testing-library/react";
import { vi } from "vitest";

export const ACK_TIMEOUT_MS = 3_000;

export type Intent = "exit" | "update";
export type Phase = "disarmed" | "armed" | "asked" | "silent" | "acknowledged" | "closing";
/** "nothing" | "proceed exit" | "proceed update" | "ask N" | "not responding" */
export type Action = string;

export type GuardEvent =
  | { do: "guard"; armed: boolean }
  | { do: "gone" }
  | { do: "ack" }
  | { do: "decision"; close: boolean; seq: number | null }
  | { do: "tick"; now: number }
  | { do: "override"; close: boolean };

type State =
  | { phase: "disarmed" }
  | { phase: "armed" }
  | { phase: "closing" }
  | { phase: "asked"; deadline: number | null; intent: Intent; seq: number }
  | { phase: "acknowledged"; intent: Intent; seq: number };

type Internal =
  | GuardEvent
  | { do: "close"; intent: Intent; now: number; seq: number }
  | { do: "unsent"; seq: number; previous: number | null };

const merge = (a: Intent, b: Intent): Intent => (a === "update" || b === "update" ? "update" : "exit");

/** `step` of close_guard.rs. */
function step(state: State, event: Internal): [State, Action] {
  const same: [State, Action] = [state, "nothing"];
  const approve = (intent: Intent): [State, Action] => [{ phase: "closing" }, `proceed ${intent}`];
  if (state.phase === "closing") return event.do === "close" ? approve(event.intent) : same;
  // "Close anyway" closes from every state.
  if (event.do === "override" && event.close && (state.phase === "disarmed" || state.phase === "armed")) {
    return approve("exit");
  }
  if (state.phase === "disarmed") {
    if (event.do === "guard" && event.armed) return [{ phase: "armed" }, "nothing"];
    return event.do === "close" ? approve(event.intent) : same;
  }
  if ((event.do === "guard" && !event.armed) || event.do === "gone") return [{ phase: "disarmed" }, "nothing"];
  if (event.do === "guard") return same;
  if (state.phase === "armed") {
    if (event.do !== "close") return same; // unasked, the page cannot close the app
    const { intent, seq } = event;
    return [{ phase: "asked", deadline: event.now + ACK_TIMEOUT_MS, intent, seq }, `ask ${seq}`];
  }
  const { intent, seq } = state;
  if (event.do === "decision") {
    if (seq === 0 || event.seq !== seq) return same;
    return event.close ? approve(intent) : [{ phase: "armed" }, "nothing"];
  }
  if (state.phase === "asked") {
    const { deadline } = state;
    switch (event.do) {
      case "ack":
        return seq === 0 ? same : [{ phase: "acknowledged", intent, seq }, "nothing"];
      case "unsent":
        if (event.seq !== seq) return same;
        return [{ phase: "asked", deadline, intent, seq: event.previous ?? 0 }, "nothing"];
      case "close":
        // Nothing is sent while the "not responding" question is up; else the
        // deadline is kept, so repeated requests cannot postpone it.
        if (deadline === null) return [{ ...state, intent: merge(intent, event.intent) }, "nothing"];
        return [{ phase: "asked", deadline, intent: merge(intent, event.intent), seq: event.seq }, `ask ${event.seq}`];
      case "tick":
        if (deadline === null || event.now < deadline) return same;
        return [{ phase: "asked", deadline: null, intent, seq }, "not responding"];
      case "override":
        if (event.close) return approve(intent);
        return deadline !== null ? same : [{ phase: "armed" }, "nothing"];
    }
  }
  switch (event.do) {
    case "unsent":
      if (event.seq !== seq) return same;
      if (event.previous !== null) return [{ phase: "acknowledged", intent, seq: event.previous }, "nothing"];
      return [{ phase: "asked", deadline: null, intent, seq: 0 }, "not responding"];
    case "close":
      return [
        { phase: "asked", deadline: event.now + ACK_TIMEOUT_MS, intent: merge(intent, event.intent), seq: event.seq },
        `ask ${event.seq}`,
      ];
    case "override":
      return event.close ? approve(intent) : same;
    default:
      return same;
  }
}

/** `Held` of close_guard.rs. */
export class ShellGuard {
  private state: State = { phase: "disarmed" };
  private requests = 0;
  private sends: [number, number | null][] = [];

  get phase(): Phase {
    if (this.state.phase === "asked" && this.state.deadline === null) return "silent";
    return this.state.phase;
  }

  /** The number of the request held; null when none is. */
  get held(): number | null {
    const s = this.state;
    return (s.phase === "asked" || s.phase === "acknowledged") && s.seq !== 0 ? s.seq : null;
  }

  private apply(event: Internal): Action {
    const [next, action] = step(this.state, event);
    this.state = next;
    return action;
  }

  feed(event: GuardEvent): Action {
    return this.apply(event);
  }

  request(intent: Intent, now: number): Action {
    this.requests += 1;
    const before = this.held;
    const action = this.apply({ do: "close", intent, now, seq: this.requests });
    if (action.startsWith("ask ")) this.sends.push([this.requests, before]);
    return action;
  }

  sent(seq: number, ok: boolean): Action {
    const at = this.sends.findIndex(([sent]) => sent === seq);
    const previous = at < 0 ? null : this.sends.splice(at, 1)[0][1];
    if (ok) return "nothing";
    for (const send of this.sends) if (send[1] === seq) send[1] = previous;
    return this.apply({ do: "unsent", seq, previous });
  }
}

// ── the shell around it ──────────────────────────────────────────────

export interface Deferred {
  release: () => void;
  /** Resolves once something is waiting on this hold. */
  reached: Promise<void>;
}

function hold(): Deferred & { wait: () => Promise<void> } {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<void>((resolve) => (arrived = resolve));
  return { release, reached, wait: () => (arrived(), gate) };
}

/** What the fake `/api/desktop/dialog` answers a save dialog with. */
export type SaveAnswer = string | null | { status: number; detail: string };

export interface FakeShell {
  guard: ShellGuard;
  fetch: ReturnType<typeof vi.fn>;
  /** Every `/api/desktop/window/*` call, as it reached the shell. */
  notices: Record<string, unknown>[];
  /** What was approved: the window closed (or the update installed). */
  closed: Intent[];
  /** How often the native "not responding" question came up. */
  nativeQuestions: number;
  /** The request numbers dispatched to the page. */
  asked: number[];
  /** Bodies sent to POST /api/desktop/dialog, and paths saved to. */
  dialogs: Record<string, unknown>[];
  saves: string[];
  /** The user presses close (or the updater asks). `lost`: the request does
   *  not reach the page, and the shell knows. `late`: it is on its way, and
   *  the test delivers it with `deliver`. Returns the guard's action. */
  press: (how?: { lost?: boolean; late?: boolean; intent?: Intent }) => Action;
  /** Dispatch request `seq` to the page (a late one, a repeat, or with null
   *  an event that carries no number). */
  deliver: (seq: number | null) => void;
  /** The shell's clock, in ms; `advance` fires the acknowledgement timer. */
  advance: (ms: number) => void;
  /** The user's answer to the native question. */
  override: (close: boolean) => void;
  /** Hold the next `close_decision` before the shell has it. */
  holdArrival: () => Deferred;
  /** Hold the reply to the next `close_decision`, after the shell has it. */
  holdReply: () => Deferred;
  /** Hold the next save dialog open. */
  holdDialog: () => Deferred;
  saveAnswer: SaveAnswer;
  saveFails: string | null;
  /** How `/api/desktop/window/*` answers: "ok", a shell that cannot hold a
   *  close back, no shell at all, or a failure. */
  window: "ok" | "unsupported" | "absent" | "broken";
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Stub `fetch` with a shell whose guard is the model above. */
export function fakeShell(): FakeShell {
  let now = 0;
  let arrival: ReturnType<typeof hold> | null = null;
  let answer: ReturnType<typeof hold> | null = null;
  let dialog: ReturnType<typeof hold> | null = null;
  const guard = new ShellGuard();

  const perform = (action: Action) => {
    if (action.startsWith("proceed ")) shell.closed.push(action.slice(8) as Intent);
    if (action === "not responding") shell.nativeQuestions += 1;
  };
  const dispatch = (seq: number | null) =>
    window.dispatchEvent(new CustomEvent("fv:close-requested", { detail: seq === null ? null : { seq } }));

  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (init?.method !== "POST") throw new Error(`unexpected fetch ${path}`);
    if (path === "/api/desktop/dialog") {
      shell.dialogs.push(body);
      const open = dialog;
      dialog = null;
      await open?.wait();
      const a = shell.saveAnswer;
      if (a !== null && typeof a !== "string") return reply({ detail: a.detail }, a.status);
      return reply({ paths: a === null ? null : [a] });
    }
    if (path === "/api/project/save") {
      if (shell.saveFails) return reply({ detail: shell.saveFails }, 422);
      shell.saves.push(String(body["path"]));
      return reply({ path: body["path"], n_images: 1, n_unavailable: 0 });
    }
    if (!path.startsWith("/api/desktop/window/")) throw new Error(`unexpected fetch ${path}`);
    if (shell.window === "absent") return reply({ detail: "Not Found" }, 404);
    if (shell.window === "unsupported") return reply({ ok: false, error: "no shell window", supported: false });
    if (shell.window === "broken") return reply({ ok: false, error: "shell channel is closed (eof)" });
    const name = path.slice("/api/desktop/window/".length);
    const decision = name === "close_decision";
    const before = decision ? arrival : null;
    const after = decision ? answer : null;
    if (decision) arrival = answer = null;
    await before?.wait();
    shell.notices.push({ op: name, ...body });
    if (name === "close_guard") perform(guard.feed({ do: "guard", armed: body["armed"] === true }));
    else if (name === "close_ack") perform(guard.feed({ do: "ack" }));
    else if (decision) {
      const seq = typeof body["seq"] === "number" ? body["seq"] : null;
      perform(guard.feed({ do: "decision", close: body["close"] === true, seq }));
    }
    await after?.wait();
    return reply({ ok: true });
  });
  vi.stubGlobal("fetch", fetch);

  const shell: FakeShell = {
    guard,
    fetch,
    notices: [],
    closed: [],
    nativeQuestions: 0,
    asked: [],
    dialogs: [],
    saves: [],
    saveAnswer: "/data/study.fvp",
    saveFails: null,
    window: "ok",
    press: ({ lost = false, late = false, intent = "exit" } = {}) => {
      const action = guard.request(intent, now);
      perform(action);
      if (action.startsWith("ask ")) {
        const seq = Number(action.slice(4));
        if (!lost && !late) shell.deliver(seq);
        perform(guard.sent(seq, !lost));
      }
      return action;
    },
    deliver: (seq) => {
      if (seq !== null) shell.asked.push(seq);
      dispatch(seq);
    },
    advance: (ms) => {
      now += ms;
      perform(guard.feed({ do: "tick", now }));
    },
    override: (close) => perform(guard.feed({ do: "override", close })),
    holdArrival: () => (arrival = hold()),
    holdReply: () => (answer = hold()),
    holdDialog: () => (dialog = hold()),
  };
  return shell;
}

/** One macrotask turn: every microtask chained so far has run. */
export const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Wait until `check` stops throwing, re-checking after every turn of the
 *  event loop. Each turn runs inside `act`, so React renders what the turn
 *  caused before the next check. No time budget of its own: the test's
 *  timeout is the backstop. */
export async function until(check: () => void): Promise<void> {
  for (;;) {
    try {
      return check();
    } catch {
      await act(turn);
    }
  }
}
