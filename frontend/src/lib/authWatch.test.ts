import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installAuthWatch } from "./authWatch";
import { SESSION_EXPIRED_MESSAGE, useConnection } from "./lifecycle";
import { useViewer } from "../store/viewer";

let undo: () => void;
let respond: (url: string) => Response;
const realFetch = window.fetch;

beforeEach(() => {
  useConnection.setState({ connected: true, sessionExpired: false });
  useViewer.setState({ status: "ready" });
  window.fetch = vi.fn(async (input: RequestInfo | URL) =>
    respond(typeof input === "string" ? input : String(input))) as typeof window.fetch;
  undo = installAuthWatch();
});

afterEach(() => {
  undo();
  window.fetch = realFetch;
});

const unauthorized = () => new Response('{"detail":"missing or invalid API token"}', { status: 401 });

describe("installAuthWatch", () => {
  it("flags the session when an /api call is refused with 401", async () => {
    respond = unauthorized;
    const res = await fetch("/api/session/images");
    expect(res.status).toBe(401); // the caller still sees the response
    const state = useConnection.getState();
    expect(state.sessionExpired).toBe(true);
    expect(state.connected).toBe(false);
    expect(useViewer.getState().status).toBe(SESSION_EXPIRED_MESSAGE);
  });

  it("also catches absolute same-origin URLs and Request objects", async () => {
    respond = unauthorized;
    await fetch(new Request(`${window.location.origin}/api/image/x/data16`));
    expect(useConnection.getState().sessionExpired).toBe(true);
  });

  it.each([
    ["a successful call", "/api/session/images", 200],
    ["a 403", "/api/session/open", 403],
    ["a 404", "/api/image/missing", 404],
    ["the exempt health probe", "/api/health", 401],
    ["the dev bootstrap route", "/api/auth/bootstrap?token=x", 401],
    ["a non-API URL", "/assets/app.js", 401],
    ["another origin", "https://example.test/api/x", 401],
  ])("ignores %s", async (_name, url, status) => {
    respond = () => new Response("{}", { status });
    await fetch(url);
    expect(useConnection.getState().sessionExpired).toBe(false);
    expect(useViewer.getState().status).toBe("ready");
  });

  it("undo restores the original fetch", () => {
    const watched = window.fetch;
    undo();
    expect(window.fetch).not.toBe(watched);
    undo = installAuthWatch();
  });
});
