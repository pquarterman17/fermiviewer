// Number input for the Adjust card: a commit-on-Enter/blur draft (see
// useCommitDraft), so a half-typed "1" on the way to "12" is never written to
// the store, redrawn or pushed to history.

import { useCommitDraft } from "../../hooks/useCommitDraft";

export default function NumField(props: {
  value: number | null;
  onCommit: (v: number) => void;
  /** Map a valid typed value to the value the store will actually hold (a
   *  clamp). The field then shows that value after commit, and a typed value
   *  that normalizes to the current one is not committed at all. */
  normalize?: (v: number) => number;
  step?: number;
  min?: number;
  max?: number;
  width?: number;
  title?: string;
  /** problem with a typed value (not committed, field flagged), or null */
  validate?: (v: number) => string | null;
}) {
  const { value, onCommit, normalize, step, min, max, width, title, validate } = props;
  const committed = value == null ? "" : String(value);
  const { text, inputProps } = useCommitDraft(committed, (draft) => {
    const v = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(v) || validate?.(v)) return null;
    const n = normalize ? normalize(v) : v;
    if (!Number.isFinite(n)) return null;
    if (String(n) !== committed) onCommit(n);
    return String(n);
  });
  // Live validation while typing; nothing is written until Enter or blur.
  const typed = Number(text);
  const err =
    text.trim() === "" || !Number.isFinite(typed) ? null : (validate?.(typed) ?? null);
  return (
    <input
      type="number"
      className={`fvd-numfield${err ? " invalid" : ""}`}
      title={err ?? title}
      aria-invalid={err ? true : undefined}
      step={step}
      min={min}
      max={max}
      style={width ? { width } : undefined}
      value={text}
      onFocus={inputProps.onFocus}
      onBlur={inputProps.onBlur}
      onKeyDown={inputProps.onKeyDown}
      onChange={(e) => inputProps.onChange(e.target.value)}
    />
  );
}
