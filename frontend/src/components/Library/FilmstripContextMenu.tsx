// Right-click menu for a filmstrip card: show in stage, compare selected,
// group selected, add to / remove from group, compare groups side by side,
// rename, close —
// with roving keyboard focus (ARIA menu pattern).
//
// Extracted verbatim from Filmstrip.tsx.

import { useId } from "react";

import ContextMenuShell from "../overlays/ContextMenuShell";
import { disabledProps, noteId, ReasonNote } from "../Shell/menuDisabled";

/** Where the context menu was opened, and which card it's acting on. */
export interface FilmstripCtxTarget {
  x: number;
  y: number;
  id: string;
  returnFocus: HTMLDivElement | null;
}

export default function FilmstripContextMenu({
  at,
  canCompare,
  canCompareGroups,
  canAddToGroup,
  canRemoveFromGroup,
  onShow,
  onCompare,
  onGroup,
  onAddToGroup,
  onRemoveFromGroup,
  onCompareGroups,
  onRename,
  onClose,
  dismiss,
}: {
  at: FilmstripCtxTarget;
  canCompare: boolean;
  canCompareGroups: boolean;
  canAddToGroup: boolean;
  canRemoveFromGroup: boolean;
  onShow: () => void;
  onCompare: () => void;
  onGroup: () => void;
  onAddToGroup: () => void;
  onRemoveFromGroup: () => void;
  onCompareGroups: () => void;
  onRename: () => void;
  onClose: () => void;
  dismiss: (restoreFocus?: boolean) => void;
}) {
  const scope = useId();
  const items = [
    { label: "Show in stage", run: onShow },
    {
      label: "Compare selected",
      run: onCompare,
      disabled: !canCompare,
      reason: "Select two or more images first",
    },
    { label: "Group selected…", run: onGroup },
    {
      label: "Add to group…",
      run: onAddToGroup,
      disabled: !canAddToGroup,
      reason: "No groups yet — use Group selected… first",
    },
    {
      label: "Remove from group",
      run: onRemoveFromGroup,
      disabled: !canRemoveFromGroup,
      reason: "None of these images is in a group",
    },
    {
      label: "Compare two groups side by side",
      run: onCompareGroups,
      disabled: !canCompareGroups,
      reason: "Needs two groups that each have open images",
    },
    { label: "Rename…  F2", run: onRename },
    { label: "Close", run: onClose, separator: true },
  ];

  return (
    <ContextMenuShell
      x={at.x}
      y={at.y}
      ariaLabel="Image actions"
      className="fvd-menu-dropdown fvd-film-ctx"
      onClose={dismiss}
      returnFocus={at.returnFocus}
    >
      {items.map((item) => {
        return (
          <div key={item.label} role="presentation">
            {item.separator && <div className="fvd-menu-sep" role="separator" />}
            <button
              className="fvd-menu-entry"
              role="menuitem"
              // ARIA menus manage focus themselves: every item stays out of
              // the tab sequence and exactly one is focused programmatically.
              tabIndex={-1}
              {...disabledProps(item.disabled, item.reason, noteId(scope, item.label))}
              onClick={() => {
                if (item.disabled) return;
                dismiss(true);
                item.run();
              }}
            >
              <span>{item.label}</span>
            </button>
            <ReasonNote
              id={noteId(scope, item.label)}
              disabled={item.disabled}
              reason={item.reason}
            />
          </div>
        );
      })}
    </ContextMenuShell>
  );
}
