// Pure geometry for floating tool windows: edge resizing and viewport clamping.
// Kept free of React so the rules are testable and ToolWindow stays small.

export const MIN_WIDTH = 300;
export const MIN_HEIGHT = 240;
/** Gap kept between a window and the viewport edge. */
export const EDGE_GAP = 8;
/** One arrow-key press on the focused resize grip, in CSS px. */
export const KEY_RESIZE_STEP = 16;

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_EDGES: ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "sw"];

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
  if (edge.includes("e")) {
    const room = Math.max(MIN_WIDTH, viewport.width - start.x - EDGE_GAP);
    out.width = Math.min(Math.max(MIN_WIDTH, start.width + dx), room);
  }
  if (edge.includes("w")) {
    const right = start.x + start.width;
    out.width = Math.min(Math.max(MIN_WIDTH, start.width - dx), Math.max(MIN_WIDTH, right));
    out.x = right - out.width;
  }
  if (edge.includes("s")) {
    const room = Math.max(MIN_HEIGHT, viewport.height - start.y - EDGE_GAP);
    out.height = Math.min(Math.max(MIN_HEIGHT, start.height + dy), room);
  }
  if (edge.includes("n")) {
    const bottom = start.y + start.height;
    out.height = Math.min(Math.max(MIN_HEIGHT, start.height - dy), Math.max(MIN_HEIGHT, bottom));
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
  const maxW = Math.max(MIN_WIDTH, viewport.width - origin.x - EDGE_GAP);
  const maxH = Math.max(MIN_HEIGHT, viewport.height - origin.y - EDGE_GAP);
  const width = Math.min(size.width, maxW);
  const height = size.height === undefined ? undefined : Math.min(size.height, maxH);
  return width === size.width && height === size.height ? size : { width, height };
}
