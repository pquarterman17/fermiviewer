// Floating workshop window frame (handoff §4 "Workshop window"):
// draggable by title bar, focus-on-click z-order, close dot.

import { useEffect, useRef, useState } from "react";

import { useEscapeLayer } from "../../lib/escapeStack";
import { useViewer, type ToolKind } from "../../store/viewer";
import { toolWindowZIndex } from "../../styles/zLayers";
import ToolWindowResizeHandles from "./ToolWindowResizeHandles";
import {
  MIN_HEIGHT,
  MIN_WIDTH,
  MENUBAR_HEIGHT,
  clampSize,
  clampToolWindowPos,
  type Box,
} from "./toolWindowGeometry";
import { useToolWindowOpener } from "./useToolWindowOpener";

interface ToolSize {
  width: number;
  height?: number;
}

function savedSize(
  key: string | undefined,
  fallback: ToolSize,
  availableWidth: number,
  availableHeight: number,
): ToolSize {
  if (!key) return fallback;
  try {
    const value = JSON.parse(localStorage.getItem(`fv_tool_size_${key}`) ?? "null") as
      Partial<ToolSize> | null;
    if (!value || !Number.isFinite(value.width) || value.width! < MIN_WIDTH) {
      return fallback;
    }
    const height = value.height;
    return {
      width: Math.min(value.width!, Math.max(MIN_WIDTH, availableWidth)),
      height: Number.isFinite(height) && height! >= MIN_HEIGHT
        ? Math.min(height!, Math.max(MIN_HEIGHT, availableHeight))
        : fallback.height,
    };
  } catch {
    return fallback;
  }
}

/** Bottom edge of the app's menu bar, so a window is never parked under it. */
function menuBarBottom(): number {
  const bottom = document.querySelector(".fvd-menubar")?.getBoundingClientRect().bottom;
  return bottom && bottom > 0 ? Math.ceil(bottom) : MENUBAR_HEIGHT;
}

function rememberSize(key: string, size: ToolSize): void {
  try {
    localStorage.setItem(`fv_tool_size_${key}`, JSON.stringify(size));
  } catch {
    // Storage can be unavailable in locked-down or quota-limited browsers;
    // resizing the live window must still succeed in that session.
  }
}

export default function ToolWindow({
  kind,
  title,
  x,
  y,
  z,
  width,
  height,
  layoutKey,
  workspaceControls = false,
  children,
}: {
  kind: ToolKind;
  title: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height?: number;
  /** Share a remembered preferred size across equivalent tool kinds. */
  layoutKey?: string;
  /** Offer collapse and full-workspace modes for content-heavy inspectors. */
  workspaceControls?: boolean;
  children: React.ReactNode;
}) {
  const moveTool = useViewer((s) => s.moveTool);
  const closeTool = useViewer((s) => s.closeTool);
  const focusTool = useViewer((s) => s.focusTool);
  const [size, setSize] = useState<ToolSize>(() => clampSize(
    savedSize(
      layoutKey,
      { width, height },
      window.innerWidth - x - 8,
      window.innerHeight - y - 8,
    ),
    { x, y },
    { width: window.innerWidth, height: window.innerHeight },
  ));
  const sizeRef = useRef(size);
  const restoreFocus = useToolWindowOpener();
  const originRef = useRef({ x, y });
  originRef.current = { x, y };
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const windowRef = useRef<HTMLDivElement>(null);

  // A stored or default size must never leave the window hanging off a
  // viewport that has since shrunk.
  useEffect(() => {
    const onViewport = () => {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      // the window may now hang off a smaller viewport: pull its title bar back
      const { x: cx, y: cy } = originRef.current;
      const pos = clampToolWindowPos(
        { x: cx, y: cy },
        sizeRef.current.width,
        viewport,
        menuBarBottom(),
      );
      if (pos.x !== cx || pos.y !== cy) {
        originRef.current = pos;
        moveTool(kind, pos.x, pos.y);
      }
      const next = clampSize(
        sizeRef.current,
        originRef.current,
        viewport,
      );
      if (next === sizeRef.current) return;
      sizeRef.current = next;
      setSize(next);
    };
    window.addEventListener("resize", onViewport);
    return () => window.removeEventListener("resize", onViewport);
  }, [kind, moveTool]);

  const onResize = (box: Box) => {
    const next = { width: box.width, height: box.height };
    sizeRef.current = next;
    setSize(next);
    if (box.x !== originRef.current.x || box.y !== originRef.current.y) {
      moveTool(kind, box.x, box.y);
    }
  };

  const onResizeEnd = () => {
    const next = clampSize(sizeRef.current, originRef.current, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    sizeRef.current = next;
    setSize(next);
    if (layoutKey) rememberSize(layoutKey, next);
  };

  // Escape leaves full-workspace mode, as one layer of the Escape stack: a
  // field being edited inside the tool keeps its own Escape.
  useEscapeLayer(
    "window",
    () => {
      setExpanded(false);
      return true;
    },
    expanded,
  );

  const onTitleDown = (e: React.PointerEvent) => {
    if (expanded) return;
    dragRef.current = { dx: e.clientX - x, dy: e.clientY - y };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onTitleMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const pos = clampToolWindowPos(
      { x: e.clientX - dragRef.current.dx, y: e.clientY - dragRef.current.dy },
      sizeRef.current.width,
      { width: window.innerWidth, height: window.innerHeight },
      menuBarBottom(),
    );
    moveTool(kind, pos.x, pos.y);
  };

  const onTitleUp = (e: React.PointerEvent) => {
    dragRef.current = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };

  return (
    <div
      ref={windowRef}
      className={`fvd-glass fvd-tool-window${collapsed ? " collapsed" : ""}${
        expanded ? " expanded" : ""
      }`}
      style={expanded
        ? { top: 42, right: 8, bottom: 32, left: 8, zIndex: toolWindowZIndex(z) }
        : { left: x, top: y, zIndex: toolWindowZIndex(z), ...size }}
      role="dialog"
      aria-label={title}
      onMouseDown={() => focusTool(kind)}
    >
      <div
        className="fvd-tool-title"
        onPointerDown={onTitleDown}
        onPointerMove={onTitleMove}
        onPointerUp={onTitleUp}
        onPointerCancel={onTitleUp}
      >
        <button
          className="fvd-tool-close"
          title="Close"
          aria-label={`Close ${title}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            restoreFocus();
            closeTool(kind);
          }}
        />
        <span>{title}</span>
        {workspaceControls && (
          <div className="fvd-tool-title-actions">
            <button
              type="button"
              className="fvd-icon-btn"
              aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
              aria-pressed={collapsed}
              title={collapsed ? "Show workspace" : "Collapse to see the source image"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setCollapsed((value) => !value);
                if (!collapsed) setExpanded(false);
              }}
            >
              {collapsed ? "▾" : "▴"}
            </button>
            <button
              type="button"
              className="fvd-icon-btn"
              aria-label={expanded ? `Restore ${title} window` : `Use full workspace for ${title}`}
              aria-pressed={expanded}
              title={expanded ? "Restore floating window" : "Use full workspace"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setExpanded((value) => !value);
                setCollapsed(false);
              }}
            >
              {expanded ? "❐" : "□"}
            </button>
          </div>
        )}
      </div>
      <div className="fvd-tool-body" hidden={collapsed}>{children}</div>
      {!collapsed && !expanded && (
        <ToolWindowResizeHandles
          title={title}
          frame={windowRef}
          x={x}
          y={y}
          onResize={onResize}
          onEnd={onResizeEnd}
        />
      )}
    </div>
  );
}
