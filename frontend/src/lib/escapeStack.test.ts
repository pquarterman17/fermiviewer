import { afterEach, describe, expect, it, vi } from "vitest";

import { dispatchEscape, escapeOrder, registerEscape } from "./escapeStack";

function esc(target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

const undo: Array<() => void> = [];
const reg = (...a: Parameters<typeof registerEscape>) => {
  const off = registerEscape(...a);
  undo.push(off);
  return off;
};
afterEach(() => {
  while (undo.length) undo.pop()?.();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("escapeStack", () => {
  it("offers the key innermost-first and stops at the first claim", () => {
    const calls: string[] = [];
    reg("selection", () => (calls.push("selection"), true));
    reg("tool", () => (calls.push("tool"), true));
    reg("overlay", () => (calls.push("overlay"), true));
    esc();
    expect(calls).toEqual(["overlay"]);
    expect(escapeOrder()).toEqual(["overlay", "tool", "selection"]);
  });

  it("falls through declining surfaces to the next layer", () => {
    const tool = vi.fn(() => true);
    reg("tool", tool);
    reg("window", () => false);
    esc();
    expect(tool).toHaveBeenCalledTimes(1);
  });

  it("the later registration wins within a layer", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    reg("window", first);
    reg("window", second);
    esc();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it("leaves Escape in a text field to the field, except for a modal", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    const tool = vi.fn(() => true);
    reg("tool", tool);
    esc(input);
    expect(tool).not.toHaveBeenCalled();
    const modal = vi.fn(() => true);
    reg("modal", modal);
    esc(input);
    expect(modal).toHaveBeenCalledTimes(1);
  });

  it("a modal that declines still traps the key", () => {
    const tool = vi.fn(() => true);
    reg("tool", tool);
    reg("modal", () => false);
    esc();
    expect(tool).not.toHaveBeenCalled();
  });

  it("ignores an already-handled key and keeps going after a throw", () => {
    const tool = vi.fn(() => true);
    reg("tool", tool);
    reg("window", () => {
      throw new Error("boom");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    esc();
    expect(tool).toHaveBeenCalledTimes(1);
    const handled = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    handled.preventDefault();
    expect(dispatchEscape(handled)).toBe(false);
  });

  it("unregisters", () => {
    const tool = vi.fn(() => true);
    const off = reg("tool", tool);
    off();
    esc();
    expect(tool).not.toHaveBeenCalled();
  });

  it.each(["checkbox", "range", "radio", "button", "color", "file"])(
    "lets Escape through from a focused input type=%s",
    (type) => {
      const input = document.createElement("input");
      input.type = type;
      document.body.appendChild(input);
      const tool = vi.fn(() => true);
      reg("tool", tool);
      esc(input);
      expect(tool).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["text", "search", "number", "email", "url", "tel", "password", "date", "time"])(
    "still leaves Escape in input type=%s to the field",
    (type) => {
      const input = document.createElement("input");
      input.type = type;
      document.body.appendChild(input);
      const tool = vi.fn(() => true);
      reg("tool", tool);
      esc(input);
      expect(tool).not.toHaveBeenCalled();
    },
  );
});
