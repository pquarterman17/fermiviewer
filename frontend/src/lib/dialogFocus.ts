// Where focus goes when a dialog closes and the control that opened it is
// gone. A menu entry vanishes with its dropdown the moment it is activated, so
// the dialog's recorded opener is stale by the time it closes: fall back to
// the main stage, then to that menu's bar button, rather than <body>.

/** The menu (dropdown aria-label) the user last interacted with, or null once
 *  they touch anything outside the menus. Tracked from capture-phase events so
 *  it needs no cooperation from the menu component. */
let lastMenu: string | null = null;

function noteTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const dropdown = target.closest(".fvd-menu-dropdown");
  if (dropdown) {
    lastMenu = dropdown.getAttribute("aria-label");
    return;
  }
  const top = target.closest(".fvd-menu-item");
  lastMenu = top ? (top.textContent ?? "").trim() || null : null;
}

if (typeof document !== "undefined") {
  document.addEventListener("focusin", (e) => noteTarget(e.target), true);
  document.addEventListener("pointerdown", (e) => noteTarget(e.target), true);
}

/** The menu the user was in when this is called (snapshot it at dialog open). */
export function currentMenuOrigin(): string | null {
  return lastMenu;
}

function focusIfPossible(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  el.focus();
  return document.activeElement === el;
}

/** Focus the main stage, else the bar button of `menu`. Returns whether
 *  anything took focus. The stage comes first: on a menu title the plain keys
 *  (arrows, Delete) belong to the menu bar, so a dialog that closed would
 *  leave the keyboard parked there (quantized UX-022). */
export function focusStageOrMenu(menu: string | null): boolean {
  const stage = document.querySelector<HTMLElement>(".fvd-stage");
  if (stage) {
    // a plain div is not focusable until it has a tabindex
    if (!stage.hasAttribute("tabindex")) stage.setAttribute("tabindex", "-1");
    if (focusIfPossible(stage)) return true;
  }
  if (menu) {
    const buttons = document.querySelectorAll<HTMLElement>(
      ".fvd-menu-root > .fvd-menu-item",
    );
    for (const button of buttons) {
      if ((button.textContent ?? "").trim() === menu && focusIfPossible(button))
        return true;
    }
  }
  return false;
}
