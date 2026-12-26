// Closing a dialog that a menu entry opened must not strand focus on <body>:
// the entry is gone with its dropdown, so fall back to the main stage (where
// the workspace keys work), or to that menu's bar button when there is none.

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import ModalDialog from "./ModalDialog";

function Shell({ stage = true }: { stage?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  return (
    <div>
      <div role="menubar">
        <div className="fvd-menu-root">
          <button className="fvd-menu-item" onClick={() => setMenuOpen(true)}>
            File
          </button>
          {menuOpen && (
            <div className="fvd-menu-dropdown" role="menu" aria-label="File">
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setDialog(true);
                }}
              >
                Export…
              </button>
            </div>
          )}
        </div>
      </div>
      {stage && <div className="fvd-stage" />}
      <button onClick={() => setDialog(true)}>Plain opener</button>
      {dialog && (
        <ModalDialog ariaLabel="Dlg" className="x" onClose={() => setDialog(false)}>
          <button>Inside</button>
        </ModalDialog>
      )}
    </div>
  );
}

describe("ModalDialog focus restore fallbacks", () => {
  it("returns to the stage when the menu entry that opened it is gone", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    await user.click(screen.getByText("File"));
    await user.click(screen.getByText("Export…"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".fvd-stage")).toHaveFocus();
  });

  it("returns to the menu-bar button when there is no stage to take focus", async () => {
    const user = userEvent.setup();
    render(<Shell stage={false} />);
    await user.click(screen.getByText("File"));
    await user.click(screen.getByText("Export…"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("File")).toHaveFocus();
  });

  it("still restores a live opener, and falls back to the stage otherwise", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Shell />);
    await user.click(screen.getByText("Plain opener"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByText("Plain opener")).toHaveFocus();
    unmount();

    // opener removed while the dialog is open (e.g. a transient control)
    function Gone() {
      const [show, setShow] = useState(true);
      const [dialog, setDialog] = useState(false);
      return (
        <div>
          <div className="fvd-stage" />
          {show && (
            <button
              onClick={() => {
                setShow(false);
                setDialog(true);
              }}
            >
              Transient
            </button>
          )}
          {dialog && (
            <ModalDialog ariaLabel="D2" className="x" onClose={() => setDialog(false)}>
              <button>Inside</button>
            </ModalDialog>
          )}
        </div>
      );
    }
    render(<Gone />);
    await user.click(screen.getByText("Transient"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(document.querySelector(".fvd-stage")).toHaveFocus();
  });
});
