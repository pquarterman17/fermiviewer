// The transparent fat-stroke twin of a measure's shape, carrying the same
// select / context-menu handlers, so the whole measure is an easy click
// target — split out of MeasureOverlay.tsx to keep it under the size ratchet.

import type { Measure } from "../../store/viewer";

/** `hit` is the shared handler/stroke props bag (a transparent 12px stroke). */
export function measureHitShape(
  m: Measure,
  pts: { x: number; y: number }[],
  hit: React.SVGProps<SVGElement>,
): React.ReactNode {
  if (pts.length < 2) return null;
  const h = hit as React.SVGProps<never>;
  if (m.kind === "box" || m.kind === "roi") {
    return (
      <rect
        x={Math.min(pts[0].x, pts[1].x)}
        y={Math.min(pts[0].y, pts[1].y)}
        width={Math.abs(pts[1].x - pts[0].x)}
        height={Math.abs(pts[1].y - pts[0].y)}
        {...h}
      />
    );
  }
  if (m.kind === "ellipse" || m.kind === "circle") {
    return (
      <ellipse
        cx={(pts[0].x + pts[1].x) / 2}
        cy={(pts[0].y + pts[1].y) / 2}
        rx={Math.abs(pts[1].x - pts[0].x) / 2}
        ry={Math.abs(pts[1].y - pts[0].y) / 2}
        {...h}
      />
    );
  }
  return <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} {...h} />;
}
