// Keyboard-walk helpers for a role="menu" container, shared by the context
// menus. Ported from quantized's menuKeyboardNav (ArrowUp/Down wrapping,
// Home/End, letter type-ahead), but working on the rendered menuitems so a
// JSX-built menu needs no item list. A natively `disabled` button cannot take
// focus and is skipped; an `aria-disabled` one is a real stop (it carries its
// reason and does nothing on activation).

const ITEM_SELECTOR =
  '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)';

export function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
}

/** The item to focus for `key`, or null when the key is not a navigation key.
 *  `current` is the index of the focused item (-1 when none). */
export function navTarget(
  items: HTMLElement[],
  current: number,
  key: string,
): HTMLElement | null {
  const n = items.length;
  if (n === 0) return null;
  if (key === "ArrowDown") return items[current < 0 ? 0 : (current + 1) % n];
  if (key === "ArrowUp") return items[current < 0 ? n - 1 : (current - 1 + n) % n];
  if (key === "Home") return items[0];
  if (key === "End") return items[n - 1];
  if (key.length === 1 && /[a-z0-9]/i.test(key)) {
    const lower = key.toLowerCase();
    for (let step = 1; step <= n; step++) {
      const it = items[(current + step + n) % n];
      if ((it.textContent ?? "").trim().toLowerCase().startsWith(lower)) return it;
    }
  }
  return null;
}
