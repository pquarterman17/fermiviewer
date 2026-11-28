import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { registerEscape } from "../../lib/escapeStack";
import DesktopMenus, { type MenuEntry } from "./DesktopMenus";

const action = vi.fn();
const menus: Record<string, MenuEntry[]> = {
  File: [
    { label: "Open", action },
    { kind: "sep" },
    {
      label: "Open recent",
      submenu: [
        { label: "Alpha", action },
        { label: "Unavailable", action, disabled: true },
        { label: "Beta", action },
      ],
    },
  ],
  Edit: [
    { label: "Undo", action, disabled: true },
    { label: "Preferences", action },
  ],
};

describe("DesktopMenus keyboard navigation", () => {
  it("exposes menubar/menu semantics and opens with ArrowDown", async () => {
    render(<DesktopMenus menus={menus} />);
    const file = screen.getByRole("menuitem", { name: "File" });
    expect(screen.getByRole("menubar")).toContainElement(file);
    expect(file).toHaveAttribute("aria-haspopup", "menu");
    expect(file).toHaveAttribute("aria-expanded", "false");
    expect(file).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveAttribute(
      "tabindex",
      "-1",
    );

    file.focus();
    fireEvent.keyDown(file, { key: "ArrowDown" });
    expect(screen.getByRole("menu", { name: "File" })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open" })).toHaveFocus());
    expect(file).toHaveAttribute("aria-expanded", "true");
  });

  it("cycles enabled items and traverses a submenu", async () => {
    render(<DesktopMenus menus={menus} />);
    const file = screen.getByRole("menuitem", { name: "File" });
    fireEvent.keyDown(file, { key: "ArrowDown" });
    const open = screen.getByRole("menuitem", { name: "Open" });
    await waitFor(() => expect(open).toHaveFocus());

    fireEvent.keyDown(open, { key: "ArrowDown" });
    const recent = screen.getByRole("menuitem", { name: "Open recent" });
    expect(recent).toHaveFocus();
    fireEvent.keyDown(recent, { key: "ArrowRight" });
    const alpha = await screen.findByRole("menuitem", { name: "Alpha" });
    await waitFor(() => expect(alpha).toHaveFocus());
    expect(recent).toHaveAttribute("aria-expanded", "true");

    // the disabled entry is a real stop (aria-disabled), not skipped
    fireEvent.keyDown(alpha, { key: "ArrowDown" });
    const unavailable = screen.getByRole("menuitem", { name: "Unavailable" });
    expect(unavailable).toHaveFocus();
    fireEvent.keyDown(unavailable, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Beta" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Beta" }), {
      key: "ArrowLeft",
    });
    expect(recent).toHaveFocus();
  });

  it("runs a submenu child selected with the pointer", () => {
    const submenuAction = vi.fn();
    render(
      <DesktopMenus
        menus={{
          Analysis: [
            {
              label: "Spectroscopy",
              submenu: [{ label: "EELS Workspace", action: submenuAction }],
            },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("menuitem", { name: "Analysis" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Spectroscopy" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "EELS Workspace" }));

    expect(submenuAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu", { name: "Analysis" })).toBeNull();
  });

  it("supports a second submenu level with pointer and keyboard navigation", async () => {
    const nestedAction = vi.fn();
    render(
      <DesktopMenus
        menus={{
          Analysis: [{
            label: "AFM / SPM",
            submenu: [{
              label: "Surface Analysis",
              submenu: [{ label: "ISO 25178 & Surface Maps…", action: nestedAction }],
            }],
          }],
        }}
      />,
    );

    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Analysis" }), {
      key: "ArrowDown",
    });
    const afm = await screen.findByRole("menuitem", { name: "AFM / SPM" });
    await waitFor(() => expect(afm).toHaveFocus());
    fireEvent.keyDown(afm, { key: "ArrowRight" });
    const surface = await screen.findByRole("menuitem", { name: "Surface Analysis" });
    await waitFor(() => expect(surface).toHaveFocus());
    fireEvent.keyDown(surface, { key: "ArrowRight" });
    const iso = await screen.findByRole("menuitem", { name: "ISO 25178 & Surface Maps…" });
    await waitFor(() => expect(iso).toHaveFocus());

    fireEvent.keyDown(iso, { key: "ArrowLeft" });
    expect(surface).toHaveFocus();
    fireEvent.click(surface);
    fireEvent.click(screen.getByRole("menuitem", { name: "ISO 25178 & Surface Maps…" }));
    expect(nestedAction).toHaveBeenCalledOnce();
  });

  it("does not open a disabled nested category on hover", () => {
    render(
      <DesktopMenus menus={{
        Analysis: [{
          label: "AFM / SPM",
          submenu: [{
            label: "Surface Analysis",
            disabled: true,
            submenu: [{ label: "ISO 25178", action }],
          }],
        }],
      }} />,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Analysis" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "AFM / SPM" }));
    fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Surface Analysis" }).parentElement!);
    expect(screen.queryByRole("menuitem", { name: "ISO 25178" })).toBeNull();
  });

  it("still wraps to the last item after entries become disabled", async () => {
    // Ref slots are keyed by enabled-entry position and never truncated, so a
    // menu reopened with fewer enabled entries leaves stale null slots at the
    // tail. End/ArrowUp used to wrap onto those and silently do nothing.
    const wide: Record<string, MenuEntry[]> = {
      View: [
        { label: "Fit", action },
        { label: "Actual", action },
        { label: "Zoom", action },
      ],
    };
    // One fewer enabled entry than "wide", so the stale slot at index 2
    // outlives the shrink and End must land on "Zoom" rather than nothing.
    const narrow: Record<string, MenuEntry[]> = {
      View: [
        { label: "Fit", action },
        { label: "Actual", action, disabled: true },
        { label: "Zoom", action },
      ],
    };

    const { rerender } = render(<DesktopMenus menus={wide} />);
    const view = screen.getByRole("menuitem", { name: "View" });
    fireEvent.keyDown(view, { key: "ArrowDown" });
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "Fit" })).toHaveFocus(),
    );
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Fit" }), {
      key: "Escape",
    });

    rerender(<DesktopMenus menus={narrow} />);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "View" }), {
      key: "ArrowDown",
    });
    const fit = await screen.findByRole("menuitem", { name: "Fit" });
    await waitFor(() => expect(fit).toHaveFocus());
    // "Zoom" is the last enabled entry; the stale third slot must not swallow
    // End and strand focus on "Fit".
    fireEvent.keyDown(fit, { key: "End" });
    expect(screen.getByRole("menuitem", { name: "Zoom" })).toHaveFocus();
  });

  it("keeps menu -> menuitem ownership through the layout wrapper", () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "File" }), {
      key: "ArrowDown",
    });
    const open = screen.getByRole("menuitem", { name: "Open" });
    expect(open.parentElement).toHaveAttribute("role", "presentation");
  });


  it("returns focus to the menubar trigger before running an action", () => {
    // Dialogs opened from a menu capture document.activeElement as their
    // focus-restore target. The clicked entry unmounts with the menu, so if
    // focus is still on it the dialog restores to a detached node and focus
    // silently falls to <body> on close.
    let focusedWhenActionRan: string | null = null;
    const menusWithProbe: Record<string, MenuEntry[]> = {
      File: [
        {
          label: "Open",
          action: () => {
            const el = document.activeElement as HTMLElement | null;
            focusedWhenActionRan = el ? el.textContent : null;
          },
        },
      ],
    };
    render(<DesktopMenus menus={menusWithProbe} />);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "File" }), {
      key: "ArrowDown",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(focusedWhenActionRan).toBe("File");
  });

  it("switches top-level menus and restores focus on Escape", async () => {
    render(<DesktopMenus menus={menus} />);
    const file = screen.getByRole("menuitem", { name: "File" });
    fireEvent.keyDown(file, { key: "ArrowDown" });
    const open = screen.getByRole("menuitem", { name: "Open" });
    await waitFor(() => expect(open).toHaveFocus());
    fireEvent.keyDown(open, { key: "ArrowRight" });

    const edit = screen.getByRole("menuitem", { name: "Edit" });
    // Edit's first entry (Undo) is disabled but still takes focus
    const undo = await screen.findByRole("menuitem", { name: "Undo" });
    await waitFor(() => expect(undo).toHaveFocus());
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    const preferences = screen.getByRole("menuitem", { name: "Preferences" });
    expect(preferences).toHaveFocus();
    expect(edit).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(preferences, { key: "Escape" });
    expect(edit).toHaveFocus();
    expect(screen.queryByRole("menu", { name: "Edit" })).toBeNull();
  });
});

