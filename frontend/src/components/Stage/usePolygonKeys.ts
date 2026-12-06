// Keyboard editing of the selected polygon / lasso measure (arrows, [ ], I,
// Delete) and the selected-vertex state it needs. Pointer edits live in
// MeasureVertexLayer.tsx; this is their keyboard twin and records history
// through the same `measure-move` undo entry and the same post-edit refresh.
//
// The key listener is on the window CAPTURE phase and only claims a key (by
// preventDefault, which useAppHotkeys honours) while a polygon is selected,
// no capture is in flight, and focus is on the stage — never in a field, a
// menu or a dialog. Everything else (arrows cycling images, Delete deleting
// the measure with no vertex selected) falls through untouched.

import { useEffect, useRef, useState } from "react";

import { useEscapeLayer } from "../../lib/escapeStack";
import type { Size } from "../../lib/geometry";
import { POLYGON_KEYS_HINT, polygonKey } from "../../lib/polygonEdit";
import { useViewer, type Measure, type UndoEntry } from "../../store/viewer";

export const isPolygonKind = (k: Measure["kind"]): boolean =>
  k === "polygon" || k === "lasso";

const NOT_STAGE_KEYS =
  'input, textarea, select, button, [contenteditable], [role="menu"], [role="menubar"], [role="dialog"]';

/** Keys belong to us only when focus is on the page body or inside the stage,
 *  and not on a control, menu or dialog. */
function focusOnStage(target: EventTarget | null, stage: Element | null): boolean {
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  if (!(target instanceof Element)) return true;
  if (target === document.body || target === document.documentElement) return true;
  if (target.closest(NOT_STAGE_KEYS)) return false;
  return stage != null && stage.contains(target);
}

export interface PolygonKeysCtx {
  imageId: string;
  measures: Measure[];
  selected: string | null;
  multiSelected: boolean;
  /** a capture gesture is in flight (pending shape) */
  capturing: boolean;
  img: Size;
  svgRef: React.RefObject<SVGSVGElement | null>;
  updateMeasure: (
    imageId: string,
    measureId: string,
    pts: Measure["pts"],
    holes?: Measure["holes"],
  ) => void;
  pushUndo: (e: UndoEntry) => void;
  refresh: (m: Measure) => void;
  setStatus: (msg: string) => void;
}

interface Run {
  key: string;
  entry: Extract<UndoEntry, { t: "measure-move" }>;
}

export function usePolygonKeys(ctx: PolygonKeysCtx) {
  const [sel, setSel] = useState<{ mid: string; i: number } | null>(null);
  const ref = useRef(ctx);
  ref.current = ctx;
  // the run of nudges currently being merged into one undo step
  const run = useRef<Run | null>(null);

  const target = ctx.measures.find((m) => m.id === ctx.selected);
  const vertex =
    sel && target && sel.mid === target.id && sel.i < target.pts.length
      ? sel.i
      : -1;
  const vertexRef = useRef(vertex);
  vertexRef.current = vertex;

  // a vertex selection belongs to the measure that was selected when it was made
  useEffect(() => {
    if (sel && sel.mid !== ctx.selected) setSel(null);
  }, [sel, ctx.selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = ref.current;
      if (e.defaultPrevented || e.isComposing) return;
      const m = c.measures.find((x) => x.id === c.selected);
      if (!m || !isPolygonKind(m.kind) || c.multiSelected || c.capturing) return;
      if (!focusOnStage(e.target, c.svgRef.current?.parentElement ?? null)) return;
      const cur = vertexRef.current;
      const res = polygonKey(e, m, cur, c.img);
      if (!res) return;
      e.preventDefault();
      if (res.status) c.setStatus(res.status);
      if (res.selected !== undefined) {
        setSel(res.selected >= 0 ? { mid: m.id, i: res.selected } : null);
      }
      if (!res.pts) return;
      const holesMoved = res.holes !== undefined;
      const next: Measure = { ...m, pts: res.pts, ...(holesMoved ? { holes: res.holes } : {}) };
      c.updateMeasure(c.imageId, m.id, res.pts, res.holes);
      const entry: Run["entry"] = {
        t: "measure-move",
        imageId: c.imageId,
        measureId: m.id,
        before: m.pts,
        after: res.pts,
        ...(holesMoved ? { beforeHoles: m.holes, afterHoles: res.holes } : {}),
      };
      // a run of arrow presses on the same target is ONE undo step: while
      // our entry is still on top of the stack, amend it instead of pushing
      const isArrow = e.key.startsWith("Arrow");
      const key = `${m.id}:${cur}`;
      const prev = run.current;
      const top = useViewer.getState().undoStack.at(-1);
      if (isArrow && prev && prev.key === key && top === prev.entry) {
        const merged = { ...prev.entry, after: res.pts, ...(holesMoved ? { afterHoles: res.holes } : {}) };
        useViewer.setState((s) => ({ undoStack: [...s.undoStack.slice(0, -1), merged], redoStack: [] }));
        run.current = { key, entry: merged };
      } else {
        c.pushUndo(entry);
        run.current = isArrow ? { key, entry } : null;
      }
      c.refresh(next);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Esc peels the vertex selection first; the next one falls through to the
  // selection / tool ladder (registered later than the app's layer, so it is
  // offered the key first).
  useEscapeLayer(
    "selection",
    () => {
      if (vertexRef.current < 0) return false;
      setSel(null);
      ctx.setStatus("Polygon: vertex deselected.");
      return true;
    },
    vertex >= 0,
  );

  return {
    vertex,
    selectVertex: (mid: string, i: number) => {
      const m = ref.current.measures.find((x) => x.id === mid);
      if (m && isPolygonKind(m.kind)) setSel({ mid, i });
    },
    /** a11y props for the measure layer: the shortcut, while a polygon is selected */
    layerProps: {
      role: "group" as const,
      "aria-label": "Measurements",
      ...(target && isPolygonKind(target.kind)
        ? { "aria-description": POLYGON_KEYS_HINT }
        : {}),
    },
  };
}
