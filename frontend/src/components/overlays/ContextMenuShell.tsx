// The one shell every right-click menu renders inside (stage scale-bar menu,
// annotation menu, filmstrip card menu). It owns what the three hand-rolled
// copies each got partly wrong: placement (flip/clamp into the viewport, a
// height cap that scrolls), role="menu", arrow/Home/End/type-ahead keys,
// focus on open, and Escape. An open menu owns Escape: the key is stopped in
// the capture phase so it never also reaches the global hotkeys, which would
// clear the selection (and exit compare, disarm the tool) behind the menu.
// Ported from quantized's overlays/ContextMenu + lib/menuKeyboardNav.
//
// The caller supplies the items as children: buttons carrying
// role="menuitem" (or "menuitemcheckbox"). Choosing an item calls onClose
// itself, as before.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { menuItems, navTarget } from "../../lib/menuItemNav";
import { MENU_MARGIN, placeMenu } from "../../lib/menuPlacement";

interface Props {
  x: number;
  y: number;
  /** Accessible name of the menu. */
  ariaLabel: string;
  className: string;
  /** Called on Escape (restoreFocus true) and Tab (false). */
  onClose: (restoreFocus?: boolean) => void;
  /** Where Escape sends focus; defaults to whatever had it on open. */
  returnFocus?: HTMLElement | null;
  /** Render a full-screen click-away layer behind the menu. */
  backdrop?: boolean;
  children: React.ReactNode;
}

export default function ContextMenuShell({
  x,
  y,
  ariaLabel,
  className,
  onClose,
  returnFocus,
  backdrop = false,
  children,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => {
    const a = document.activeElement as HTMLElement | null;
    return a && a !== document.body ? a : null;
  });
  const [placed, setPlaced] = useState(() => ({
    left: x,
    top: y,
    maxHeight: window.innerHeight - 2 * MENU_MARGIN,
  }));

  // Measure before paint and place the real box inside the viewport.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPlaced(placeMenu(x, y, r.width, r.height, window.innerWidth, window.innerHeight));
  }, [x, y]);

  // The first item takes focus on open, so the keyboard works at once.
  useLayoutEffect(() => {
    if (ref.current) menuItems(ref.current)[0]?.focus();
  }, []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current(true);
      const back = returnFocus ?? opener;
      if (back?.isConnected) back.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [returnFocus, opener]);

  // Choosing an item closes the menu by unmounting the focused button, which
  // drops focus to <body>. Remember the choice and hand focus back on unmount
  // (Escape/Tab/backdrop keep their own focus handling).
  const chosen = useRef(false);
  const backRef = useRef<HTMLElement | null>(null);
  backRef.current = returnFocus ?? opener;
  useEffect(
    () => () => {
      if (!chosen.current) return;
      const back = backRef.current;
      if (back?.isConnected) back.focus();
    },
    [],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      // APG: Tab closes the menu and the tab sequence carries on.
      onClose(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const menu = ref.current;
    if (!menu) return;
    const items = menuItems(menu);
    const target = navTarget(
      items,
      items.indexOf(document.activeElement as HTMLElement),
      e.key,
    );
    if (!target) {
      // Left/Right have no meaning in a vertical menu; swallow them so they
      // never reach the global image-cycling keys.
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    target.focus();
  };

  return (
    <>
      {backdrop && (
        <div
          className="fvd-ctx-backdrop"
          onPointerDown={() => onClose(false)}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose(false);
          }}
        />
      )}
      <div
        ref={ref}
        role="menu"
        aria-label={ariaLabel}
        className={className}
        style={{
          left: placed.left,
          top: placed.top,
          maxHeight: placed.maxHeight,
          overflowY: "auto",
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          const item = (e.target as HTMLElement).closest?.(
            '[role="menuitem"], [role="menuitemcheckbox"]',
          );
          if (item && item.getAttribute("aria-disabled") !== "true") {
            chosen.current = true;
          }
        }}
      >
        {children}
      </div>
    </>
  );
}
