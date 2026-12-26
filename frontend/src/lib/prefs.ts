// Persisted user preferences (checklist N "Preferences window"). One
// localStorage key, "fv_prefs", is the source of truth for DEFAULTS; the
// Zustand store holds live-session values and seeds from here at init.
// loadPrefs() backfills from the older single-purpose keys (fv_theme,
// fv_tools_layout, fv_overlay) so existing users keep their settings.

import { notifyPrefsWritten } from "./prefsEvents";
import { COLORMAP_NAMES } from "./colormaps";
import { trySetItem } from "./safeStorage";
import { SCALE_BAR_FONT_MAX, SCALE_BAR_FONT_MIN } from "./scaleBarFont";

export type ThemeChoice = "dark" | "light" | "system";
/** Swappable accent scheme (Preferences → Appearance → Color scheme). */
export type Accent = "violet" | "teal" | "ocean" | "amber" | "rose";
/** UI density — drives the spacing/row-height/font-size token block. */
export type Density = "compact" | "regular" | "comfy";

export interface Prefs {
  // ── Appearance ──
  theme: ThemeChoice;
  /** Accent ramp; tints selection/active chrome, surfaces stay neutral. */
  accent: Accent;
  /** Chrome density (compact | regular | comfy). */
  density: Density;
  defaultCmap: string;
  /** Default intensity transform for newly opened images. */
  defaultTransform: "linear" | "log" | "equalize";
  /** Open new images inverted (bright↔dark). */
  defaultInvert: boolean;
  /** Percentile auto-contrast window. */
  autoLoPct: number;
  autoHiPct: number;
  /** Auto-window new images that carry no embedded display range. */
  autoContrastOnOpen: boolean;

  // ── Tools & Layout ──
  /** Inspector tools layout: separate cards vs one unified browser. */
  toolsLayout: "cards" | "unified";
  minimap: boolean;
  /** Capture tools (distance, profile, ROI, ...) stay armed after a
   *  completed capture instead of dropping back to the cursor. Off by
   *  default (one-shot). Read at use time via lib/toolArming.ts. */
  keepToolArmed: boolean;
  /** Text labels under the floating-toolbar icons. Off by default; the
   *  buttons' aria-labels are the same either way. */
  showToolbarLabels: boolean;
  /** Pixel-inspector grid dimension, odd. */
  inspectorGrid: number;
  /** Installed desktop app only: closing the window (or installing an
   *  update) while the session holds work not saved as a project asks
   *  Save Project… / Don't save / Cancel first. Off by default: closing
   *  never asks. Read by lib/closeGuard.ts; lib/unsavedWork.ts says what
   *  counts as unsaved. */
  confirmUnsavedClose: boolean;

  // ── Measurement & Overlays ──
  overlayColor: string;
  overlaySize: "XS" | "S" | "M" | "L" | "XL" | "XXL";
  /** Measurement/annotation line thickness in screen px. */
  overlayLineWidth: number;
  overlayEndSymbol: "bar" | "none" | "circle" | "square" | "cross";
  /** ⊥ averaging width (px) for profile captures. */
  profileWidth: number;
  profileReduce: "mean" | "sum";
  /** Freehand (lasso) CLOSE-TIME simplification tolerance (Douglas-Peucker
   *  epsilon), in screen px, converted to image px by the current zoom
   *  before use — see lib/simplifyRing.ts and the finishLasso call site in
   *  components/Stage/useStagePointers.ts. Higher = fewer, coarser
   *  vertices in the STORED ring; lower = more faithful to the traced
   *  outline. This is applied ONCE, when the lasso closes (and again,
   *  on demand, via the "Simplify outline" context-menu action) — capture
   *  itself always runs at a fixed 1-screen-px floor
   *  (regionCapture.ts LASSO_CAPTURE_STEP_PX), independent of this pref.
   *
   *  Renamed from `lassoSimplifyPx` (which meant something different: the
   *  per-step CAPTURE decimation spacing, dropped every drag point closer
   *  than this to the last kept one). That old semantics is gone — a
   *  stored value under the old key is deliberately NOT migrated by
   *  legacyBackfill below, because carrying an old-semantics number
   *  (e.g. a user's 20) straight into this field would apply it as a
   *  destructively coarse close-time epsilon instead of the harmless
   *  capture-spacing it used to be. Ignoring it and falling through to
   *  this field's own default is the intended migration. */
  lassoCloseSimplifyPx: number;
  scaleBarVisible: boolean;
  /** Scale-bar label font size (screen px). */
  scaleBarFontSize: number;

  // ── Export ──
  exportFormat: "png" | "tiff16" | "jpeg" | "svg" | "pdf";
  /** Default export resolution multiplier 1–4. */
  exportScale: number;
  exportScaleBar: boolean;
  exportMeasures: boolean;
  exportColorbar: boolean;
  /** Copy Image (Edit menu / radial ring / stage right-click) bakes the
   *  scale bar + on-screen measurements/annotations into the clipboard
   *  image by default. Governs ONLY the copy path's default — the Export
   *  dialog's own checkboxes always win, on either path. */
  copyIncludesAnnotations: boolean;

  // ── Advanced ──
  colorbarSide: "left" | "right" | "bottom";
  colorbarOnByDefault: boolean;
  fixedZoomW: number;
  fixedZoomH: number;
  /** Default tilt-correction geometry seeded onto newly opened images. */
  tiltGeometry: "cross-section" | "surface";
}

const KEY = "fv_prefs";

