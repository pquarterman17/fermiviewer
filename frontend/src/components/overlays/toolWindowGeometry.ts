// Pure geometry for floating tool windows: edge resizing and viewport clamping.
// Kept free of React so the rules are testable and ToolWindow stays small.

export const MIN_WIDTH = 300;
export const MIN_HEIGHT = 240;
/** Gap kept between a window and the viewport edge. */
export const EDGE_GAP = 8;
/** One arrow-key press on the focused resize grip, in CSS px. */
export const KEY_RESIZE_STEP = 16;

/** Largest size the stylesheet lets a tool window render at
 *  (`.fvd-tool-window`: max-width calc(100vw - 16px), max-height
 *  min(82vh, calc(100vh - 16px))). Stored sizes are capped to the same values,
 *  or the window renders smaller than its state and edge drags drift. */
export function maxToolWidth(viewport: Viewport): number {
  return Math.max(MIN_WIDTH, viewport.width - 2 * EDGE_GAP);
}
export function maxToolHeight(viewport: Viewport): number {
  return Math.max(
    MIN_HEIGHT,
    Math.min(0.82 * viewport.height, viewport.height - 2 * EDGE_GAP),
  );
}

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_EDGES: ResizeEdge[] = [
  "n",
  "s",
  "e",
  "w",
  "ne",
  "nw",
  "sw",
];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

/** The box after dragging `edge` by (dx, dy). A west or north drag keeps the
 *  opposite edge fixed; every edge stays inside the viewport and above the
 *  minimum size. */
export function resizeBox(
  start: Box,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  viewport: Viewport,
): Box {
  const out = { ...start };
  const capW = maxToolWidth(viewport);
  const capH = maxToolHeight(viewport);
  if (edge.includes("e")) {
    const room = Math.min(
      capW,
      Math.max(MIN_WIDTH, viewport.width - start.x - EDGE_GAP),
    );
    out.width = Math.min(Math.max(MIN_WIDTH, start.width + dx), room);
  }
  if (edge.includes("w")) {
    const right = start.x + start.width;
    out.width = Math.min(
      Math.max(MIN_WIDTH, start.width - dx),
      Math.min(capW, Math.max(MIN_WIDTH, right)),
    );
    out.x = right - out.width;
  }
  if (edge.includes("s")) {
    const room = Math.min(
      capH,
      Math.max(MIN_HEIGHT, viewport.height - start.y - EDGE_GAP),
    );
    out.height = Math.min(Math.max(MIN_HEIGHT, start.height + dy), room);
  }
  if (edge.includes("n")) {
    const bottom = start.y + start.height;
    out.height = Math.min(
      Math.max(MIN_HEIGHT, start.height - dy),
      Math.min(capH, Math.max(MIN_HEIGHT, bottom)),
    );
    out.y = bottom - out.height;
  }
  return out;
}

/** A size held inside the room right of and below the window's origin. An auto
 *  height (undefined) stays auto. */
export function clampSize(
  size: { width: number; height?: number },
  origin: { x: number; y: number },
  viewport: Viewport,
): { width: number; height?: number } {
  if (!(viewport.width > 0 && viewport.height > 0)) return size;
  const maxW = Math.min(
    maxToolWidth(viewport),
    Math.max(MIN_WIDTH, viewport.width - origin.x - EDGE_GAP),
  );
  const maxH = Math.min(
    maxToolHeight(viewport),
    Math.max(MIN_HEIGHT, viewport.height - origin.y - EDGE_GAP),
  );
  const width = Math.min(size.width, maxW);
  const height =
    size.height === undefined ? undefined : Math.min(size.height, maxH);
  return width === size.width && height === size.height
    ? size
    : { width, height };
}

/** Height of the app's menu bar (`.fvd-app` first grid row); the fallback
 *  when the real bar cannot be measured. */
export const MENUBAR_HEIGHT = 34;
/** Height of a window's title bar, the part a user grabs. */
export const TITLE_BAR_HEIGHT = 34;
/** Width of the title bar that must stay on screen. */
export const GRAB_WIDTH = 160;

/** A window origin held where its title bar stays fully reachable: not under
 *  the menu bar (`topInset`), and not so far right/down that less than
 *  GRAB_WIDTH of the title bar (or none of its height) is inside the viewport. */
export function clampToolWindowPos(
  pos: { x: number; y: number },
  width: number,
  viewport: Viewport,
  topInset: number = MENUBAR_HEIGHT,
): { x: number; y: number } {
  if (!(viewport.width > 0 && viewport.height > 0)) return pos;
  const maxX = Math.max(0, viewport.width - Math.min(width, GRAB_WIDTH));
  const maxY = Math.max(
    topInset,
    viewport.height - TITLE_BAR_HEIGHT - EDGE_GAP,
  );
  return {
    x: Math.min(Math.max(0, pos.x), maxX),
    y: Math.min(Math.max(topInset, pos.y), maxY),
  };
}
