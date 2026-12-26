// Test helper: put the page "inside a desktop shell" (or take it out) the way
// the server does, with the readable fv_shell_<port> marker cookie
// (lib/nativeShell.ts), and fake the dialog route.

import { vi } from "vitest";

function markerName(): string {
  return `fv_shell_${window.location.port || "80"}`;
}

/** Set the marker cookie for this page's port. Undo with `detachShell`. */
export function attachShell(shell = "tauri"): void {
  document.cookie = `${markerName()}=${shell}; path=/`;
}

export function detachShell(): void {
  document.cookie = `${markerName()}=; Max-Age=0; path=/`;
}

/** What the fake route answers: chosen paths, null for a cancel, or a refusal. */
export type DialogAnswer = string[] | null | { status: number; detail: string };

export interface FakeDialogRoute {
  /** The `fetch` stub; its calls are `(url, init)`. */
  fetch: ReturnType<typeof vi.fn>;
  /** The `kind`s asked for, in order. */
  kinds: () => string[];
  /** The request bodies, in order. */
  bodies: () => Record<string, unknown>[];
  /** Resolves once every answer so far has been delivered and everything
   *  chained on it has run. No clock and no polling: the fake response is
   *  microtask-only, so one macrotask turn is after all of it. Wait on this,
   *  then assert, including that something did NOT happen. */
  settled: () => Promise<void>;
}

/** Stub `fetch` so POST /api/desktop/dialog answers with `reply(kind)`. */
export function fakeDialogRoute(reply: (kind: string) => DialogAnswer): FakeDialogRoute {
  const bodies: Record<string, unknown>[] = [];
  const fetch = vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "/api/desktop/dialog" || init?.method !== "POST") {
      return Promise.reject(new Error(`unexpected fetch ${String(url)}`));
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    const answer = reply(String(body["kind"]));
    const refused = answer !== null && !Array.isArray(answer);
    return Promise.resolve({
      ok: !refused,
      status: refused ? answer.status : 200,
      statusText: "",
      json: () => Promise.resolve(refused ? { detail: answer.detail } : { paths: answer }),
    });
  });
  vi.stubGlobal("fetch", fetch);
  return {
    fetch,
    kinds: () => bodies.map((b) => String(b["kind"])),
    bodies: () => bodies,
    settled: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}
