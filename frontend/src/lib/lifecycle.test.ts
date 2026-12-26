import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { connectLifecycle, markSessionExpired, useConnection } from "./lifecycle";

class FakeSocket {
  static instances: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send() {} // the page's hello (lib/tabs.ts; tested in tabs.test.ts)
  close() {
    this.onclose?.();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
  useConnection.setState({ connected: false, sessionExpired: false });
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("connectLifecycle", () => {
  it("after a close, probes an authenticated route and reconnects", () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    connectLifecycle();
    FakeSocket.instances[0].onopen?.();
    expect(useConnection.getState().connected).toBe(true);
    FakeSocket.instances[0].onclose?.();
    expect(useConnection.getState().connected).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith("/api/session/launch-dir");
    vi.advanceTimersByTime(600);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("stops reconnecting once the session has expired", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    connectLifecycle();
    FakeSocket.instances[0].onopen?.();
    markSessionExpired();
    FakeSocket.instances[0].onclose?.();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(useConnection.getState().sessionExpired).toBe(true);
  });
});
