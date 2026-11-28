// Greyed-out menu entries (item 4 of plans/QUANTIZED_PORT_PLAN.md): they must
// stay reachable by keyboard so a user (or screen reader) can find them and
// learn why they are off, but do nothing when activated. They render
// aria-disabled, not the `disabled` attribute, with the reason as title and
// accessible description.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import DesktopMenus, { type MenuEntry } from "./DesktopMenus";

const REASON = "Open an image first";

function setup() {
  const run = vi.fn();
  const menus: Record<string, MenuEntry[]> = {
    Analysis: [
      { label: "Profile", action: run },
      { label: "Roughness", action: run, disabled: true, disabledReason: REASON },
      { label: "Histogram", action: run },
    ],
  };
  render(<DesktopMenus menus={menus} />);
  return run;
}

async function openAnalysis() {
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Analysis" }), {
    key: "ArrowDown",
  });
  const first = screen.getByRole("menuitem", { name: "Profile" });
  await waitFor(() => expect(first).toHaveFocus());
  return first;
}

describe("disabled menu entries", () => {
  it("take focus from the arrow keys instead of being skipped", async () => {
    setup();
    const first = await openAnalysis();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const off = screen.getByRole("menuitem", { name: "Roughness" });
    expect(off).toHaveFocus();
    fireEvent.keyDown(off, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Histogram" })).toHaveFocus();
  });

  it("are aria-disabled (not disabled) and announce their reason", async () => {
    setup();
    await openAnalysis();
    const off = screen.getByRole("menuitem", { name: "Roughness" });
    expect(off).toHaveAttribute("aria-disabled", "true");
    expect(off).not.toBeDisabled();
    expect(off).toHaveAttribute("title", REASON);
    expect(off).toHaveAccessibleDescription(REASON);
  });

  it("run nothing on Enter, Space or click, and leave the menu open", async () => {
    const run = setup();
    await openAnalysis();
    const off = screen.getByRole("menuitem", { name: "Roughness" });
    off.focus();
    fireEvent.keyDown(off, { key: "Enter" });
    fireEvent.keyDown(off, { key: " " });
    fireEvent.click(off);
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByRole("menu", { name: "Analysis" })).toBeVisible();
  });

  it("without a reason still take focus, with no title or description", async () => {
    const run = vi.fn();
    render(
      <DesktopMenus
        menus={{ Edit: [{ label: "Undo", disabled: true, action: run }] }}
      />,
    );
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Edit" }), {
      key: "ArrowDown",
    });
    const undo = screen.getByRole("menuitem", { name: "Undo" });
    await waitFor(() => expect(undo).toHaveFocus());
    expect(undo).not.toHaveAttribute("title");
    expect(undo).toHaveAccessibleDescription("");
  });

  it("are reachable inside a submenu too", async () => {
    const run = vi.fn();
    render(
      <DesktopMenus
        menus={{
          File: [
            {
              label: "Recent",
              submenu: [
                { label: "A", action: run },
                { label: "B", action: run, disabled: true, disabledReason: "Gone" },
              ],
            },
          ],
        }}
      />,
    );
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "File" }), {
      key: "ArrowDown",
    });
    const recent = await screen.findByRole("menuitem", { name: "Recent" });
    await waitFor(() => expect(recent).toHaveFocus());
    fireEvent.keyDown(recent, { key: "ArrowRight" });
    const a = await screen.findByRole("menuitem", { name: "A" });
    await waitFor(() => expect(a).toHaveFocus());
    fireEvent.keyDown(a, { key: "ArrowDown" });
    const b = screen.getByRole("menuitem", { name: "B" });
    expect(b).toHaveFocus();
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAccessibleDescription("Gone");
    fireEvent.click(b);
    fireEvent.keyDown(b, { key: "Enter" });
    expect(run).not.toHaveBeenCalled();
  });
});