describe("DesktopMenus Alt+letter and F10", () => {
  it("Alt+F opens File and focuses its first entry", async () => {
    render(<DesktopMenus menus={menus} />);
    const event = new KeyboardEvent("keydown", { key: "f", altKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("menu", { name: "File" })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open" })).toHaveFocus());
  });

  it("Alt+E switches to Edit, and Alt plus an unknown letter does nothing", async () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(window, { key: "f", altKey: true });
    fireEvent.keyDown(window, { key: "e", altKey: true });
    expect(await screen.findByRole("menu", { name: "Edit" })).toBeVisible();
    expect(screen.queryByRole("menu", { name: "File" })).toBeNull();
    const other = new KeyboardEvent("keydown", { key: "q", altKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
  });

  it("ignores Alt chords that also hold Ctrl, Meta or Shift", () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(window, { key: "f", altKey: true, ctrlKey: true });
    fireEvent.keyDown(window, { key: "f", altKey: true, shiftKey: true });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("F10 focuses the menu bar without opening a menu", () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(window, { key: "F10" });
    expect(screen.getByRole("menuitem", { name: "File" })).toHaveFocus();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it.each(["input", "textarea", "select"])(
    "does not hijack Alt+letter or F10 while typing in a %s",
    (tag) => {
      render(
        <>
          <DesktopMenus menus={menus} />
          {tag === "input" ? <input aria-label="field" /> : null}
          {tag === "textarea" ? <textarea aria-label="field" /> : null}
          {tag === "select" ? <select aria-label="field" /> : null}
        </>,
      );
      const field = screen.getByLabelText("field");
      field.focus();
      const alt = new KeyboardEvent("keydown", { key: "f", altKey: true, bubbles: true, cancelable: true });
      field.dispatchEvent(alt);
      const f10 = new KeyboardEvent("keydown", { key: "F10", bubbles: true, cancelable: true });
      field.dispatchEvent(f10);
      expect(alt.defaultPrevented).toBe(false);
      expect(f10.defaultPrevented).toBe(false);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(field).toHaveFocus();
    },
  );

  it("does not hijack Alt+letter inside a contentEditable", () => {
    render(
      <>
        <DesktopMenus menus={menus} />
        <div data-testid="ce" contentEditable suppressContentEditableWarning />
      </>,
    );
    const ce = screen.getByTestId("ce");
    // jsdom does not implement isContentEditable; mirror the browser getter.
    Object.defineProperty(ce, "isContentEditable", { value: true });
    fireEvent.keyDown(ce, { key: "f", altKey: true });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("matches Alt+letter by physical key on a non-Latin layout", async () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(window, { key: "а", code: "KeyF", altKey: true });
    expect(await screen.findByRole("menu", { name: "File" })).toBeVisible();
  });

  it("ignores AltGr chords (AltGraph state or ctrl+alt)", () => {
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(window, { key: "f", code: "KeyF", altKey: true, modifierAltGraph: true });
    fireEvent.keyDown(window, { key: "ƒ", code: "KeyF", altKey: true, ctrlKey: true });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("ignores Alt+letter while a context menu is open", () => {
    render(
      <>
        <DesktopMenus menus={menus} />
        <div role="menu" aria-label="Context">
          <button role="menuitem">Item</button>
        </div>
      </>,
    );
    const ev = new KeyboardEvent("keydown", { key: "f", altKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole("menu", { name: "File" })).toBeNull();
  });

  it("Escape with a dropdown open but focus elsewhere closes it and nothing behind", () => {
    const behind = vi.fn(() => true);
    const off = registerEscape("tool", behind);
    render(<DesktopMenus menus={menus} />);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "File" }), { key: "ArrowDown" });
    expect(screen.getByRole("menu", { name: "File" })).toBeVisible();
    (document.activeElement as HTMLElement).blur();
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(behind).not.toHaveBeenCalled();
    off();
  });

  describe("leaving the menu bar", () => {
    it("returns focus to the previous element after a command runs", () => {
      const run = vi.fn();
      render(
        <>
          <button>Before</button>
          <DesktopMenus menus={{ File: [{ label: "Open", action: run }] }} />
        </>,
      );
      const before = screen.getByRole("button", { name: "Before" });
      before.focus();
      fireEvent.keyDown(window, { key: "f", altKey: true });
      return waitFor(() => expect(screen.getByRole("menuitem", { name: "Open" })).toHaveFocus()).then(() => {
        fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
        expect(run).toHaveBeenCalledOnce();
        expect(before).toHaveFocus();
      });
    });

    it("does not leave focus on the menu-bar button after a command with no previous element", () => {
      render(<DesktopMenus menus={{ File: [{ label: "Open", action: vi.fn() }] }} />);
      const file = screen.getByRole("menuitem", { name: "File" });
      file.focus();
      fireEvent.click(file);
      fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
      expect(file).not.toHaveFocus();
    });

    it("F10 toggles out of the menu bar back to where focus was", () => {
      render(
        <>
          <button>Before</button>
          <DesktopMenus menus={menus} />
        </>,
      );
      const before = screen.getByRole("button", { name: "Before" });
      before.focus();
      fireEvent.keyDown(window, { key: "F10" });
      expect(screen.getByRole("menuitem", { name: "File" })).toHaveFocus();
      fireEvent.keyDown(screen.getByRole("menuitem", { name: "File" }), { key: "F10" });
      expect(before).toHaveFocus();
    });

    it("F10 from inside an open dropdown closes it and leaves the bar", async () => {
      render(
        <>
          <button>Before</button>
          <DesktopMenus menus={menus} />
        </>,
      );
      const before = screen.getByRole("button", { name: "Before" });
      before.focus();
      fireEvent.keyDown(window, { key: "f", altKey: true });
      const open = await screen.findByRole("menuitem", { name: "Open" });
      await waitFor(() => expect(open).toHaveFocus());
      fireEvent.keyDown(open, { key: "F10" });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(before).toHaveFocus();
    });
  });
});
