// Discard guard for ModalDialog (ported from quantized #1187). A dialog counts
// as "edited" after any input or change event inside its root, so every dialog
// gets the rule with no per-dialog wiring and a dialog with no inputs is never
// edited. A backdrop mousedown on an edited dialog shows an
// inline "Discard your changes?" bar instead of closing; an unedited dialog
// still closes silently. Escape is an explicit cancel and never asks (it closes
// directly, or answers the bar with Keep editing; see ModalDialog). The bar is inline rather than a shared confirm dialog
// so its buttons read "Keep editing" / "Discard", not a generic "Cancel".

import { useCallback, useEffect, useRef, useState } from "react";

export function useDiscardGuard(onClose: () => void, enabled: boolean) {
  const edited = useRef(false);
  const [asking, setAsking] = useState(false);

  const markEdited = useCallback(() => {
    edited.current = true;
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
