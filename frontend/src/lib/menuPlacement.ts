// Pure placement maths for a right-click menu: keep the whole box inside the
// viewport. Ported from quantized's ContextMenu placement, which flips a menu
// to the other side of the pointer when it would overflow, clamps it when it
// fits on neither side, and caps its height so a tall menu scrolls.

export const MENU_MARGIN = 8;

export interface MenuPlacement {
  left: number;
  top: number;
  /** the tallest the menu may be; taller content scrolls */
  maxHeight: number;
}

/** One axis: open at `at` growing forward; flip behind `at` when that fits
 *  better; otherwise clamp against the far edge. */
function fitAxis(at: number, size: number, viewport: number, margin: number): number {
  if (at + size <= viewport - margin) return Math.max(at, margin);
  const flipped = at - size;
  if (flipped >= margin) return flipped;
  return Math.max(margin, viewport - margin - size);
}

export function placeMenu(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportW: number,
  viewportH: number,
  margin: number = MENU_MARGIN,
): MenuPlacement {
  const maxHeight = Math.max(0, viewportH - 2 * margin);
  const h = Math.min(height, maxHeight);
  return {
    left: fitAxis(x, width, viewportW, margin),
    top: fitAxis(y, h, viewportH, margin),
    maxHeight,
  };
}
