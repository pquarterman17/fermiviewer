// Keyboard editing of a polygon / lasso measure, pure: the ring, the selected
// vertex and the image size in, what the key does out (ported in shape from
// quantized's polygonKeys). Measure points are stored NORMALIZED (fraction of
// the image width/height), but one key step is always whole IMAGE pixels, so
// calibration (display units) never changes how far a key moves.
//
// Arrow keys move the whole polygon (holes follow, as in a body drag), or just
// the selected vertex. `[` / `]` step the selection through "none" (-1), `I`
// inserts a vertex at the midpoint of the edge after the selected one, Delete
// removes the selected vertex (a ring never drops below three). A refusal
// comes back as a `status` with `danger`.

export interface NormPt {
  x: number;
  y: number;
}

export interface PolygonKeyEvent {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export interface PolygonKeyResult {
  /** The new outer ring (absent = unchanged). */
  pts?: NormPt[];
  /** The new hole rings (present only when a whole-polygon move shifted them). */
  holes?: NormPt[][];
  /** The new vertex selection (-1 = none; absent = unchanged). */
  selected?: number;
  /** Status-bar message (the live region announces it). */
  status?: string;
  danger?: boolean;
}

export const MIN_VERTICES = 3;
export const STEP_PX = 1;
export const SHIFT_STEP_PX = 10;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** The shift (dx, dy), in normalized units, cut back so no point leaves the
 *  image: the whole set moves by one common amount (its shape is never
 *  squeezed) or stops at the edge. */
export function clampShift(
  pts: readonly NormPt[],
  dx: number,
  dy: number,
): [number, number] {
  if (pts.length === 0) return [0, 0];
  const fit = (shift: number, vals: number[]): number =>
    Math.min(1 - Math.max(...vals), Math.max(0 - Math.min(...vals), shift));
  return [fit(dx, pts.map((p) => p.x)), fit(dy, pts.map((p) => p.y))];
}

/** Every point shifted by (dx, dy), normalized units. */
export function translatePoints(pts: readonly NormPt[], dx: number, dy: number): NormPt[] {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** The ring with vertex `i` shifted by (dx, dy), kept inside the image. */
export function nudgeVertex(pts: readonly NormPt[], i: number, dx: number, dy: number): NormPt[] {
  return pts.map((p, j) =>
    j === i ? { x: clamp01(p.x + dx), y: clamp01(p.y + dy) } : p,
  );
}

/** Insert the midpoint of edge i -> i+1 (the closing edge wraps) after vertex i. */
export function insertMidpoint(pts: readonly NormPt[], i: number): NormPt[] {
  const a = pts[i];
  const b = pts[(i + 1) % pts.length];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return [...pts.slice(0, i + 1), mid, ...pts.slice(i + 1)];
}

/** The ring without vertex i, or null when that would leave fewer than three. */
export function removeVertexAt(pts: readonly NormPt[], i: number): NormPt[] | null {
  if (pts.length <= MIN_VERTICES) return null;
  return pts.filter((_, j) => j !== i);
}

/** Step the selection forward/back through "none" (-1): n vertices give n + 1 slots. */
export function stepSelection(selected: number, n: number, forward: boolean): number {
  return forward ? ((selected + 2) % (n + 1)) - 1 : ((selected + n + 1) % (n + 1)) - 1;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1], // image y grows downward
  ArrowDown: [0, 1],
};

/** The polygon shortcut summary, shown as the measure layer's description. */
export const POLYGON_KEYS_HINT =
  "Arrow keys move the polygon (Shift: 10 px) or the selected vertex; [ and ] select a vertex; I inserts a vertex; Delete removes the selected vertex; Esc deselects the vertex.";

/** What `ev` does to the polygon, or null when the key is not one of ours
 *  (the caller then leaves it to the global shortcuts). `selected` is the
 *  selected vertex index, -1 for none. */
export function polygonKey(
  ev: PolygonKeyEvent,
  ring: { pts: readonly NormPt[]; holes?: readonly (readonly NormPt[])[] },
  selected: number,
  img: { w: number; h: number },
): PolygonKeyResult | null {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  const { pts } = ring;
  const n = pts.length;
  const dir = ARROWS[ev.key];
  if (dir) {
    const k = ev.shiftKey ? SHIFT_STEP_PX : STEP_PX;
    const dx = (dir[0] * k) / img.w;
    const dy = (dir[1] * k) / img.h;
    if (selected >= 0 && selected < n) {
      const [sx, sy] = clampShift([pts[selected]], dx, dy);
      return { pts: nudgeVertex(pts, selected, sx, sy) };
    }
    // the whole outline AND its holes keep one common shift, so a hole never
    // detaches and the shape is never squeezed against an edge
    const all = [...pts, ...(ring.holes ?? []).flat()];
    const [sx, sy] = clampShift(all, dx, dy);
    return {
      pts: translatePoints(pts, sx, sy),
      ...(ring.holes
        ? { holes: ring.holes.map((r) => translatePoints(r, sx, sy)) }
        : {}),
    };
  }
  if (ev.key === "[" || ev.key === "]") {
    const next = stepSelection(selected, n, ev.key === "]");
    return {
      selected: next,
      status:
        next < 0
          ? "Polygon: no vertex selected; the arrow keys move the whole polygon."
          : `Polygon: vertex ${next + 1} of ${n} selected; the arrow keys move it.`,
    };
  }
  if (ev.key === "i" || ev.key === "I") {
    if (selected < 0 || selected >= n) {
      return {
        status: "Polygon: select a vertex with [ or ] first; I adds a vertex after it.",
        danger: true,
      };
    }
    return {
      pts: insertMidpoint(pts, selected),
      selected: selected + 1,
      status: `Polygon: vertex added; now ${n + 1} vertices.`,
    };
  }
  if ((ev.key === "Delete" || ev.key === "Backspace") && !ev.shiftKey && selected >= 0) {
    const out = removeVertexAt(pts, selected);
    if (!out) {
      return {
        status: `Polygon: cannot remove a vertex; a polygon needs at least ${MIN_VERTICES}.`,
        danger: true,
      };
    }
    return {
      pts: out,
      selected: -1,
      status: `Polygon: vertex removed; ${n - 1} vertices left.`,
    };
  }
  return null;
}
