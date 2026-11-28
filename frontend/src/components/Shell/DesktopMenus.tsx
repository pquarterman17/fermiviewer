import { useEffect, useId, useRef, useState } from "react";

import { useEscapeLayer } from "../../lib/escapeStack";
import Icon from "../icons/Icon";
import { disabledProps, noteId, ReasonNote } from "./menuDisabled";

export interface MenuEntry {
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  /** Why the entry is unavailable; shown as its title and read as its
   *  accessible description. Only used while `disabled`. */
  disabledReason?: string;
  action?: () => void;
  kind?: "section" | "sep";
  submenu?: MenuEntry[];
}

export default function DesktopMenus({
  menus,
}: {
  menus: Record<string, MenuEntry[]>;
}) {
  const names = Object.keys(menus);
  const scope = useId();
  const [open, setOpen] = useState<string | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [topIndex, setTopIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const topRefs = useRef(new Map<string, HTMLButtonElement>());
  const itemRefs = useRef(new Map<string, HTMLButtonElement[]>());
  const subRefs = useRef(new Map<string, HTMLButtonElement[]>());

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => setOpenSub(null), [open]);

  // The element-local Escape handlers only run while focus is inside the
  // dropdown. With it open and focus elsewhere, Escape must still close it
  // before anything behind (tool, selection) is touched.
  useEscapeLayer(
    "overlay",
    () => {
      setOpen(null);
      return true;
    },
    open !== null,
  );

  const focusTop = (index: number) => {
    const nextIndex = (index + names.length) % names.length;
    const name = names[nextIndex];
    setTopIndex(nextIndex);
    topRefs.current.get(name)?.focus();
  };

  // Ref slots are written by enabled-entry position and never truncated, so a
  // menu that reopens with fewer enabled entries keeps null slots at the tail.
  // Wrapping on the raw length would land on those and silently do nothing.
  const liveItems = (name: string) =>
    (itemRefs.current.get(name) ?? []).filter(
      (node): node is HTMLButtonElement => node != null,
    );

  const focusItem = (name: string, index: number) => {
    const refs = liveItems(name);
    if (refs.length === 0) return;
    refs[(index + refs.length) % refs.length]?.focus();
  };

  const openMenu = (name: string, focusFirst = false) => {
    setOpen(name);
    if (focusFirst) requestAnimationFrame(() => focusItem(name, 0));
  };

  const closeMenu = (returnFocus = true) => {
    const prior = open;
    setOpen(null);
    if (returnFocus && prior) topRefs.current.get(prior)?.focus();
  };

  const switchMenu = (name: string, delta: number) => {
    const nextIndex = (names.indexOf(name) + delta + names.length) % names.length;
    const next = names[nextIndex];
    setTopIndex(nextIndex);
    if (open) openMenu(next, true);
    else focusTop(nextIndex);
  };

  const topKeyDown = (e: React.KeyboardEvent, name: string) => {
    if (e.key === "ArrowRight") switchMenu(name, 1);
    else if (e.key === "ArrowLeft") switchMenu(name, -1);
    else if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      openMenu(name, true);
    } else if (e.key === "Escape") {
      if (open) closeMenu();
      else leaveBar();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const mainKeyDown = (
    e: React.KeyboardEvent,
    name: string,
    index: number,
    entry: MenuEntry,
  ) => {
    const refs = liveItems(name);
    if (e.key === "ArrowDown") focusItem(name, index + 1);
    else if (e.key === "ArrowUp") focusItem(name, index - 1);
    else if (e.key === "Home") focusItem(name, 0);
    else if (e.key === "End") focusItem(name, refs.length - 1);
    else if (e.key === "Escape") closeMenu();
    else if (e.key === "ArrowLeft") switchMenu(name, -1);
    else if (e.key === "ArrowRight" && entry.submenu && !entry.disabled) {
      const subKey = `${name}:${entry.label}`;
      setOpenSub(subKey);
      requestAnimationFrame(() => subRefs.current.get(subKey)?.[0]?.focus());
    } else if (e.key === "ArrowRight") switchMenu(name, 1);
    else if ((e.key === "Enter" || e.key === " ") && entry.submenu && !entry.disabled) {
      const subKey = `${name}:${entry.label}`;
      setOpenSub(subKey);
      requestAnimationFrame(() => subRefs.current.get(subKey)?.[0]?.focus());
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const subKeyDown = (
    e: React.KeyboardEvent,
    name: string,
    subKey: string,
    parentKey: string | null,
    parentIndex: number,
    index: number,
    entry: MenuEntry,
  ) => {
    const refs = (subRefs.current.get(subKey) ?? []).filter(
      (node): node is HTMLButtonElement => node != null,
    );
    if (refs.length === 0) return;
    if (e.key === "ArrowDown") refs[(index + 1) % refs.length]?.focus();
    else if (e.key === "ArrowUp")
      refs[(index - 1 + refs.length) % refs.length]?.focus();
    else if (e.key === "Home") refs[0]?.focus();
    else if (e.key === "End") refs[refs.length - 1]?.focus();
    else if (e.key === "Escape" || e.key === "ArrowLeft") {
      setOpenSub(parentKey);
      const parent = parentKey
        ? subRefs.current.get(parentKey)?.[parentIndex]
        : liveItems(name)[parentIndex];
      parent?.focus();
    } else if (e.key === "ArrowRight" && entry.submenu && !entry.disabled) {
      const childKey = `${subKey}:${entry.label}`;
      setOpenSub(childKey);
      requestAnimationFrame(() => subRefs.current.get(childKey)?.[0]?.focus());
    } else if (e.key === "ArrowRight" && parentKey === null) switchMenu(name, 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Where focus was before it entered the menubar (relatedTarget of the first
  // focus into it), so a command or F10 can hand it back instead of leaving
  // it parked on a menu-bar button.
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const leaveBar = () => {
    setOpen(null);
    const prev = prevFocusRef.current;
    if (prev?.isConnected && !rootRef.current?.contains(prev)) prev.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };
  const leaveBarRef = useRef(leaveBar);
  leaveBarRef.current = leaveBar;

  const run = (entry: MenuEntry) => {
    if (entry.disabled || !entry.action) return;
    // Return focus to the (persistent) menubar trigger BEFORE running the
    // action. The clicked entry unmounts with the menu, so a dialog opened
    // here would otherwise capture a detached node as its restore target and
    // drop focus to <body> on close.
    const trigger = open ? topRefs.current.get(open) : null;
    setOpen(null);
    trigger?.focus();
    entry.action();
    // Unless the command moved focus itself, give it back to where it was.
    if (trigger && document.activeElement === trigger) leaveBar();
  };

  // Alt+letter opens the menu that starts with the letter (repeat cycles
  // between menus sharing it); F10 moves focus to the bar. A modal dialog
  // withholds both, as it does the other global shortcuts.
  const namesRef = useRef(names);
  namesRef.current = names;
  const openRef = useRef(open);
  openRef.current = open;
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;
  const focusTopRef = useRef(focusTop);
  focusTopRef.current = focusTop;
  const topIndexRef = useRef(topIndex);
  topIndexRef.current = topIndex;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      // Typing in a field: Alt+letter / F10 are the field's (or the OS's).
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      // A right-click menu elsewhere on the page owns the keyboard; opening a
      // dropdown beside it would leave two menus open. (Our own dropdowns
      // live inside the menubar root and are not counted.)
      const root = rootRef.current;
      const foreignMenu = Array.from(
        document.querySelectorAll('[role="menu"]'),
      ).some((m) => !root?.contains(m));
      if (foreignMenu) return;
      if (e.key === "F10" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (root?.contains(document.activeElement)) leaveBarRef.current();
        else focusTopRef.current(topIndexRef.current);
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // AltGr (reported as ctrl+alt on Windows, AltGraph state elsewhere)
      // types characters; it is not a menu mnemonic.
      if (e.getModifierState?.("AltGraph")) return;
      // Latin letter from the key; on a non-Latin layout fall back to the
      // physical key so Alt+F still opens File.
      let letter: string | null = null;
      if (/^[a-z]$/i.test(e.key)) letter = e.key.toLowerCase();
      else if (/^Key[A-Z]$/.test(e.code ?? "")) letter = e.code.slice(3).toLowerCase();
      if (letter == null) return;
      const all = namesRef.current;
      const hits = all.filter((n) => n.toLowerCase().startsWith(letter));
      if (hits.length === 0) return;
      const at = hits.indexOf(openRef.current ?? "");
      e.preventDefault();
      openMenuRef.current(hits[(at + 1) % hits.length], true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="fvd-desktop-menus"
      role="menubar"
      ref={rootRef}
      onFocusCapture={(e) => {
        const from = e.relatedTarget as HTMLElement | null;
        if (!rootRef.current?.contains(from)) prevFocusRef.current = from;
      }}
    >
      {Object.entries(menus).map(([name, entries]) => {
        let itemIndex = 0;
        return (
          <div key={name} className="fvd-menu-root">
            <button
              ref={(node) => {
                if (node) topRefs.current.set(name, node);
                else topRefs.current.delete(name);
              }}
              type="button"
              role="menuitem"
              tabIndex={names.indexOf(name) === topIndex ? 0 : -1}
              className={`fvd-menu-item${open === name ? " open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={open === name}
              onClick={() => (open === name ? closeMenu(false) : openMenu(name))}
              onFocus={() => setTopIndex(names.indexOf(name))}
              onMouseEnter={() => open && openMenu(name)}
              onKeyDown={(e) => topKeyDown(e, name)}
            >
              {name}
            </button>
            {open === name && (
              <div className="fvd-menu-dropdown" role="menu" aria-label={name}>
                {entries.map((entry, entryIndex) => {
                  if (entry.kind === "sep")
                    return (
                      <div key={entryIndex} className="fvd-menu-sep" role="separator" />
                    );
                  if (entry.kind === "section")
                    return (
                      <div key={entryIndex} className="fvd-menu-section" role="presentation">
                        {entry.label}
                      </div>
                    );
                  // a disabled entry is still a keyboard stop (aria-disabled)
                  const focusIndex = itemIndex++;
                  const subKey = `${name}:${entry.label}`;
                  const reasonId = noteId(scope, subKey);
                  return (
                    <div
                      key={entryIndex}
                      className="fvd-menu-entry-wrap"
                      // Keeps role="menu" -> role="menuitem" ownership intact
                      // across this layout wrapper.
                      role="presentation"
                      onMouseEnter={() => (
                        setOpenSub(!entry.disabled && entry.submenu ? subKey : null)
                      )}
                    >
                      <button
                        ref={(node) => {
                          if (focusIndex < 0) return;
                          const refs = itemRefs.current.get(name) ?? [];
                          refs[focusIndex] = node as HTMLButtonElement;
                          itemRefs.current.set(name, refs);
                        }}
                        type="button"
                        role="menuitem"
                        className={`fvd-menu-entry${entry.submenu ? " has-sub" : ""}`}
                        {...disabledProps(entry.disabled, entry.disabledReason, reasonId)}
                        aria-haspopup={entry.submenu ? "menu" : undefined}
                        aria-expanded={entry.submenu ? openSub === subKey : undefined}
                        onClick={() => {
                          if (entry.disabled) return;
                          if (entry.submenu) setOpenSub(subKey);
                          else run(entry);
                        }}
                        onKeyDown={(e) => mainKeyDown(e, name, focusIndex, entry)}
                      >
                        <span>{entry.label}</span>
                        {entry.submenu ? (
                          <Icon name="chevron-right" size={14} className="fvd-submenu-arrow" />
                        ) : (
                          entry.shortcut && (
                            <span className="fvd-shortcut">{entry.shortcut}</span>
                          )
                        )}
                      </button>
                      <ReasonNote
                        id={reasonId}
                        disabled={entry.disabled}
                        reason={entry.disabledReason}
                      />
                      {entry.submenu && !entry.disabled && openSub?.startsWith(subKey) && (
                        <Submenu
                          entries={entry.submenu}
                          name={name}
                          subKey={subKey}
                          parentKey={null}
                          parentIndex={focusIndex}
                          refs={subRefs}
                          openSub={openSub}
                          setOpenSub={setOpenSub}
                          onRun={run}
                          onKeyDown={subKeyDown}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Submenu({
  entries,
  name,
  subKey,
  parentKey,
  parentIndex,
  refs,
  openSub,
  setOpenSub,
  onRun,
  onKeyDown,
}: {
  entries: MenuEntry[];
  name: string;
  subKey: string;
  parentKey: string | null;
  parentIndex: number;
  refs: React.RefObject<Map<string, HTMLButtonElement[]>>;
  openSub: string | null;
  setOpenSub: React.Dispatch<React.SetStateAction<string | null>>;
  onRun: (entry: MenuEntry) => void;
  onKeyDown: (
    e: React.KeyboardEvent,
    name: string,
    subKey: string,
    parentKey: string | null,
    parentIndex: number,
    index: number,
    entry: MenuEntry,
  ) => void;
}) {
  const scope = useId();
  let focusIndex = 0;
  return (
    <div className="fvd-menu-dropdown fvd-submenu" role="menu">
      {entries.map((entry, entryIndex) => {
        if (entry.kind === "sep")
          return <span key={entryIndex} className="fvd-menu-sep" role="separator" />;
        const index = focusIndex++;
        const childKey = `${subKey}:${entry.label}`;
        const reasonId = noteId(scope, childKey);
        return (
          <div
            key={entryIndex}
            className="fvd-menu-entry-wrap"
            role="presentation"
            onMouseEnter={() => (
              setOpenSub(!entry.disabled && entry.submenu ? childKey : subKey)
            )}
          >
            <button
              ref={(node) => {
                if (index < 0) return;
                const current = refs.current.get(subKey) ?? [];
                current[index] = node as HTMLButtonElement;
                refs.current.set(subKey, current);
              }}
              type="button"
              role="menuitem"
              className={`fvd-menu-entry${entry.submenu ? " has-sub" : ""}`}
              {...disabledProps(entry.disabled, entry.disabledReason, reasonId)}
              aria-haspopup={entry.submenu ? "menu" : undefined}
              aria-expanded={entry.submenu ? openSub?.startsWith(childKey) : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (entry.disabled) return;
                if (entry.submenu) setOpenSub(childKey);
                else onRun(entry);
              }}
              onKeyDown={(e) => (
                onKeyDown(e, name, subKey, parentKey, parentIndex, index, entry)
              )}
            >
              <span>{entry.label}</span>
              {entry.submenu ? (
                <Icon name="chevron-right" size={14} className="fvd-submenu-arrow" />
              ) : (
                entry.shortcut && <span className="fvd-shortcut">{entry.shortcut}</span>
              )}
            </button>
            <ReasonNote
              id={reasonId}
              disabled={entry.disabled}
              reason={entry.disabledReason}
            />
            {entry.submenu && !entry.disabled && openSub?.startsWith(childKey) && (
              <Submenu
                entries={entry.submenu}
                name={name}
                subKey={childKey}
                parentKey={subKey}
                parentIndex={index}
                refs={refs}
                openSub={openSub}
                setOpenSub={setOpenSub}
                onRun={onRun}
                onKeyDown={onKeyDown}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
