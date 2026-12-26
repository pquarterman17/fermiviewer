// File ▸ Open… / Ctrl+O inside a desktop shell: the shell's native file
// dialog, and the files opened by path (in place, not uploaded). In a browser
// tab the hidden <input type=file> is clicked, as before.

import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../../store/viewer";
import { attachShell, detachShell, fakeDialogRoute } from "../../test/nativeShell";
import MenuBar from "./MenuBar";

vi.mock("../../lib/api", async (orig) => ({
  ...(await orig<typeof import("../../lib/api")>()),
  supportedExtensions: vi.fn(() => Promise.resolve([])),
}));

const initialState = useViewer.getState();
const openPaths = vi.fn((_paths: string[]) => Promise.resolve());
const setStatus = vi.fn();

function fileInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input in the menu bar");
  return input;
}

beforeEach(() => {
  vi.clearAllMocks();
  useViewer.setState({ ...initialState, launchContext: null, openPaths, setStatus }, true);
});

afterEach(() => {
  detachShell();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MenuBar Open inside a desktop shell", () => {
  it("clicks the browser file input when no shell is attached", () => {
    const route = fakeDialogRoute(() => ["/never"]);
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(click).toHaveBeenCalledTimes(1);
    expect(route.fetch).not.toHaveBeenCalled();
  });

  it("asks the shell for files and opens them by path", async () => {
    attachShell();
    const route = fakeDialogRoute(() => ["D:\\em\\a.dm4", "D:\\em\\b.tif"]);
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await route.settled();
    expect(openPaths).toHaveBeenCalledWith(["D:\\em\\a.dm4", "D:\\em\\b.tif"]);
    expect(route.kinds()).toEqual(["open-files"]);
    expect(click).not.toHaveBeenCalled(); // no second, browser picker
  });

  it("falls back to the browser picker when no shell stands behind the marker", async () => {
    attachShell();
    const route = fakeDialogRoute(() => ({ status: 404, detail: "Not Found" }));
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await route.settled();
    expect(click).toHaveBeenCalledTimes(1);
    expect(openPaths).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("still offers the launch folder's files first", () => {
    attachShell();
    const route = fakeDialogRoute(() => ["/never"]);
    const setFolderOpen = vi.fn();
    useViewer.setState({
      launchContext: { dir: "/data", files: [{ name: "a.dm4", path: "/data/a.dm4" }] },
      setFolderOpen,
    });
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(setFolderOpen).toHaveBeenCalledWith(true);
    expect(route.fetch).not.toHaveBeenCalled();
  });

  it("opens nothing, and shows no browser picker, when the dialog is cancelled", async () => {
    attachShell();
    const route = fakeDialogRoute(() => null);
    render(<MenuBar onFit={() => {}} onActualSize={() => {}} />);
    const click = vi.spyOn(fileInput(), "click").mockImplementation(() => {});
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await route.settled();
    expect(route.kinds()).toEqual(["open-files"]);
    expect(openPaths).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalled();
  });
});
