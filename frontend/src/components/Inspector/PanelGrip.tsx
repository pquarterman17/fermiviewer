// Drag/keyboard grip on the inspector's left edge. It writes the grid's
// --right-w CSS variable (checklist N panel resize) and persists it. The
// inspector sits on the right, so dragging the edge left (or ArrowLeft) widens.

import { useRef, useState, type KeyboardEvent } from "react";
import { trySetItem } from "../../lib/safeStorage";

const MIN_W = 220;
const MAX_W = 520;
const DEFAULT_W = 280;
const KEY_STEP = 16;

function currentWidth(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--right-w");
  return parseInt(raw || String(DEFAULT_W), 10) || DEFAULT_W;
}

function applyWidth(w: number): number {
  const clamped = Math.min(MAX_W, Math.max(MIN_W, Math.round(w)));
  document.documentElement.style.setProperty("--right-w", `${clamped}px`);
  try {
    trySetItem("fv_right_w", String(clamped));
  } catch {
    // Storage can be unavailable; the live width still applies this session.
  }
  return clamped;
}

// Restore the persisted width once at module load.
try {
  const saved = Number(localStorage.getItem("fv_right_w"));
  if (saved >= MIN_W && saved <= MAX_W) {
    document.documentElement.style.setProperty("--right-w", `${saved}px`);
  }
} catch {
  // Locked-down storage: keep the stylesheet default.
}

export default function PanelGrip() {
  const drag = useRef<{ startX: number; startW: number } | null>(null);
  const [width, setWidth] = useState(currentWidth);

  const set = (w: number) => setWidth(applyWidth(w));
  const end = (e: React.PointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const delta = { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP }[e.key as "ArrowLeft"];
    if (!delta) return;
    e.preventDefault();
    set(currentWidth() + delta);
  };

  return (
    <div
      className="fvd-panel-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inspector"
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag, or use the left and right arrow keys, to resize the inspector"
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        drag.current = { startX: e.clientX, startW: currentWidth() };
        (e.target as Element).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current) {
          set(drag.current.startW - (e.clientX - drag.current.startX));
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
    />
  );
}
