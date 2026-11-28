import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useDialogGuard } from "./DiscardGuard";
import ModalDialog from "./ModalDialog";
import FolderOpenDialog from "./FolderOpenDialog";
import GalleryGrid from "./GalleryGrid";
import ShortcutsOverlay from "./ShortcutsOverlay";
import { useViewer } from "../../store/viewer";

function backdropOf(dialog: HTMLElement) {
  return dialog.parentElement as HTMLElement;
}

function Saver() {
  const guard = useDialogGuard();
  return (
    <>
      <input aria-label="name" />
      <button onClick={() => guard.markClean()}>Save</button>
    </>
  );
}

describe("ModalDialog discard guard", () => {
  it("still asks after a real edit", () => {
    const onClose = vi.fn();
    render(
      <ModalDialog ariaLabel="D" className="x" onClose={onClose}>
        <input aria-label="name" />
      </ModalDialog>,
    );
    fireEvent.change(screen.getByLabelText("name"), { target: { value: "a" } });
    fireEvent.mouseDown(backdropOf(screen.getByRole("dialog")));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard your changes?")).toBeInTheDocument();
  });

  it("ignores search boxes and [data-no-guard] regions", () => {
    const onClose = vi.fn();
    render(
      <ModalDialog ariaLabel="D" className="x" onClose={onClose}>
        <input type="search" aria-label="find" />
        <div data-no-guard>
          <select aria-label="kind" defaultValue="a">
            <option>a</option>
            <option>b</option>
          </select>
        </div>
      </ModalDialog>,
    );
    fireEvent.change(screen.getByLabelText("find"), { target: { value: "q" } });
    fireEvent.change(screen.getByLabelText("kind"), { target: { value: "b" } });
    fireEvent.mouseDown(backdropOf(screen.getByRole("dialog")));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("markClean after a save lets the backdrop close silently", () => {
    const onClose = vi.fn();
    render(
      <ModalDialog ariaLabel="D" className="x" onClose={onClose}>
        <Saver />
      </ModalDialog>,
    );
    fireEvent.change(screen.getByLabelText("name"), { target: { value: "a" } });
    fireEvent.click(screen.getByText("Save"));
    fireEvent.mouseDown(backdropOf(screen.getByRole("dialog")));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("dialogs without data to lose", () => {
  it("shortcuts overlay closes on backdrop even after input events", () => {
    useViewer.setState({ shorts: true });
    render(<ShortcutsOverlay />);
    const dialog = screen.getByRole("dialog");
    fireEvent.input(dialog, { target: {} });
    fireEvent.mouseDown(backdropOf(dialog));
    expect(useViewer.getState().shorts).toBe(false);
  });

  it("gallery closes on backdrop after an input event", () => {
    useViewer.setState({ galleryOpen: true, order: [], images: {} });
    render(<GalleryGrid />);
    const dialog = screen.getByRole("dialog");
    fireEvent.input(dialog);
    fireEvent.mouseDown(backdropOf(dialog));
    expect(useViewer.getState().galleryOpen).toBe(false);
  });

  it("folder dialog: ticking a file does not count as an edit", () => {
    useViewer.setState({
      folderOpen: true,
      launchContext: { dir: "/d", files: [{ path: "/d/a.tif", name: "a.tif" }] } as never,
    });
    render(<FolderOpenDialog />);
    fireEvent.click(screen.getByRole("checkbox", { name: /a\.tif/ }));
    fireEvent.mouseDown(backdropOf(screen.getByRole("dialog")));
    expect(useViewer.getState().folderOpen).toBe(false);
  });
});
