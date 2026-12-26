// What the page tells the server, and that waking does not sit out the
// reconnect back-off. Ported from quantized lib/tabs.test.ts (its BUG-037).

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { connectLifecycle, useConnection } from "./lifecycle";
import { PAGE_KEY } from "./tabs";

class FakeSocket {
  static made: FakeSocket[] = [];
  readonly OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.made.push(this);
  }
  send(text: string): void {
    this.sent.push(text);
  }
  open(): void {
    this.readyState = this.OPEN;
    this.onopen?.();
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

const last = () => FakeSocket.made[FakeSocket.made.length - 1];

const beforeunload = () => window.dispatchEvent(new Event("beforeunload"));

function visibility(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

function pagehide(persisted: boolean | undefined): void {
  const e = new Event("pagehide");
  if (persisted !== undefined) Object.defineProperty(e, "persisted", { value: persisted });
  window.dispatchEvent(e);
}

// One connection for the file: the listeners are installed once per page load.
beforeAll(() => {
  vi.stubGlobal("WebSocket", FakeSocket);
  sessionStorage.setItem(PAGE_KEY, "earlier-page");
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    { type: "reload" } as PerformanceNavigationTiming,
  ]);
  useConnection.setState({ connected: false, sessionExpired: false });
  connectLifecycle();
  last().open();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("server down")));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("presence messages", () => {
  it("introduces the page and remembers its id for the next load", () => {
    const [word, id, was] = last().sent[0].split(" ");
    expect(word).toBe("hello");
    expect(id).toMatch(/^[A-Za-z0-9-]{1,64}$/); // what presence.py accepts
    expect(sessionStorage.getItem(PAGE_KEY)).toBe(id);
    expect(was).toBe("earlier-page");
  });

  it("stays silent on the pagehide of a discard, which nothing asked about", () => {
    const ws = last();
    pagehide(false);
    expect(ws.sent).toHaveLength(1);
  });

  it("forgets a cancelled unload once the tab is hidden, where a discard can follow", () => {
    const ws = last();
    beforeunload(); // the user keeps the tab
    visibility("hidden");
    pagehide(false);
    expect(ws.sent).toHaveLength(1);
    visibility("visible");
  });

  it("says closing on a real pagehide only", () => {
    const ws = last();
    beforeunload();
    pagehide(true); // into the back/forward cache: may come back
    pagehide(undefined); // a desktop shell's synthetic event
    expect(ws.sent).toHaveLength(1);
    pagehide(false);
    expect(ws.sent.at(-1)).toBe("closing");
  });

  it.each([
    ["visibilitychange", () => document.dispatchEvent(new Event("visibilitychange"))],
    ["resume", () => document.dispatchEvent(new Event("resume"))],
    ["online", () => window.dispatchEvent(new Event("online"))],
    [
      "a back/forward cache restore",
      () => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })),
    ],
  ])("reconnects at once on %s", async (_name, fire) => {
    last().close();
    expect(useConnection.getState().connected).toBe(false);
    const before = FakeSocket.made.length;
    fire(); // no timer advanced
    expect(FakeSocket.made).toHaveLength(before + 1);
    fire(); // already connecting: no second socket
    expect(FakeSocket.made).toHaveLength(before + 1);
    last().open();
    expect(useConnection.getState().connected).toBe(true);
    expect(last().sent[0]).toMatch(/^hello \S+$/); // the predecessor is named once only
    await vi.advanceTimersByTimeAsync(30_000); // the cancelled retry never fires
    expect(FakeSocket.made).toHaveLength(before + 1);
  });

  it("says closing on the socket of the latest connection", () => {
    const ws = last();
    expect(ws).not.toBe(FakeSocket.made[0]); // reconnected since the page loaded
    beforeunload();
    pagehide(false);
    expect(ws.sent.at(-1)).toBe("closing");
    visibility("hidden"); // forget that unload
    visibility("visible");
  });

  it("says nothing on a socket that is no longer open", () => {
    const ws = last();
    ws.close();
    const said = ws.sent.length;
    beforeunload();
    pagehide(false);
    expect(ws.sent).toHaveLength(said);
    visibility("hidden");
    visibility("visible"); // reconnects
    last().open();
  });

  it("starts the back-off again after waking", async () => {
    last().close(); // retry in 500 ms, then 1 s, then 2 s
    await vi.advanceTimersByTimeAsync(500);
    last().close();
    await vi.advanceTimersByTimeAsync(1000);
    last().close();
    window.dispatchEvent(new Event("online"));
    const woken = FakeSocket.made.length;
    last().close(); // the server is not back yet
    await vi.advanceTimersByTimeAsync(600);
    expect(FakeSocket.made).toHaveLength(woken + 1);
    last().open();
  });

  it("does not reconnect on waking once the session has expired", () => {
    useConnection.setState({ sessionExpired: true });
    last().close();
    const before = FakeSocket.made.length;
    window.dispatchEvent(new Event("online"));
    expect(FakeSocket.made).toHaveLength(before);
    useConnection.setState({ sessionExpired: false });
  });
});

describe("a load that replaced nothing", () => {
  it.each(["navigate", "back_forward"])(
    "names no predecessor after %s (a duplicated or opened tab)",
    async (type) => {
      vi.resetModules();
      vi.useRealTimers();
      sessionStorage.setItem(PAGE_KEY, "still-asleep");
      vi.spyOn(performance, "getEntriesByType").mockReturnValue([
        { type } as PerformanceNavigationTiming,
      ]);
      const { tie } = await import("./tabs");
      const ws = new FakeSocket("ws://x/api/ws");
      ws.readyState = ws.OPEN;
      tie(ws as unknown as WebSocket, () => {});
      expect(ws.sent[0]).toMatch(/^hello \S+$/);
    },
  );

  it("names the page a discarded tab replaced", async () => {
    vi.resetModules();
    vi.useRealTimers();
    sessionStorage.setItem(PAGE_KEY, "discarded-page");
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { type: "navigate" } as PerformanceNavigationTiming,
    ]);
    Object.defineProperty(document, "wasDiscarded", { value: true, configurable: true });
    try {
      const { tie } = await import("./tabs");
      const ws = new FakeSocket("ws://x/api/ws");
      ws.readyState = ws.OPEN;
      tie(ws as unknown as WebSocket, () => {});
      expect(ws.sent[0]).toMatch(/^hello \S+ discarded-page$/);
    } finally {
      delete (document as { wasDiscarded?: boolean }).wasDiscarded;
    }
  });
});
