// Server half of the preferences (ported from quantized #1024). The browser's
// localStorage is origin-scoped, so a new port (the busy-8000 fallback), a
// second shell or a fresh pywebview profile starts with empty prefs. The
// server keeps a copy in the user config dir; this module syncs the
// `fv_prefs` slot with it. LAZY: main.tsx imports it after boot.
//
// 1. Hydrate. GET /api/prefs. When the server holds the slot, the SERVER wins:
//    it is sanitized, written to localStorage and applied live. A write made
//    while the request was in flight is the user's newer choice and is pushed
//    instead.
// 2. Migrate. When the server holds nothing but this browser has prefs, upload
//    them once, so nobody loses settings when this ships.
// 3. Offline. A failed GET (no backend, the test runner) leaves localStorage
//    as the source; nothing is sent.
// 4. Write-through. Later writes are PUT, debounced, as a key-level merge of
//    only the keys that changed since the server's copy (so a second origin's
//    stale values for other keys cannot overwrite the first's); `pagehide`
//    flushes with `keepalive`.

import { loadPrefs, sanitizePrefs } from "./prefs";
import { onPrefsWritten } from "./prefsEvents";
import { trySetItem } from "./safeStorage";
import { useViewer } from "../store/viewer";

export const PREFS_ENDPOINT = "/api/prefs";
export const PREFS_PUT_DEBOUNCE_MS = 600;
/** A failed PUT is retried after this, doubling up to the cap. */
export const PREFS_RETRY_BASE_MS = 1000;
export const PREFS_RETRY_MAX_MS = 30_000;
const SLOT = "fv_prefs";

export type HydrateOutcome = "server" | "migrated" | "empty" | "offline";

interface SyncState {
  hydrated: boolean;
  online: boolean;
  applying: boolean;
  dirty: boolean;
  /** The prefs as the server last held them (as far as we know): a PUT
   *  sends only the keys that differ from it. */
  baseline: Record<string, unknown>;
  retryMs: number;
  inflight: Promise<boolean> | null;
  timer: ReturnType<typeof setTimeout> | null;
  stop: () => void;
}

let state: SyncState | null = null;

function localSlot(): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(SLOT);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** "ok": stored. "retry": network / 5xx, worth trying again. "drop": the server
 *  refused the body (4xx), so resending the same thing can never succeed. */
type PutResult = "ok" | "retry" | "drop";

async function put(s: SyncState, keepalive = false): Promise<PutResult> {
  // Key-level, not whole-slot: another origin (the busy-port fallback) may
  // have changed other keys since we last looked, and our stale copy of those
  // must not overwrite them. The server merges these keys into its slot.
  const cur = loadPrefs() as unknown as Record<string, unknown>;
  const changed: Record<string, unknown> = {};
  for (const k of Object.keys(cur)) {
    if (JSON.stringify(cur[k]) !== JSON.stringify(s.baseline[k])) changed[k] = cur[k];
  }
  if (Object.keys(changed).length === 0) return "ok";
  try {
    const res = await fetch(PREFS_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merge: { [SLOT]: changed } }),
      keepalive,
    });
    if (res.ok) {
      s.baseline = { ...s.baseline, ...changed };
      return "ok";
    }
    return res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429
      ? "drop"
      : "retry";
  } catch {
    return "retry";
  }
}

function flush(keepalive = false): Promise<boolean> {
  const s = state;
  if (!s) return Promise.resolve(true);
  if (s.timer !== null) clearTimeout(s.timer);
  s.timer = null;
  if (s.inflight) {
    // one PUT at a time; whatever changed meanwhile goes out right after it
    return s.inflight.then(() => (s.dirty ? flush(keepalive) : true));
  }
  if (!s.dirty || !s.online) return Promise.resolve(true);
  s.dirty = false;
  const run = put(s, keepalive).then((r) => {
    s.inflight = null;
    if (r === "ok") {
      s.retryMs = 0;
      return true;
    }
    if (r === "drop") return false;
    s.dirty = true; // not stored: keep it for the next attempt
    if (!keepalive && state === s && s.timer === null) {
      // (pagehide is best-effort: the page is going away, nothing to schedule)
      s.retryMs = Math.min(PREFS_RETRY_MAX_MS, s.retryMs ? s.retryMs * 2 : PREFS_RETRY_BASE_MS);
      s.timer = setTimeout(() => void flush(), s.retryMs);
    }
    return false;
  });
  s.inflight = run;
  return run;
}

