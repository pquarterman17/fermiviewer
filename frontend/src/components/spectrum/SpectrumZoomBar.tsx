// Visible affordances for the EDS spectrum's energy zoom. The gestures (drag,
// wheel, double-click) all work without this bar; it exists because none of
// them announce themselves, and because typing an exact energy range is the
// only precise way to frame a specific line.

import { useCommitDraft } from "../../hooks/useCommitDraft";
import { panBy, zoomBy, clampRange, type XRange } from "../../lib/spectrum/zoomRange";

const STEP = 1.6;

/** One edge of the view range. The text is a commit-on-Enter/blur draft that
 *  starts from the shown value (no mount-effect copy, so no empty first frame),
 *  so "1." is never clamped out from under the user mid-keystroke. */
function ZoomEdgeInput({
  index,
  range,
  bounds,
  minSpan,
  onChange,
}: {
  index: 0 | 1;
  range: XRange;
  bounds: XRange;
  minSpan: number;
  onChange: (range: XRange | null) => void;
}) {
  const committed = range[index].toFixed(3);
  const { text, inputProps } = useCommitDraft(committed, (draft) => {
    const n = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(n)) return null;
    const next: XRange = index === 0 ? [n, range[1]] : [range[0], n];
    if (next[0] === next[1]) return null;
    const clamped = clampRange(next, bounds, minSpan);
    // clampRange returns null for a span covering the full bounds: that is the
    // "reset zoom" request, not an invalid edit.
    onChange(clamped);
    return (clamped ?? bounds)[index].toFixed(3);
  });
  return (
    <input
      type="number"
      step={0.05}
      className="fvd-eds-zoom-input"
      value={text}
      aria-label={index === 0 ? "View energy low" : "View energy high"}
      onFocus={inputProps.onFocus}
      onBlur={inputProps.onBlur}
      onKeyDown={inputProps.onKeyDown}
      onChange={(event) => inputProps.onChange(event.target.value)}
    />
  );
}

export default function EdsSpectrumZoomBar({
  range,
  bounds,
  minSpan,
  unit,
  usefulRange,
  onChange,
}: {
  /** Current view, or null for the full spectrum. */
  range: XRange | null;
  /** Full energy extent of the displayed spectrum. */
  bounds: XRange;
  minSpan: number;
  unit: string;
  /** Signal-fitted view, or null when the full axis is already useful. */
  usefulRange?: XRange | null;
  onChange: (range: XRange | null) => void;
}) {
  const [lo, hi] = range ?? bounds;
  const zoomed = range !== null;

  return (
    <div className="fvd-eds-zoombar">
      <span className="k">View</span>
      <ZoomEdgeInput index={0} range={[lo, hi]} bounds={bounds} minSpan={minSpan} onChange={onChange} />
      <ZoomEdgeInput index={1} range={[lo, hi]} bounds={bounds} minSpan={minSpan} onChange={onChange} />
      <span className="k">{unit}</span>
      <div className="fvd-eds-zoom-buttons">
        {usefulRange !== undefined && (
          <button
            type="button"
            className="fvd-btn"
            disabled={usefulRange === null}
            title="Fit the view to occupied signal in the displayed spectrum"
            onClick={() => onChange(usefulRange)}
          >
            Fit signal
          </button>
        )}
        <button
          type="button"
          className="fvd-icon-btn"
          aria-label="Pan left"
          disabled={!zoomed || lo <= bounds[0]}
          onClick={() => onChange(panBy(range, bounds, -0.5, minSpan))}
        >
          ◀
        </button>
        <button
          type="button"
          className="fvd-icon-btn"
          aria-label="Zoom out"
          disabled={!zoomed}
          onClick={() => onChange(zoomBy(range, bounds, STEP, minSpan))}
        >
          −
        </button>
        <button
          type="button"
          className="fvd-icon-btn"
          aria-label="Zoom in"
          onClick={() => onChange(zoomBy(range, bounds, 1 / STEP, minSpan))}
        >
          +
        </button>
        <button
          type="button"
          className="fvd-icon-btn"
          aria-label="Pan right"
          disabled={!zoomed || hi >= bounds[1]}
          onClick={() => onChange(panBy(range, bounds, 0.5, minSpan))}
        >
          ▶
        </button>
        <button
          type="button"
          className="fvd-btn"
          disabled={!zoomed}
          title="Show the complete acquired energy range"
          onClick={() => onChange(null)}
        >
          Reset
        </button>
      </div>
      <span className="fvd-eds-zoom-hint">
        drag zooms · shift+drag sets the window · wheel zooms
      </span>
    </div>
  );
}