export const DEFAULTS: Prefs = {
  theme: "system",
  accent: "violet",
  density: "regular",
  defaultCmap: "gray",
  defaultTransform: "linear",
  defaultInvert: false,
  autoLoPct: 0.5,
  autoHiPct: 99.5,
  autoContrastOnOpen: false,
  toolsLayout: "cards",
  minimap: true,
  keepToolArmed: false,
  showToolbarLabels: false,
  inspectorGrid: 7,
  confirmUnsavedClose: false,
  overlayColor: "#ffffff",
  overlaySize: "L",
  overlayLineWidth: 2.5,
  overlayEndSymbol: "bar",
  profileWidth: 1,
  profileReduce: "mean",
  lassoCloseSimplifyPx: 2,
  scaleBarVisible: true,
  scaleBarFontSize: 40,
  exportFormat: "png",
  exportScale: 1,
  exportScaleBar: true,
  exportMeasures: true,
  exportColorbar: false,
  copyIncludesAnnotations: true,
  colorbarSide: "right",
  colorbarOnByDefault: false,
  fixedZoomW: 256,
  fixedZoomH: 256,
  tiltGeometry: "cross-section",
};

/** Backfill from the older single-purpose keys for fields not yet present
 *  in fv_prefs — zero-loss migration for existing users. */
function legacyBackfill(): Partial<Prefs> {
  const out: Partial<Prefs> = {};
  const t = localStorage.getItem("fv_theme");
  if (t === "dark" || t === "light" || t === "system") out.theme = t;
  const tl = localStorage.getItem("fv_tools_layout");
  if (tl === "unified" || tl === "cards") out.toolsLayout = tl;
  try {
    const ov = JSON.parse(localStorage.getItem("fv_overlay") ?? "null") as {
      color?: string;
      size?: Prefs["overlaySize"];
      lineWidth?: number;
      endSymbol?: Prefs["overlayEndSymbol"];
    } | null;
    if (ov && typeof ov === "object") {
      if (typeof ov.color === "string") out.overlayColor = ov.color;
      if (ov.size && ["XS", "S", "M", "L", "XL", "XXL"].includes(ov.size))
        out.overlaySize = ov.size;
      if (typeof ov.lineWidth === "number" && ov.lineWidth > 0)
        out.overlayLineWidth = ov.lineWidth;
      if (ov.endSymbol) out.overlayEndSymbol = ov.endSymbol;
    }
  } catch {
    /* ignore malformed legacy overlay */
  }
  return out;
}

export function loadPrefs(): Prefs {
  let stored: Partial<Prefs> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
  } catch {
    /* corrupt prefs → defaults */
  }
  // precedence: explicit stored value > legacy key > built-in default
  return sanitizePrefs({ ...legacyBackfill(), ...stored });
}

const ENUMS: { [K in keyof Prefs]?: readonly Prefs[K][] } = {
  theme: ["dark", "light", "system"],
  accent: ["violet", "teal", "ocean", "amber", "rose"],
  density: ["compact", "regular", "comfy"],
  defaultCmap: COLORMAP_NAMES,
  defaultTransform: ["linear", "log", "equalize"],
  toolsLayout: ["cards", "unified"],
  overlaySize: ["XS", "S", "M", "L", "XL", "XXL"],
  overlayEndSymbol: ["bar", "none", "circle", "square", "cross"],
  profileReduce: ["mean", "sum"],
  exportFormat: ["png", "tiff16", "jpeg", "svg", "pdf"],
  colorbarSide: ["left", "right", "bottom"],
  tiltGeometry: ["cross-section", "surface"],
};

const RANGES: { [K in keyof Prefs]?: [number, number] } = {
  autoLoPct: [0, 49.9],
  autoHiPct: [0.1, 100],
  inspectorGrid: [3, 15],
  overlayLineWidth: [0.5, 20],
  profileWidth: [1, 99],
  lassoCloseSimplifyPx: [0.5, 5],
  scaleBarFontSize: [SCALE_BAR_FONT_MIN, SCALE_BAR_FONT_MAX],
  exportScale: [1, 4],
  fixedZoomW: [1, 8192],
  fixedZoomH: [1, 8192],
};

/** Whole-number fields (pixel counts, grid sizes, multipliers). */
const INTEGERS = new Set<keyof Prefs>([
  "inspectorGrid", "profileWidth", "scaleBarFontSize", "exportScale",
  "fixedZoomW", "fixedZoomH",
]);

/** Coerce a possibly stale/corrupt stored blob into a valid Prefs: wrong
 *  types, unknown enum values (e.g. a colormap this build doesn't ship)
 *  and out-of-range numbers fall back to the default / nearest bound, so
 *  a bad stored value can never take the app down on the next launch. */
export function sanitizePrefs(raw: Partial<Prefs>): Prefs {
  const out = { ...DEFAULTS } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
    const v = (raw as Record<string, unknown>)[k];
    const d = DEFAULTS[k];
    if (v === undefined || typeof v !== typeof d) continue;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) continue;
      const r = RANGES[k];
      let n = INTEGERS.has(k) ? Math.round(v) : v;
      if (r) n = Math.min(r[1], Math.max(r[0], n));
      // the pixel-inspector grid is centred on the cursor: odd N only
      if (k === "inspectorGrid") n = Math.min(r ? r[1] : n, n | 1);
      out[k] = n;
      continue;
    }
    const allowed = ENUMS[k] as readonly unknown[] | undefined;
    if (allowed && !allowed.includes(v)) continue;
    out[k] = v;
  }
  const p = out as unknown as Prefs;
  if (p.autoHiPct <= p.autoLoPct) {
    p.autoLoPct = DEFAULTS.autoLoPct;
    p.autoHiPct = DEFAULTS.autoHiPct;
  }
  return p;
}

export function savePrefs(p: Prefs): void {
  trySetItem(KEY, JSON.stringify(p));
  notifyPrefsWritten();
}
