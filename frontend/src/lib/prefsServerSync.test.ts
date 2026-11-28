// Server half of the preferences (quantized #1024 port): hydrate from
// /api/prefs, migrate localStorage once, write through debounced.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULTS, savePrefs } from "./prefs";
import {
  PREFS_PUT_DEBOUNCE_MS,
  flushPrefsNow,
  startPrefsServerSync,
  stopPrefsServerSync,
} from "./prefsServerSync";
import { useViewer } from "../store/viewer";

type Call = { url: string; method: string; body?: string };

function mockFetch(server: Record<string, unknown> | "offline") {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      if (server === "offline") throw new Error("down");
      if (!init?.method) return { ok: true, json: async () => ({ slots: server, notice: null }) };
      return { ok: true, json: async () => ({ slots: {} }) };
    }),
  );
  return calls;
}

describe("prefsServerSync", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    stopPrefsServerSync();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("offline leaves localStorage alone and sends nothing", async () => {
    savePrefs({ ...DEFAULTS, accent: "teal" });
    const calls = mockFetch("offline");
    expect(await startPrefsServerSync()).toBe("offline");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(JSON.parse(localStorage.getItem("fv_prefs")!).accent).toBe("teal");
  });

  it("migrates localStorage to an empty server file once", async () => {
    savePrefs({ ...DEFAULTS, accent: "rose" });
    const calls = mockFetch({});
    expect(await startPrefsServerSync()).toBe("migrated");
    const put = calls.find((c) => c.method === "PUT")!;
    expect(JSON.parse(put.body!).slots.fv_prefs.accent).toBe("rose");
  });

  it("an empty browser and empty server sends nothing", async () => {
    const calls = mockFetch({});
    expect(await startPrefsServerSync()).toBe("empty");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("server wins: a new origin picks up the saved prefs and applies them live", async () => {
    mockFetch({ fv_prefs: { ...DEFAULTS, accent: "amber", density: "compact" } });
    expect(await startPrefsServerSync()).toBe("server");
    expect(JSON.parse(localStorage.getItem("fv_prefs")!).accent).toBe("amber");
    expect(useViewer.getState().accent).toBe("amber");
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
  });

  it("a hostile server value is sanitized, not trusted", async () => {
    mockFetch({ fv_prefs: { accent: "not-an-accent", exportScale: 99 } });
    await startPrefsServerSync();
    const stored = JSON.parse(localStorage.getItem("fv_prefs")!);
    expect(stored.accent).toBe(DEFAULTS.accent);
    expect(stored.exportScale).toBe(4);
  });

  it("writes through after hydrate, debounced, without echoing server applies", async () => {
    vi.useFakeTimers();
    const calls = mockFetch({ fv_prefs: { ...DEFAULTS, accent: "amber" } });
    await startPrefsServerSync();
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    useViewer.getState().setDensity("comfy");
    useViewer.getState().setAccent("ocean");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + 10);
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    const sent = JSON.parse(puts[0].body!).slots.fv_prefs;
    expect(sent.accent).toBe("ocean");
    expect(sent.density).toBe("comfy");
  });

  it("flushPrefsNow pushes a pending write immediately", async () => {
    const calls = mockFetch({ fv_prefs: { ...DEFAULTS } });
    await startPrefsServerSync();
    savePrefs({ ...DEFAULTS, autoLoPct: 3 });
    await flushPrefsNow();
    expect(calls.some((c) => c.method === "PUT")).toBe(true);
  });

  it("a full localStorage does not kill hydrate: it resolves and write-through still works", async () => {
    vi.useFakeTimers();
    const calls = mockFetch({ fv_prefs: { ...DEFAULTS, accent: "amber" } });
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      k: string,
      v: string,
    ) {
      if (k === "fv_prefs") throw new DOMException("full", "QuotaExceededError");
      return real.call(this, k, v);
    });
    try {
      expect(await startPrefsServerSync()).toBe("server");
      expect(useViewer.getState().accent).toBe("amber"); // still applied live
    } finally {
      spy.mockRestore();
    }
    useViewer.getState().setDensity("comfy"); // hydrated, so this is written through
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + 10);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });
});
