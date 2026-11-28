// Discard guard for ModalDialog (ported from quantized #1187). A dialog counts
// as "edited" after any input or change event inside its root, so every dialog
// gets the rule with no per-dialog wiring and a dialog with no inputs is never
// edited. A backdrop mousedown on an edited dialog shows an
// inline "Discard your changes?" bar instead of closing; an unedited dialog
// still closes silently. Escape is an explicit cancel and never asks (it closes
// directly, or answers the bar with Keep editing; see ModalDialog). The bar is inline rather than a shared confirm dialog
// so its buttons read "Keep editing" / "Discard", not a generic "Cancel".

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

/** Events from these controls never count as an edit: a search/filter box
 *  holds no data to lose, and `data-no-guard` opts a region out (view-only
 *  toggles, selections that are cheap to redo). */
const NO_GUARD = 'input[type="search"], [data-no-guard]';

function isGuardedEdit(event: SyntheticEvent): boolean {
  const target = event.target;
  return !(target instanceof Element && target.closest(NO_GUARD));
}

interface DialogGuardApi {
  /** Call after a successful save that leaves the dialog open: the dialog is
   *  clean again until the next edit. */
  markClean: () => void;
}
const DialogGuardContext = createContext<DialogGuardApi | null>(null);
export const DialogGuardProvider = DialogGuardContext.Provider;

/** Handle on the enclosing ModalDialog's discard guard (a no-op outside one). */
export function useDialogGuard(): DialogGuardApi {
  return useContext(DialogGuardContext) ?? NOOP_GUARD;
}
const NOOP_GUARD: DialogGuardApi = { markClean: () => undefined };

export function useDiscardGuard(onClose: () => void, enabled: boolean) {
  const edited = useRef(false);
  const [asking, setAsking] = useState(false);

  const markEdited = useCallback((event: SyntheticEvent) => {
    if (isGuardedEdit(event)) edited.current = true;
  }, []);
  const markClean = useCallback(() => {
    edited.current = false;
    setAsking(false);
  }, []);

  /** A backdrop dismissal: close when clean, otherwise ask first. */
  const dismiss = useCallback(() => {
    if (enabled && edited.current) {
      setAsking(true);
      return;
    }
    onClose();
  }, [enabled, onClose]);

  const keepEditing = useCallback(() => setAsking(false), []);

  return {
    asking,
    dismiss,
    keepEditing,
    markClean,
    /** Spread onto the dialog root. */
    editProps: { onInputCapture: markEdited, onChangeCapture: markEdited },
  };
}

export function DiscardBar({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    keepRef.current?.focus();
    return () => {
      if (from?.isConnected) from.focus();
    };
  }, []);
  return (
    <div
      role="group"
      aria-label="Discard your changes?"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 0 0",
      }}
    >
      <strong style={{ flex: 1 }}>Discard your changes?</strong>
      <button type="button" className="fvd-btn primary" ref={keepRef} onClick={onKeep}>
        Keep editing
      </button>
      <button type="button" className="fvd-btn" onClick={onDiscard}>
        Discard
      </button>
    </div>
  );
}
