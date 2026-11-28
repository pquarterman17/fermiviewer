// Return keyboard focus to the control that opened a tool window when the
// window closes. Without it a keyboard user lands on <body> after the close.

import { useCallback, useEffect, useRef } from "react";

/** The opener is read during the render that mounts the window, before any
 *  focus-on-mount, so it never names an element inside the window itself. */
export function useToolWindowOpener(): () => void {
  const opener = useRef<HTMLElement | null | undefined>(undefined);
  if (opener.current === undefined) {
    const active = document.activeElement;
    opener.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }

  const restore = useCallback(() => {
    const target = opener.current;
    const active = document.activeElement;
    const dropped = !active || active === document.body;
    // The user already moved on to a live control elsewhere: leave it be.
    if (!dropped && !(active instanceof HTMLElement && active.closest(".fvd-tool-window"))) {
      return;
    }
    if (target?.isConnected) target.focus();
  }, []);

  // Backstop for closes that bypass the title-bar button (menu toggle, Esc).
  useEffect(() => () => {
    // Runs after the window left the DOM, when focus has dropped to <body>.
    restore();
  }, [restore]);

  return restore;
}