/** Push any pending write now (tests; `pagehide`). */
export const flushPrefsNow = (): Promise<boolean> => flush();

/** Write the server's copy into localStorage and the open session, without
 *  echoing it back to the server. */
function applyServerSlot(value: Record<string, unknown>): void {
  const s = state!;
  s.applying = true;
  try {
    const clean = sanitizePrefs(value);
    trySetItem(SLOT, JSON.stringify(clean)); // best-effort: a full disk must not abort hydrate
    const st = useViewer.getState();
    st.setTheme(clean.theme);
    st.setAccent(clean.accent);
    st.setDensity(clean.density);
    st.setToolsLayout(clean.toolsLayout);
    st.setProfileWidth(clean.profileWidth);
    st.setProfileReduce(clean.profileReduce);
    st.setColorbarSide(clean.colorbarSide);
    st.setScaleBarVisible(clean.scaleBarVisible);
    st.setOverlay({
      color: clean.overlayColor,
      size: clean.overlaySize,
      lineWidth: clean.overlayLineWidth,
      endSymbol: clean.overlayEndSymbol,
    });
  } finally {
    s.applying = false;
  }
}

/** Start the sync once per page. Resolves with how the prefs were sourced. */
export async function startPrefsServerSync(): Promise<HydrateOutcome> {
  if (state) state.stop();
  const s: SyncState = {
    hydrated: false,
    online: false,
    applying: false,
    dirty: false,
    baseline: {},
    retryMs: 0,
    inflight: null,
    timer: null,
    stop: () => {},
  };
  state = s;
  let changedBeforeHydrate = false;
  // What the browser held when sync started: the reference for finding which
  // keys the user changed while the GET was in flight.
  const before = loadPrefs() as unknown as Record<string, unknown>;
  const unsub = onPrefsWritten(() => {
    if (s.applying) return;
    if (!s.hydrated) {
      changedBeforeHydrate = true;
      return;
    }
    s.dirty = true;
    if (s.timer !== null) clearTimeout(s.timer);
    s.timer = setTimeout(() => void flush(), PREFS_PUT_DEBOUNCE_MS);
  });
  const onHide = () => void flush(true);
  window.addEventListener("pagehide", onHide);
  s.stop = () => {
    unsub();
    window.removeEventListener("pagehide", onHide);
    if (s.timer !== null) clearTimeout(s.timer);
    if (state === s) state = null;
  };

  let held: Record<string, unknown> | null = null;
  try {
    const res = await fetch(PREFS_ENDPOINT);
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { slots?: unknown };
    if (!body.slots || typeof body.slots !== "object") throw new Error("bad shape");
    const v = (body.slots as Record<string, unknown>)[SLOT];
    held = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    s.hydrated = true; // offline: localStorage stays the source; writes stay local
    return "offline";
  }
  if (state !== s) return "offline"; // superseded by a newer start
  s.online = true;

  try {
    if (held) {
      // The server copy wins, except for keys the user changed while the GET
      // was in flight: those are newer and are merged on top of it. (Never
      // push the local blob alone: on a fresh origin it is a stub that would
      // wipe every other server pref.)
      const merged: Record<string, unknown> = { ...sanitizePrefs(held) };
      if (changedBeforeHydrate) {
        const now = loadPrefs() as unknown as Record<string, unknown>;
        for (const k of Object.keys(now)) {
          if (JSON.stringify(now[k]) !== JSON.stringify(before[k])) merged[k] = now[k];
        }
      }
      applyServerSlot(merged);
      if (!changedBeforeHydrate) {
        s.baseline = loadPrefs() as unknown as Record<string, unknown>;
        return "server";
      }
      // the early changes are the only difference from the server copy
      s.baseline = sanitizePrefs(held) as unknown as Record<string, unknown>;
      s.hydrated = true;
      s.dirty = true;
      await flush();
      return "server";
    }
  } finally {
    s.hydrated = true; // whatever happened above, write-through must come alive
  }
  if (!localSlot()) return "empty";
  s.baseline = {}; // the server holds nothing: upload every key once
  s.dirty = true; // the migration goes through flush so a failure is retried too
  await flush();
  return held ? "server" : "migrated";
}

/** Tests: stop listening and forget the page's sync. */
export function stopPrefsServerSync(): void {
  state?.stop();
}
