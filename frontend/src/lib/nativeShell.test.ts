import { afterEach, describe, expect, it, vi } from "vitest";

import { attachShell, detachShell, fakeDialogRoute } from "../test/nativeShell";
import {
  NoShellError,
  nativeDialog,
  nativeShell,
  pickNativeFiles,
  withChosenPath,
} from "./nativeShell";

afterEach(() => {
  detachShell();
  document.cookie = "fv_shell_1=; Max-Age=0; path=/";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("nativeShell", () => {
  it("is null in a plain browser tab", () => {
    expect(nativeShell()).toBeNull();
  });

  it("reads the marker for this page's own port only", () => {
    // another server on this host (cookies are not scoped by port)
    document.cookie = "fv_shell_1=tauri; path=/";
    expect(nativeShell()).toBeNull();
    attachShell("pywebview");
    expect(nativeShell()).toBe("pywebview");
  });

  it("treats a cleared marker as no shell", () => {
    attachShell();
    expect(nativeShell()).toBe("tauri");
    detachShell();
    expect(nativeShell()).toBeNull();
  });
});

describe("nativeDialog", () => {
  it("posts the kind and options, and returns the chosen paths", async () => {
    const route = fakeDialogRoute(() => ["/data/a.dm4", "/data/b.tif"]);
    const paths = await nativeDialog("open-files", { directory: "/data" });
    expect(paths).toEqual(["/data/a.dm4", "/data/b.tif"]);
    const init = route.fetch.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(route.bodies()).toEqual([{ kind: "open-files", directory: "/data" }]);
  });

  it("resolves null for a cancelled dialog", async () => {
    fakeDialogRoute(() => null);
    expect(await nativeDialog("pick-folder")).toBeNull();
    fakeDialogRoute(() => []);
    expect(await nativeDialog("pick-folder")).toBeNull();
  });

  it("rejects with the server's reason when the dialog could not be shown", async () => {
    fakeDialogRoute(() => ({ status: 409, detail: "another file dialog is already open" }));
    await expect(nativeDialog("pick-folder")).rejects.toThrow(
      "another file dialog is already open",
    );
  });
});

describe("withChosenPath", () => {
  it("prompts synchronously when no shell is attached", () => {
    const route = fakeDialogRoute(() => ["/never"]);
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("/typed/p.fvp");
    const onPath = vi.fn();
    withChosenPath("save-project", "Save where?", onPath, vi.fn());
    // already called: today's behaviour, inside the click
    expect(onPath).toHaveBeenCalledWith("/typed/p.fvp");
    expect(prompt).toHaveBeenCalledWith("Save where?");
    expect(route.fetch).not.toHaveBeenCalled();
  });

  it("uses the native dialog, and never the prompt, when a shell is attached", async () => {
    attachShell();
    const route = fakeDialogRoute(() => ["/picked/p.fvp"]);
    const prompt = vi.spyOn(window, "prompt");
    const onPath = vi.fn();
    withChosenPath("save-project", "Save where?", onPath, vi.fn(), {
      filename: "study.fvp",
    });
    await route.settled();
    expect(onPath).toHaveBeenCalledWith("/picked/p.fvp");
    expect(route.bodies()).toEqual([{ kind: "save-project", filename: "study.fvp" }]);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("does nothing on cancel: no path, no error, no fallback prompt", async () => {
    attachShell();
    const route = fakeDialogRoute(() => null);
    const prompt = vi.spyOn(window, "prompt");
    const onPath = vi.fn();
    const onError = vi.fn();
    withChosenPath("open-project", "Open what?", onPath, onError);
    await route.settled();
    expect(route.kinds()).toEqual(["open-project"]);
    expect(onPath).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("reports a failed dialog and does not fall back to the prompt", async () => {
    attachShell();
    const route = fakeDialogRoute(() => ({ status: 502, detail: "no display" }));
    const prompt = vi.spyOn(window, "prompt");
    const onPath = vi.fn();
    const onError = vi.fn();
    withChosenPath("pick-folder", "Which folder?", onPath, onError);
    await route.settled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect((onError.mock.calls[0][0] as Error).message).toBe("no display");
    expect(onPath).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
  });
});

// The marker is a readable cookie, and cookies are not scoped by port: a page
// on another local port can plant one for this port. The server then has no
// dialog route (404). That must cost one click at most, not the file commands.
describe("a marker that no shell stands behind", () => {
  const noRoute = () => ({ status: 404, detail: "Not Found" });

  it("falls back to the typed path and forgets the marker", async () => {
    attachShell();
    const route = fakeDialogRoute(noRoute);
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("/typed/p.fvp");
    const onPath = vi.fn();
    const onError = vi.fn();
    withChosenPath("open-project", "Open what?", onPath, onError);
    await route.settled();
    expect(prompt).toHaveBeenCalledWith("Open what?");
    expect(onPath).toHaveBeenCalledWith("/typed/p.fvp");
    expect(onError).not.toHaveBeenCalled();
    expect(nativeShell()).toBeNull();

    // the next use does not ask the server at all
    withChosenPath("open-project", "Open what?", onPath, onError);
    expect(route.fetch).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it("hands a file pick to the caller's fallback", async () => {
    attachShell();
    const route = fakeDialogRoute(noRoute);
    const open = vi.fn(() => Promise.resolve());
    const onError = vi.fn();
    const fallback = vi.fn();
    pickNativeFiles(open, onError, fallback);
    await route.settled();
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(nativeShell()).toBeNull();
  });

  it("rejects a bare dialog with a reason a person can act on", async () => {
    attachShell();
    fakeDialogRoute(noRoute);
    await expect(nativeDialog("pick-folder")).rejects.toBeInstanceOf(NoShellError);
    expect(nativeShell()).toBeNull();
    attachShell();
    await expect(nativeDialog("pick-folder")).rejects.toThrow(/type the path/);
  });

  it("keeps the marker through every other refusal", async () => {
    attachShell();
    fakeDialogRoute(() => ({ status: 409, detail: "another file dialog is already open" }));
    await expect(nativeDialog("pick-folder")).rejects.not.toBeInstanceOf(NoShellError);
    expect(nativeShell()).toBe("tauri");
  });
});

describe("pickNativeFiles", () => {
  it("opens the chosen files by path", async () => {
    const route = fakeDialogRoute(() => ["/d/a.dm4", "/d/b.tif"]);
    const open = vi.fn(() => Promise.resolve());
    pickNativeFiles(open, vi.fn());
    await route.settled();
    expect(open).toHaveBeenCalledWith(["/d/a.dm4", "/d/b.tif"]);
    expect(route.kinds()).toEqual(["open-files"]);
  });

  it("opens nothing on cancel and reports an open that fails", async () => {
    const cancelled = fakeDialogRoute(() => null);
    const open = vi.fn(() => Promise.reject(new Error("unreadable")));
    const onError = vi.fn();
    pickNativeFiles(open, onError);
    await cancelled.settled();
    expect(open).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    const chosen = fakeDialogRoute(() => ["/d/a.dm4"]);
    pickNativeFiles(open, onError);
    await chosen.settled();
    expect((onError.mock.calls[0][0] as Error).message).toBe("unreadable");
  });
});
