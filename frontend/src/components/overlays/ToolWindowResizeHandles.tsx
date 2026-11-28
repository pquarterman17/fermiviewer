// A tool window's resize handles: the visible bottom-right grip plus invisible
// edge and corner handles on the other seven sides. The grip is also a
// keyboard separator (arrow keys resize). Pointer drags end on pointerup or
// pointercancel, so an OS-level cancel never leaves a drag armed.

import { useRef, type KeyboardEvent, type PointerEvent } from "react";

import {
  KEY_RESIZE_STEP,
  RESIZE_EDGES,
  resizeBox,
  type Box,
  type ResizeEdge,
} from "./toolWindowGeometry";

export default function ToolWindowResizeHandles({
  title,
  frame,
  x,
  y,
  onResize,
  onEnd,
}: {
  title: string;
  frame: React.RefObject<HTMLDivElement | null>;
  x: number;
  y: number;
  /** The live box while dragging or keying. */
  onResize: (box: Box) => void;
  /** The drag finished; persist the latest size. */
  onEnd: () => void;
}) {
  const drag = useRef<{ px: number; py: number; edge: ResizeEdge; box: Box } | null>(null);
  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

  const measure = (): Box | null => {
    const rect = frame.current?.getBoundingClientRect();
    return rect ? { x, y, width: rect.width, height: rect.height } : null;
  };

  const down = (edge: ResizeEdge) => (e: PointerEvent<HTMLDivElement>) => {
    const box = measure();
    if (!box) return;
    drag.current = { px: e.clientX, py: e.clientY, edge, box };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation(); // never also starts a title-bar drag
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    onResize(resizeBox(d.box, d.edge, e.clientX - d.px, e.clientY - d.py, viewport()));
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    onEnd();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, [number, number]> = {
      ArrowRight: [KEY_RESIZE_STEP, 0],
      ArrowLeft: [-KEY_RESIZE_STEP, 0],
      ArrowDown: [0, KEY_RESIZE_STEP],
      ArrowUp: [0, -KEY_RESIZE_STEP],
    };
    const delta = step[e.key];
    const box = measure();
    if (!delta || !box) return;
    e.preventDefault();
    onResize(resizeBox(box, "se", delta[0], delta[1], viewport()));
    onEnd();
  };

  return (
    <>
      <div
        className="fvd-tool-resize"
        role="separator"
        tabIndex={0}
        aria-label={`Resize ${title} window`}
        aria-orientation="horizontal"
        title="Drag, or use the arrow keys, to resize"
        onPointerDown={down("se")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={onKeyDown}
      />
      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          className={`fvd-tool-edge fvd-tool-edge-${edge}`}
          data-resize-edge={edge}
          aria-hidden="true"
          onPointerDown={down(edge)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        />
      ))}
    </>
  );
}
