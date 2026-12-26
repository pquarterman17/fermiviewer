// What the page tells the server over /api/ws, so it can tell a closed tab from
// a sleeping one (src/fermiviewer/presence.py), and the wake-up reconnect.
// Ported from quantized frontend/src/lib/tabs.ts (its BUG-037, PR #2084).

/** Per-tab (sessionStorage): the id of the page last loaded here. A reload, or
 *  a discarded tab opened again, names it so the server stops waiting for it. */
export const PAGE_KEY = "fv.presence.page";

const pageId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let previous: string | undefined; // read once, sent once

/** The page this load replaced, or "". A duplicated tab and `window.open` copy
 *  sessionStorage while the original may only be asleep, so it is named only
 *  for a reload or a discarded tab opened again. */
function replaced(): string {
  try {
    const last = sessionStorage.getItem(PAGE_KEY) ?? "";
    sessionStorage.setItem(PAGE_KEY, pageId);
    const load = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded;
    return load?.type === "reload" || discarded ? last : "";
  } catch {
    return ""; // storage unavailable: the server waits longer, nothing else changes
  }
}

let socket: WebSocket;
let installed = false;

/** Call when `ws` opens. Introduces this page on the socket and, once per page
 *  load, installs the goodbye and the wake-up listeners. `wake` reconnects at
 *  once if a retry is pending. */
export function tie(ws: WebSocket, wake: () => void): void {
  socket = ws;
  previous ??= replaced();
  if (ws.readyState === ws.OPEN) {
    ws.send(`hello ${pageId} ${previous}`.trimEnd());
    previous = "";
  }
  if (installed) return;
  installed = true;
  // A close, a reload and a navigation ask `beforeunload` first. A browser
  // DISCARDING the tab does not, yet runs `pagehide` as for a close (Chromium),
  // so only an unload that was asked about is a goodbye.
  let asked = false;
  window.addEventListener("beforeunload", () => {
    asked = true;
  });
  // `persisted === false` exactly: a page entering the back/forward cache may
  // come back, and a desktop shell's synthetic `pagehide` has no flag.
  window.addEventListener("pagehide", (e) => {
    if (asked && e.persisted === false && socket.readyState === socket.OPEN) socket.send("closing");
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) wake();
  });
  window.addEventListener("online", wake);
  document.addEventListener("resume", wake);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake();
    // Still here and now hidden: that unload was cancelled. Only a hidden tab
    // is discarded. (A real unload runs `pagehide` before this.)
    else asked = false;
  });
}
