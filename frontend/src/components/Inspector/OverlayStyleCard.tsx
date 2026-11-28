// Overlay font/line/colour/end-symbol card, split out of MeasurePanel.

import { useViewer } from "../../store/viewer";
import Card from "./Card";
import { END_SYMBOLS, LINE_WIDTHS, SIZES, SWATCHES } from "./measurePanelUtils";

export default function OverlayStyleCard() {
  const overlay = useViewer((s) => s.overlay);
  const setOverlay = useViewer((s) => s.setOverlay);
  return (
    <Card title="Overlay style" defaultOpen={false}>
      <div className="fvd-slider-row">
        <span className="k">Size</span>
        <div className="fvd-seg">
          {SIZES.map((sz) => (
            <button
              key={sz}
              className={`fvd-seg-btn${overlay.size === sz ? " active" : ""}`}
              onClick={() => setOverlay({ size: sz })}
              title={`Set overlay label size to ${sz}`}
            >
              {sz}
            </button>
          ))}
        </div>
      </div>
      <div className="fvd-slider-row">
        <span className="k">Line width</span>
        <div className="fvd-seg">
          {LINE_WIDTHS.map((w) => (
            <button
              key={w}
              className={`fvd-seg-btn${(overlay.lineWidth ?? 2.5) === w ? " active" : ""}`}
              onClick={() => setOverlay({ lineWidth: w })}
              title={`Set overlay line width to ${w} px`}
            >
              {w}
            </button>
          ))}
        </div>
      </div>
      <div className="fvd-slider-row">
        <span className="k">Color</span>
        <div className="fvd-swatches">
          {SWATCHES.map((c) => (
            <button
              key={c}
              className={`fvd-swatch${overlay.color === c ? " active" : ""}`}
              style={{ background: c }}
              onClick={() => setOverlay({ color: c })}
              title="Use this overlay colour"
            />
          ))}
        </div>
      </div>
      <div className="fvd-slider-row">
        <span className="k">End symbol</span>
        <div className="fvd-seg">
          {END_SYMBOLS.map(({ sym, label }) => (
            <button
              key={sym}
              className={`fvd-seg-btn${(overlay.endSymbol ?? "bar") === sym ? " active" : ""}`}
              title={sym}
              onClick={() => setOverlay({ endSymbol: sym })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}
