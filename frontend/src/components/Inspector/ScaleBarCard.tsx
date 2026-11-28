// Scale Bar inspector card (item #33): typed length + unit dropdown
// (Å / nm / µm — user request 2026-06-09, replacing preset boxes),
// thickness, font size (default from Preferences), position reset.
// Audit #10 additions: bar/label colour picker, unit-override dropdown,
// discrete 4-corner snap picker (free drag is preserved).
// Shown in the Image tab when the active image is calibrated (pixel_size != null).

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

import { unitToNm } from "../../lib/geometry";
import { loadPrefs } from "../../lib/prefs";
import { SCALE_BAR_FONT_MAX } from "../../lib/scaleBarFont";
import { useViewer } from "../../store/viewer";
import Card from "./Card";

const UNITS = ["Å", "nm", "µm"] as const;
type Unit = (typeof UNITS)[number];

/** Pick the display unit that puts the value in a readable range. */
function niceUnitFor(lengthNm: number): Unit {
  if (lengthNm < 1) return "Å";
  if (lengthNm >= 1000) return "µm";
  return "nm";
}

// The four canonical corners (normalised x, y).  x=0.02 → left margin,
// x=0.75 → right margin; y=0.06 → top margin, y=0.92 → bottom margin.
// Mirrors MATLAB snapScaleBarPos.m which snaps to 4 edges.
const CORNERS: { label: string; x: number; y: number }[] = [
  { label: "TL", x: 0.02, y: 0.06 },
  { label: "TR", x: 0.75, y: 0.06 },
  { label: "BL", x: 0.02, y: 0.92 },
  { label: "BR", x: 0.75, y: 0.92 },
];

const BAR_COLORS = [
  { label: "White", value: "#ffffff" },
  { label: "Yellow", value: "#fbbf24" },
  { label: "Cyan", value: "#22d3ee" },
  { label: "Black", value: "#000000" },
] as const;

const UNIT_OVERRIDE_OPTIONS = ["auto", "Å", "nm", "µm"] as const;

