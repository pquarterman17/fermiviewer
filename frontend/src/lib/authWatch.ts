// Mid-session auth loss. The API needs the per-launch token (an HttpOnly
// cookie, docs/api_auth.md). If the server restarts with a new token, or the
// cookie disappears, every /api call answers 401 and the stage goes blank
// while the status bar still said "connected". Every API call is a plain
// same-origin fetch(), so one wrapper sees them all.

import { markSessionExpired, SESSION_EXPIRED_MESSAGE } from "./lifecycle";
import { useViewer } from "../store/viewer";

// /api/health is exempt on the server; the dev bootstrap route is part of
// signing in, not an authenticated call.
const NOT_WATCHED = ["/api/health", "/api/auth/"];

function apiPath(input: RequestInfo | URL): string | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin) return null;
    return url.pathname.startsWith("/api/") ? url.pathname : null;
  } catch {
    return null;
  }
}

/** Wrap `window.fetch` once. Returns the undo (tests). */
export function installAuthWatch(): () => void {
  // Bound once: fetch must be called on window, and undo puts back this.
  const previous: typeof window.fetch = window.fetch.bind(window);
  const watched: typeof window.fetch = async (input, init) => {
    const res = await previous(input, init);
    if (res.status === 401) {
      const path = apiPath(input);
      if (path && !NOT_WATCHED.some((p) => path.startsWith(p))) {
        markSessionExpired();
        useViewer.getState().setStatus(SESSION_EXPIRED_MESSAGE);
      }
    }
    return res;
  };
  window.fetch = watched;
  return () => {
    if (window.fetch === watched) window.fetch = previous;
  };
}
