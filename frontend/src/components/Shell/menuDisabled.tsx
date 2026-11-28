// Shared rendering for a greyed-out menu entry (quantized #987). A disabled
// entry is aria-disabled rather than `disabled`, so it stays in the keyboard
// order: arrow keys land on it, a screen reader announces it as unavailable,
// and its reason is read as the description. It is inert: callers must not run
// its action. The reason is also the `title`, for sighted pointer users.

/** Props for the entry's <button>. `noteId` names the <ReasonNote> beside it. */
export function disabledProps(
  disabled: boolean | undefined,
  reason: string | undefined,
  noteId: string,
): {
  "aria-disabled"?: true;
  "aria-describedby"?: string;
  title?: string;
} {
  if (!disabled) return {};
  return {
    "aria-disabled": true,
    ...(reason ? { title: reason, "aria-describedby": noteId } : {}),
  };
}

/** The accessible description for a disabled entry. A sibling of the button,
 *  not a child: text inside the button would join its accessible name. */
export function ReasonNote({
  id,
  disabled,
  reason,
}: {
  id: string;
  disabled: boolean | undefined;
  reason: string | undefined;
}) {
  if (!disabled || !reason) return null;
  return (
    <span id={id} hidden>
      {reason}
    </span>
  );
}

/** A DOM-id-safe token for an entry, unique per surface via `scope`. */
export function noteId(scope: string, ...parts: Array<string | number | undefined>): string {
  return `${scope}-${parts.join("-")}`.replace(/[^A-Za-z0-9_-]+/g, "_");
}