export default function ScaleBarCard() {
  const activeId = useViewer((s) => s.activeId);
  const meta = useViewer((s) =>
    s.activeId ? (s.images[s.activeId] ?? null) : null,
  );
  const sbState = useViewer((s) =>
    s.activeId ? s.scaleBars[s.activeId] : undefined,
  );
  const scaleBarVisible = useViewer((s) => s.scaleBarVisible);
  const toggleScaleBar = useViewer((s) => s.toggleScaleBar);
  const setScaleBar = useViewer((s) => s.setScaleBar);

  const current = sbState?.lengthPhys ?? null;
  const pixelUnit = meta?.pixel_unit ?? "";
  const imgFactor = unitToNm(pixelUnit); // null → not length-calibrated

  const [valStr, setValStr] = useState("");
  const [selUnit, setSelUnit] = useState<Unit>("nm");
  // why the typed length was refused (≤ 0, not a number, wider than the
  // image) — shown under the field instead of silently ignoring it
  const [lengthErr, setLengthErr] = useState<string | null>(null);
  // the length this card itself just stored: its echo must not re-seed
  // (and re-unit) the field the user is still typing in
  const appliedRef = useRef<number | null>(null);

  // the field holds typed text not yet written (written on Enter / blur)
  const dirty = useRef(false);

  // Re-seed the input when the image or its stored length changes:
  // auto → empty box; custom → value converted into a readable unit.
  // (A keyed re-seed, not a value mirror: it stays an effect.)
  const reseed = () => {
    dirty.current = false;
    setLengthErr(null);
    if (current == null || imgFactor == null) {
      setValStr("");
      if (imgFactor != null) {
        setSelUnit(niceUnitFor(100 * imgFactor)); // sensible default
      }
      return;
    }
    const nm = current * imgFactor;
    const u = niceUnitFor(nm);
    setSelUnit(u);
    setValStr(String(Number((nm / unitToNm(u)!).toPrecision(6))));
  };
  useEffect(() => {
    if (current != null && current === appliedRef.current) return;
    reseed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, current, imgFactor]);

  // Typed-but-unwritten length text is committed if the card unmounts (a
  // removed input fires no blur). The closure is refreshed each render so it
  // sees the latest text, unit and image.
  const commitOnUnmount = useRef<(() => void) | null>(null);
  useEffect(() => () => commitOnUnmount.current?.(), []);

  // Only show when the active image has pixel calibration
  if (!activeId || !meta || meta.pixel_size == null) return null;

  const thickness = sbState?.thickness ?? null;
  const fontSize = sbState?.fontSize ?? null;
  // the stage falls back to the Preferences size when unset — match it
  const autoFont = loadPrefs().scaleBarFontSize;
  const color = sbState?.color ?? null; // null = default white
  const unitOverride = sbState?.unitOverride ?? null; // null = auto

  // a bar can't usefully be longer than the image's field of view
  const fov = (meta.shape[1] ?? meta.shape[0]) * meta.pixel_size;
  /** Why a typed length (already in image calibration units) is refused, or
   *  null. Empty is not an error: it means "auto" (see store). */
  const lengthProblem = (str: string, phys: number): string | null => {
    if (str.trim() === "") return null;
    if (!Number.isFinite(phys) || phys <= 0) {
      return "Length must be a number greater than 0";
    }
    if (phys > fov) {
      return `Length must be at most the image width (${Number(fov.toPrecision(4))} ${pixelUnit})`;
    }
    return null;
  };

  /** Store a typed length, or explain why not. */
  const store = (str: string, phys: number) => {
    const problem = lengthProblem(str, phys);
    setLengthErr(problem);
    if (problem) return;
    if (str.trim() === "") {
      // an empty box reads "auto" (placeholder, and how auto is seeded), so
      // committing it must mean auto rather than leave a hidden custom length
      if (current != null) setScaleBar(activeId, { lengthPhys: null });
      return;
    }
    appliedRef.current = phys;
    setScaleBar(activeId, { lengthPhys: phys });
  };

  const physOf = (str: string, u: Unit) =>
    imgFactor == null ? Number(str) : (Number(str) * unitToNm(u)!) / imgFactor;

  const apply = (str: string, u: Unit) => {
    if (imgFactor == null) return;
    // typed value in u → image calibration units
    store(str, physOf(str, u));
  };

  // Typing only validates (the message shows live); the write happens once,
  // on Enter or on blur of edited text. Esc on edited text reverts it.
  const lengthInput = {
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      dirty.current = true;
      setValStr(e.target.value);
      setLengthErr(lengthProblem(e.target.value, physOf(e.target.value, selUnit)));
    },
    onBlur: () => {
      if (!dirty.current) return;
      dirty.current = false;
      store(valStr, physOf(valStr, selUnit));
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        if (!dirty.current) return;
        dirty.current = false;
        store(valStr, physOf(valStr, selUnit));
      } else if (e.key === "Escape" && dirty.current) {
        e.stopPropagation();
        reseed();
      }
    },
  };

  commitOnUnmount.current = () => {
    if (!dirty.current) return;
    dirty.current = false;
    store(valStr, physOf(valStr, selUnit));
  };

  const reset = () => {
    setScaleBar(activeId, {
      x: 0.02,
      y: 0.92,
      lengthPhys: null,
      thickness: null,
      fontSize: null,
      color: null,
      unitOverride: null,
    });
  };

  return (
    <Card title="Scale Bar" defaultOpen={false}>
      <div className="fvd-meta-row">
        <span className="k">Visible</span>
        <label className="fvd-toggle-label">
          <input
            type="checkbox"
            checked={scaleBarVisible}
            onChange={toggleScaleBar}
          />
        </label>
      </div>

      <div className="fvd-meta-row">
        <span className="k">Length</span>
        {imgFactor != null ? (
          <div className="fvd-sb-spin">
            <input
              type="number"
              min={0}
              step="any"
              style={{ width: 72 }}
              placeholder="auto"
              value={valStr}
              {...lengthInput}
            />
            <select
              value={selUnit}
              onChange={(e) => {
                const u = e.target.value as Unit;
                setSelUnit(u);
                dirty.current = false;
                apply(valStr, u);
              }}
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button
              className={`fvd-seg-btn${current == null ? " active" : ""}`}
              title="Nice-number length chosen from the current zoom"
              onClick={() => {
                setValStr("");
                setLengthErr(null);
                setScaleBar(activeId, { lengthPhys: null });
              }}
            >
              Auto
            </button>
          </div>
        ) : (
          // non-length calibrations (e.g. 1/nm diffraction): plain
          // input in the image's own units, no conversion dropdown
          <div className="fvd-sb-spin">
            <input
              type="number"
              min={0}
              step="any"
              style={{ width: 72 }}
              placeholder="auto"
              value={valStr}
              {...lengthInput}
            />
            <span className="k">{pixelUnit}</span>
            <button
              className={`fvd-seg-btn${current == null ? " active" : ""}`}
              title="Auto-pick a scale-bar length from the current zoom"
              onClick={() => {
                setValStr("");
                setLengthErr(null);
                setScaleBar(activeId, { lengthPhys: null });
              }}
            >
              Auto
            </button>
          </div>
        )}
      </div>

      {lengthErr && (
        <div className="fvd-callout warn" role="alert">
          {lengthErr}
        </div>
      )}

      {/* Unit override dropdown (audit #10) */}
      <div className="fvd-meta-row">
        <span className="k">Label unit</span>
        <select
          value={unitOverride ?? "auto"}
          onChange={(e) => {
            const v = e.target.value;
            setScaleBar(activeId, { unitOverride: v === "auto" ? null : v });
          }}
        >
          {UNIT_OVERRIDE_OPTIONS.map((u) => (
            <option key={u} value={u}>
              {u === "auto" ? "auto (from calibration)" : u}
            </option>
          ))}
        </select>
      </div>

      <div className="fvd-meta-row">
        <span className="k">Thickness</span>
        <div className="fvd-sb-spin">
          <button
            className="fvd-icon-btn"
            title="Thinner scale bar (−1 px)"
            onClick={() =>
              setScaleBar(activeId, {
                thickness: Math.max(1, (thickness ?? 3) - 1),
              })
            }
          >
            −
          </button>
          <span>{thickness ?? "auto"}</span>
          <button
            className="fvd-icon-btn"
            title="Thicker scale bar (+1 px)"
            onClick={() =>
              setScaleBar(activeId, { thickness: (thickness ?? 3) + 1 })
            }
          >
            +
          </button>
          {thickness != null && (
            <button
              className="fvd-icon-btn"
              title="Reset to auto"
              onClick={() => setScaleBar(activeId, { thickness: null })}
            >
              ↺
            </button>
          )}
        </div>
      </div>

      <div className="fvd-meta-row">
        <span className="k">Font size</span>
        <div className="fvd-sb-spin">
          <button
            className="fvd-icon-btn"
            title="Smaller label font (−1 px)"
            onClick={() =>
              setScaleBar(activeId, {
                fontSize: Math.max(8, (fontSize ?? autoFont) - 1),
              })
            }
          >
            −
          </button>
          <span>{fontSize ?? `auto (${autoFont})`}</span>
          <button
            className="fvd-icon-btn"
            title="Larger label font (+1 px)"
            onClick={() =>
              setScaleBar(activeId, {
                fontSize: Math.min(SCALE_BAR_FONT_MAX, (fontSize ?? autoFont) + 1),
              })
            }
          >
            +
          </button>
          {fontSize != null && (
            <button
              className="fvd-icon-btn"
              title="Reset to auto"
              onClick={() => setScaleBar(activeId, { fontSize: null })}
            >
              ↺
            </button>
          )}
        </div>
      </div>

      {/* Bar/label colour picker (audit #10) */}
      <div className="fvd-meta-row">
        <span className="k">Color</span>
        <div className="fvd-sb-spin">
          {BAR_COLORS.map(({ label, value }) => (
            <button
              key={value}
              className={`fvd-swatch${(color ?? "#ffffff") === value ? " active" : ""}`}
              style={{ background: value, border: "1px solid var(--border)" }}
              title={label}
              onClick={() => setScaleBar(activeId, { color: value })}
            />
          ))}
          {/* freeform hex input */}
          <input
            type="color"
            value={color ?? "#ffffff"}
            style={{
              width: 28,
              height: 22,
              padding: 0,
              border: "none",
              cursor: "pointer",
            }}
            title="Custom color"
            onChange={(e) => setScaleBar(activeId, { color: e.target.value })}
          />
          {color != null && color !== "#ffffff" && (
            <button
              className="fvd-icon-btn"
              title="Reset to white"
              onClick={() => setScaleBar(activeId, { color: null })}
            >
              ↺
            </button>
          )}
        </div>
      </div>

      {/* 4-corner snap picker (audit #10) — keep free drag too */}
      <div className="fvd-meta-row">
        <span className="k">Corner</span>
        <div className="fvd-seg">
          {CORNERS.map(({ label, x, y }) => {
            const active =
              sbState != null &&
              Math.abs((sbState.x ?? 0) - x) < 0.01 &&
              Math.abs((sbState.y ?? 0) - y) < 0.01;
            return (
              <button
                key={label}
                className={`fvd-seg-btn${active ? " active" : ""}`}
                title={`Snap to ${label === "TL" ? "top-left" : label === "TR" ? "top-right" : label === "BL" ? "bottom-left" : "bottom-right"}`}
                onClick={() => setScaleBar(activeId, { x, y })}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="fvd-meta-row">
        <span className="k">Position</span>
        <button
          className="fvd-seg-btn"
          title="Reset scale bar to defaults (position, size, colour, length)"
          onClick={reset}
        >
          Reset
        </button>
      </div>
    </Card>
  );
}
