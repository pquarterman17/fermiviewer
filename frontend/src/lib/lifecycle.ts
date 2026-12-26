// Client-presence socket: the server shuts itself down when the last
// tab is closed (desktop-style lifecycle); what the page says on the socket
// is lib/tabs.ts. Reconnects with backoff so a backend restart in dev
// doesn't strand the page, and at once when the page wakes. Connection state
// is published for the status bar's connected/offline segment.

import { create } from "zustand";

import { tie } from "./tabs";

export const SESSION_EXPIRED_MESSAGE = "Session expired — relaunch FermiViewer";

export const useConnection = create<{
  connected: boolean;
  /** The API refused our token (401): the server was restarted with a new
   * one, or the cookie is gone. Only a relaunch fixes it, so it is sticky. */
  sessionExpired: boolean;
}>(() => ({
  connected: false,
  sessionExpired: false,
}));

/** Record that the API answered 401. Idempotent; never reset (a relaunch
 * loads a fresh page). */
export function markSessionExpired(): void {
  useConnection.setState({ sessionExpired: true, connected: false });
}

/** An authenticated no-op request. The WebSocket cannot say why it failed
 * (a refused upgrade reads as a plain close), so a close is followed by this:
 * a 401 trips the fetch watch (authWatch.ts); anything else is just "offline". */
function probeAuth(): void {
  void fetch("/api/session/launch-dir").catch(() => undefined);
}

export function connectLifecycle(): void {
  let delay = 500;
  let timer = 0; // a pending retry

  // The page woke or the network is back: do not sit out the back-off.
  const wake = () => {
    delay = 500;
    if (!timer) return;
    clearTimeout(timer);
    connect();
  };

  const connect = () => {
    timer = 0;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/api/ws`);
    ws.onopen = () => {
      if (useConnection.getState().sessionExpired) return ws.close();
      delay = 500;
      useConnection.setState({ connected: true });
      tie(ws, wake);
    };
    ws.onclose = () => {
      if (useConnection.getState().sessionExpired) return; // retrying cannot help
      useConnection.setState({ connected: false });
      probeAuth();
      timer = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 8000);
    };
    ws.onerror = () => ws.close();
  };

  connect();
}
