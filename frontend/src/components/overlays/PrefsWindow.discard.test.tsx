// Through the real open path (LazyOverlays -> PrefsWindow -> ModalDialog, real
// store): an edited Preferences draft is not thrown away by a stray backdrop
// click, while Escape stays an explicit cancel.

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useViewer } from "../../store/viewer";
import LazyOverlays from "./LazyOverlays";

async function openPrefs() {
  useViewer.setState({ prefsOpen: true });
  render(<LazyOverlays />);
  return screen.findByRole("dialog", { name: "Preferences" });
}

function editFirstSelect(dialog: HTMLElement): void {
  const select = dialog.querySelector("select");
  expect(select).not.toBeNull();
  const next = Array.from(select!.options).find((o) => o.value !== select!.value)!;
  fireEvent.change(select!, { target: { value: next.value } });
}

describe("PrefsWindow discard guard", () => {
  beforeEach(() => {
    localStorage.clear();
    useViewer.setState({ prefsOpen: false });
  });

  it("asks before a backdrop click discards an edited field", async () => {
    const dialog = await openPrefs();
    editFirstSelect(dialog);
    fireEvent.mouseDown(dialog.parentElement!);
    expect(useViewer.getState().prefsOpen).toBe(true);
    expect(screen.getByRole("group", { name: "Discard your changes?" })).toBeVisible();
  });

  it("closes an unedited dialog on a backdrop click", async () => {
    const dialog = await openPrefs();
    fireEvent.mouseDown(dialog.parentElement!);
    expect(useViewer.getState().prefsOpen).toBe(false);
  });

  it("Escape cancels an edited dialog without asking", async () => {
    const dialog = await openPrefs();
    editFirstSelect(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(useViewer.getState().prefsOpen).toBe(false);
  });
});
