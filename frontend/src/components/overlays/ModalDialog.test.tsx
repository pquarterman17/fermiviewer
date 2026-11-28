import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { registerEscape } from "../../lib/escapeStack";
import ModalDialog from "./ModalDialog";
import { TOOL_WINDOW_SPAN, toolWindowZIndex } from "../../styles/zLayers";

function Fixture({ onClose = () => undefined }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open dialog</button>
      {open && (
        <ModalDialog
          ariaLabel="Test dialog"
          className="test-dialog"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <button>First</button>
          <button>Last</button>
        </ModalDialog>
      )}
    </>
  );
}

describe("ModalDialog", () => {
  it("provides modal semantics and focuses the first control", async () => {
    render(<Fixture />);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    expect(screen.getByRole("dialog", { name: "Test dialog" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "First" })).toHaveFocus());
  });

  it("wraps focus in both directions", async () => {
    render(<Fixture />);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    await waitFor(() => expect(first).toHaveFocus());
    last.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
  });

  it("closes with Escape and restores focus to the opener", async () => {
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    const opener = screen.getByRole("button", { name: "Open dialog" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    await waitFor(() => expect(screen.getByRole("button", { name: "First" })).toHaveFocus());
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("only closes when the backdrop itself is pressed", () => {
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stacks above the floating tool-window layer, even at its max z", () => {
    render(<Fixture />);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const backdrop = screen.getByRole("dialog", { name: "Test dialog" })
      .parentElement!;
    const backdropZ = Number(getComputedStyle(backdrop).zIndex);
    expect(backdropZ).toBeGreaterThan(toolWindowZIndex(TOOL_WINDOW_SPAN));
  });
});

describe("ModalDialog focus hygiene", () => {
  it("skips hidden controls when choosing initial focus", async () => {
    render(
      <ModalDialog ariaLabel="Hidden first" className="t" onClose={() => undefined}>
        <button style={{ display: "none" }}>Hidden</button>
        <button>Real</button>
      </ModalDialog>,
    );
    // focus() on a display:none control is a silent no-op, which would leave
    // the dialog with nothing focused at all.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Real" })).toHaveFocus(),
    );
  });

});

describe("ModalDialog discard guard", () => {
  function Form({ onClose }: { onClose: () => void }) {
    return (
      <ModalDialog ariaLabel="Form dialog" className="t" onClose={onClose}>
        <input aria-label="Name" />
        <button>Done</button>
      </ModalDialog>
    );
  }

  it("closes silently on backdrop and Escape while nothing is edited", () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Form dialog" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Discard your changes?")).toBeNull();
  });

  it("asks before a backdrop click throws away an edit", () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Form dialog" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Discard your changes?" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("group", { name: "Discard your changes?" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("x");
    fireEvent.mouseDown(dialog.parentElement!);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("Escape is an explicit cancel: it closes an edited dialog without asking", () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Form dialog" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("group", { name: "Discard your changes?" })).toBeNull();
  });

  it("with the question showing, Escape means Keep editing", () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Form dialog" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.mouseDown(dialog.parentElement!);
    expect(screen.getByRole("group", { name: "Discard your changes?" })).toBeVisible();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Discard your changes?" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("x");
  });

  it("one Escape closes only the dialog, even with focus outside it", () => {
    const onClose = vi.fn();
    const below = vi.fn(() => true);
    const off = registerEscape("tool", below);
    render(<Form onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(below).not.toHaveBeenCalled();
    off();
  });

  it("a dialog without inputs is never edited, and a guard opt-out always closes", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ModalDialog ariaLabel="Plain" className="t" onClose={onClose}>
        <button>Ok</button>
      </ModalDialog>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ok" }));
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(onClose).toHaveBeenCalledOnce();
    rerender(
      <ModalDialog ariaLabel="Live" className="t" onClose={onClose} guardDiscard={false}>
        <input aria-label="Live field" />
      </ModalDialog>,
    );
    fireEvent.change(screen.getByLabelText("Live field"), { target: { value: "x" } });
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
