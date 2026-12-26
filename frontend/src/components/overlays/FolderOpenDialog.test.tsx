// FolderOpenDialog: when launched from a folder, lists its supported
// images (pre-checked) and opens the selected ones by server-side path.
// Folder import (items 2-3) is wired to lib/folderImport's importFolders,
// which is mocked here — its own seeding/orchestration behavior is
// covered by folderImport.test.ts against the real store.

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { attachShell, detachShell, fakeDialogRoute } from "../../test/nativeShell";

vi.mock("../../lib/api", () => ({
  supportedExtensions: () => Promise.resolve([".tif", ".dm4"]),
}));

vi.mock("../../lib/folderImport", () => ({
  importFolders: vi.fn(() => Promise.resolve()),
}));

const openPaths = vi.fn((..._a: unknown[]) => Promise.resolve());
const openFiles = vi.fn((..._a: unknown[]) => Promise.resolve());

const state = {
  folderOpen: true,
  setFolderOpen: vi.fn(),
  launchContext: {
    dir: "C:\\data\\session",
    files: [
      { name: "a.dm4", path: "C:\\data\\session\\a.dm4" },
      { name: "b.tif", path: "C:\\data\\session\\b.tif" },
    ],
  },
  openPaths,
  openFiles,
  setStatus: vi.fn(),
};

vi.mock("../../store/viewer", () => ({
  useViewer: Object.assign((sel: (s: typeof state) => unknown) => sel(state), {
    getState: () => state,
  }),
}));

import { importFolders } from "../../lib/folderImport";
import FolderOpenDialog from "./FolderOpenDialog";

describe("FolderOpenDialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the launch folder's files, pre-checked", () => {
    render(<FolderOpenDialog />);
    expect(screen.getByText("C:\\data\\session")).toBeTruthy();
    const boxes = within(screen.getByRole("list")).getAllByRole(
      "checkbox",
    ) as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => b.checked)).toBe(true);
  });

  it("opens the selected paths and closes", async () => {
    render(<FolderOpenDialog />);
    fireEvent.click(screen.getByRole("button", { name: /^Open/ }));
    await waitFor(() => expect(openPaths).toHaveBeenCalled());
    expect(openPaths).toHaveBeenCalledWith([
      "C:\\data\\session\\a.dm4",
      "C:\\data\\session\\b.tif",
    ]);
    expect(state.setFolderOpen).toHaveBeenCalledWith(false);
  });

  it("excludes an unchecked file from the open set", async () => {
    render(<FolderOpenDialog />);
    const boxes = within(screen.getByRole("list")).getAllByRole(
      "checkbox",
    ) as HTMLInputElement[];
    fireEvent.click(boxes[0]); // uncheck a.dm4
    fireEvent.click(screen.getByRole("button", { name: /^Open/ }));
    await waitFor(() => expect(openPaths).toHaveBeenCalled());
    expect(openPaths).toHaveBeenCalledWith(["C:\\data\\session\\b.tif"]);
  });

  it("disables the Import button until a folder path is entered", () => {
    render(<FolderOpenDialog />);
    const importBtn = screen.getByRole("button", { name: /^Import folder/ });
    expect(importBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Import folder(s)"), {
      target: { value: "/data/400C" },
    });
    expect(importBtn).toBeEnabled();
  });

  it("shows the recursion/cap/skip policy up front, before any import (item 5)", () => {
    render(<FolderOpenDialog />);
    expect(screen.getByText(/recurses fully/)).toBeTruthy();
    expect(screen.getByText(/cap at 500 files/)).toBeTruthy();
  });

  it("imports the typed folder paths, split on newlines, with the merge flag", async () => {
    render(<FolderOpenDialog />);
    fireEvent.change(screen.getByLabelText("Import folder(s)"), {
      target: { value: "/data/400C\n/data/500C\n" },
    });
    fireEvent.click(screen.getByText("Merge into one group"));
    fireEvent.click(screen.getByRole("button", { name: /^Import folder/ }));
    await waitFor(() => expect(importFolders).toHaveBeenCalled());
    expect(vi.mocked(importFolders)).toHaveBeenCalledWith(
      ["/data/400C", "/data/500C"],
      { merge: true },
    );
    expect(state.setFolderOpen).toHaveBeenCalledWith(false);
  });
});

describe("FolderOpenDialog inside a desktop shell", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    detachShell();
    vi.unstubAllGlobals();
  });

  it("offers no native folder button in a browser tab", () => {
    render(<FolderOpenDialog />);
    expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
    // and the typed list is still there
    expect(screen.getByLabelText("Import folder(s)")).toBeTruthy();
  });

  it("adds each folder picked with the native dialog to the editable list", async () => {
    attachShell();
    const picks = ["/data/400C", "/data/500C", "/data/400C"];
    const route = fakeDialogRoute(() => [picks.shift() ?? "/none"]);
    render(<FolderOpenDialog />);
    const list = screen.getByLabelText("Import folder(s)") as HTMLTextAreaElement;
    const choose = screen.getByRole("button", { name: "Choose folder…" });

    fireEvent.click(choose);
    await waitFor(() => expect(list.value).toBe("/data/400C"));
    fireEvent.click(choose);
    await waitFor(() => expect(list.value).toBe("/data/400C\n/data/500C"));
    fireEvent.click(choose); // the same folder again is not listed twice
    await act(() => route.settled());
    expect(list.value).toBe("/data/400C\n/data/500C");
    // every dialog starts in the launch folder
    expect(route.bodies()).toEqual(
      Array(3).fill({ kind: "pick-folder", directory: "C:\\data\\session" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Import folders \(2\)/ }));
    expect(vi.mocked(importFolders)).toHaveBeenCalledWith(
      ["/data/400C", "/data/500C"],
      { merge: false },
    );
  });

  it("leaves the list alone when the folder dialog is cancelled", async () => {
    attachShell();
    const route = fakeDialogRoute(() => null);
    render(<FolderOpenDialog />);
    const list = screen.getByLabelText("Import folder(s)") as HTMLTextAreaElement;
    fireEvent.change(list, { target: { value: "/typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await act(() => route.settled());
    expect(route.kinds()).toEqual(["pick-folder"]);
    expect(list.value).toBe("/typed");
    expect(state.setStatus).not.toHaveBeenCalled();
    expect(state.setFolderOpen).not.toHaveBeenCalled();
  });

  it("opens files chosen through Browse elsewhere by path", async () => {
    attachShell();
    const route = fakeDialogRoute(() => ["D:\\other\\c.dm4"]);
    render(<FolderOpenDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Browse elsewhere…" }));
    await act(() => route.settled());
    expect(openPaths).toHaveBeenCalledWith(["D:\\other\\c.dm4"]);
    expect(route.kinds()).toEqual(["open-files"]);
    expect(openFiles).not.toHaveBeenCalled(); // no upload
  });
});
