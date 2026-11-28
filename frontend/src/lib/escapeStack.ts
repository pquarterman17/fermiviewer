// One ordered Escape registry (ported in shape from quantized's
// lib/escapeStack.ts). THE INVARIANT: the innermost open surface claims the
// key, one Escape performs ONE action, and the next Escape goes to the surface
// below it. Surfaces register a handler on a layer; a single window keydown
// listener offers the key innermost-first (higher layer, then later
// registration) and stops at the first claim.
//
// Rules the walk applies for every non-modal surface:
//   - the key belongs to a text field being edited (it reverts the draft);
//   - an event something already handled (defaultPrevented) is not ours.
// A modal outranks everything, ignores the field rule (a dialog's own search
// box must still close it), and traps the key even when it declines.

import { useEffect, useRef } from "react";

/** Outermost first. `selection` is a live Stage selection, `compare` the
 *  compare view, `tool` an armed capture tool, `window` a floating tool
 *  window, `overlay` a transient layer such as the shortcuts sheet, `modal`
 *  a backdrop dialog. */
export type EscapeLayer =
  | "app"
  | "selection"
  | "compare"
  | "tool"
  | "window"
  | "overlay"
  | "modal";

/** Return true to claim the key and stop the walk; false to decline. */
export type EscapeHandler = (event: KeyboardEvent) => boolean;

const RANK: Record<EscapeLayer, number> = {
  app: 0,
  selection: 1,
  compare: 2,
  tool: 3,
  window: 4,
  overlay: 5,
  modal: 6,
};

interface Entry {
  layer: EscapeLayer;
  seq: number;
  handler: EscapeHandler;
}

const stack: Entry[] = [];
let nextSeq = 0;
let installed = false;

// Input types that take typed text (Escape reverts the draft). A checkbox,
// radio, range, button, colour or file input has nothing to revert, so Escape
// must reach the ladder from them.
const TEXT_INPUT = new Set([
  "text",
  "search",
  "number",
  "email",
  "url",
  "tel",
  "password",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

function isEditing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const field = target.closest(
    "input, textarea, select, [contenteditable='true']",
  );
  if (field == null) return false;
  if (field instanceof HTMLInputElement) {
    return TEXT_INPUT.has(field.type);
  }
  return true;
}

function innermostFirst(): Entry[] {
  return [...stack].sort(
    (a, b) => RANK[b.layer] - RANK[a.layer] || b.seq - a.seq,
  );
}

/** The registered layers, innermost first: the order Escape is offered in. */
export function escapeOrder(): EscapeLayer[] {
  return innermostFirst().map((e) => e.layer);
}

/** Offer one Escape to the stack. Returns whether a surface claimed it. */
export function dispatchEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  const editing = isEditing(event.target);
  for (const entry of innermostFirst()) {
    if (entry.layer !== "modal" && editing) continue;
    let claimed = false;
    try {
      claimed = entry.handler(event);
    } catch (error) {
      console.error("escapeStack: a surface handler threw; continuing", error);
    }
    if (claimed) {
      event.preventDefault();
      return true;
    }
    // A modal that declines still traps the key: nothing below it may act.
    if (entry.layer === "modal") return false;
  }
  return false;
}

function onKeyDown(event: KeyboardEvent): void {
  dispatchEscape(event);
}

function sync(): void {
  const want = stack.length > 0;
  if (want === installed) return;
  installed = want;
  if (want) window.addEventListener("keydown", onKeyDown);
  else window.removeEventListener("keydown", onKeyDown);
}

/** Register a surface; returns the unregister function. */
export function registerEscape(
  layer: EscapeLayer,
  handler: EscapeHandler,
): () => void {
  const entry: Entry = { layer, seq: nextSeq++, handler };
  stack.push(entry);
  sync();
  return () => {
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    sync();
  };
}

/** Register while `active`. The handler may change every render. */
export function useEscapeLayer(
  layer: EscapeLayer,
  handler: EscapeHandler,
  active = true,
): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    return registerEscape(layer, (e) => ref.current(e));
  }, [layer, active]);
}
