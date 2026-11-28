// Server half of the preferences (quantized #1024 port): hydrate from
// /api/prefs, migrate localStorage once, write through debounced.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULTS, savePrefs } from "./prefs";
import {
  PREFS_PUT_DEBOUNCE_MS,
  PREFS_RETRY_BASE_MS,
  PREFS_RETRY_MAX_MS,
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
    expect(JSON.parse(put.body!).merge.fv_prefs.accent).toBe("rose");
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
    const sent = JSON.parse(puts[0].body!).merge.fv_prefs;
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

  it("a failed PUT is retried with backoff until it lands", async () => {
    vi.useFakeTimers();
    const calls = mockFetch({ fv_prefs: { ...DEFAULTS } });
    await startPrefsServerSync();
    let fail = 2;
    const inner = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && fail-- > 0) {
          calls.push({ url, method: "PUT", body: init.body as string });
          return { ok: false, status: 500, json: async () => ({}) };
        }
        return inner(url, init);
      }),
    );
    useViewer.getState().setAccent("rose");
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + 10);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1); // failed
    await vi.advanceTimersByTimeAsync(PREFS_RETRY_BASE_MS + 10);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2); // failed again
    await vi.advanceTimersByTimeAsync(PREFS_RETRY_BASE_MS * 2 + 10);
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(3); // landed
    await vi.advanceTimersByTimeAsync(PREFS_RETRY_MAX_MS * 2);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(3); // and stopped
  });

  it("a network failure also retries, and the backoff is capped", async () => {
    vi.useFakeTimers();
    mockFetch({ fv_prefs: { ...DEFAULTS } });
    await startPrefsServerSync();
    const puts: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        if (init?.method === "PUT") puts.push(Date.now());
        throw new Error("down");
      }),
    );
    useViewer.getState().setAccent("rose");
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + 10);
    await vi.advanceTimersByTimeAsync(PREFS_RETRY_MAX_MS * 12);
    const gaps = puts.slice(1).map((t, i) => t - puts[i]);
    expect(gaps.length).toBeGreaterThan(5);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(PREFS_RETRY_MAX_MS + 5);
    expect(gaps[0]).toBeLessThan(gaps[gaps.length - 1]);
  });

  it("a rejected (4xx) PUT is not retried forever", async () => {
    vi.useFakeTimers();
    mockFetch({ fv_prefs: { ...DEFAULTS } });
    await startPrefsServerSync();
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        if (init?.method === "PUT") n++;
        return { ok: false, status: 422, json: async () => ({}) };
      }),
    );
    useViewer.getState().setAccent("rose");
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + PREFS_RETRY_MAX_MS * 4);
    expect(n).toBe(1);
  });

  it("a failed pagehide flush keeps the write for a later flush", async () => {
    vi.useFakeTimers();
    const calls = mockFetch({ fv_prefs: { ...DEFAULTS } });
    await startPrefsServerSync();
    let fail = true;
    const inner = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && fail) throw new Error("gone");
        return inner(url, init);
      }),
    );
    useViewer.getState().setAccent("rose");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(1);
    fail = false;
    expect(await flushPrefsNow()).toBe(true);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("a pref changed before the GET returns is merged onto the server copy, not PUT alone", async () => {
    const serverSlot = { ...DEFAULTS, accent: "amber", density: "compact", exportScale: 3 };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const puts: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        if (!init?.method) {
          await gate;
          return { ok: true, json: async () => ({ slots: { fv_prefs: serverSlot } }) };
        }
        puts.push(JSON.parse(init.body as string));
        return { ok: true, json: async () => ({ slots: {} }) };
      }),
    );
    const started = startPrefsServerSync();
    useViewer.getState().setTheme("light"); // fresh origin: nothing in localStorage yet
    release();
    await started;
    await flushPrefsNow();
    // replay what the server would hold after every PUT (full-slot or key merge)
    let held: Record<string, unknown> = { ...serverSlot };
    for (const body of puts as { slots?: Record<string, Record<string, unknown>>; merge?: Record<string, Record<string, unknown>> }[]) {
      if (body.slots?.fv_prefs) held = body.slots.fv_prefs;
      if (body.merge?.fv_prefs) held = { ...held, ...body.merge.fv_prefs };
    }
    expect(held).toMatchObject({ theme: "light", accent: "amber", density: "compact", exportScale: 3 });
    expect(JSON.parse(localStorage.getItem("fv_prefs")!)).toMatchObject({
      theme: "light",
      accent: "amber",
    });
  });

  it("sends only the changed keys, so another origin's newer values survive", async () => {
    vi.useFakeTimers();
    // a fake server that applies both PUT shapes, as the real one does
    let server: Record<string, unknown> = { ...DEFAULTS, accent: "amber", density: "regular" };
    const bodies: { merge?: Record<string, Record<string, unknown>> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        if (!init?.method) return { ok: true, json: async () => ({ slots: { fv_prefs: server } }) };
        const body = JSON.parse(init.body as string);
        bodies.push(body);
        if (body.slots?.fv_prefs) server = body.slots.fv_prefs;
        if (body.merge?.fv_prefs) server = { ...server, ...body.merge.fv_prefs };
        return { ok: true, json: async () => ({ slots: { fv_prefs: server } }) };
      }),
    );
    await startPrefsServerSync(); // this origin now holds accent=amber
    server = { ...server, accent: "teal" }; // the other origin changes accent meanwhile
    useViewer.getState().setDensity("comfy");
    await vi.advanceTimersByTimeAsync(PREFS_PUT_DEBOUNCE_MS + 10);
    expect(bodies).toHaveLength(1);
    expect(Object.keys(bodies[0].merge!.fv_prefs)).toEqual(["density"]);
    expect(server).toMatchObject({ accent: "teal", density: "comfy" });
  });
});
