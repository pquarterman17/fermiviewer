// Measure + Overlay-style cards (handoff §4): measurement list mirroring
// the stage labels, ROI stats, and the persisted overlay font/colour.

import { Fragment, useMemo, useState } from "react";

import {
  measureBoxProfile,
  measurePolyline,
  measureProfile,
  type ProfileReduce,
} from "../../lib/api";
import { useLatestRequest } from "../../hooks/useLatestRequest";
import { computeMeasureStats } from "../../lib/measureStats";
import { fuzzy } from "../../lib/fuzzy";
import { beginProfileRequest } from "../../lib/profileRequest";
import { refreshPersistedResults } from "../../lib/persistedResultActions";
import { MEASURE_GROUPS, MEASURE_TOOLS, measureToolTitle } from "../../lib/measureTools";
import {
  boxProfileToCsv,
  csvBaseName,
  downloadCsv,
} from "../../lib/profileCsv";
import { useStageInfo } from "../../store/stage";
import { useViewer, type Measure } from "../../store/viewer";
import Card from "./Card";
import {
  KIND_GLYPH,
  measureRowValue,
  NO_MEASURES,
  showLog,
  showRoiHistogram,
  showStats,
} from "./measurePanelUtils";
import NumField from "./NumField";
import OverlayStyleCard from "./OverlayStyleCard";
import TiltCorrectionCard from "./TiltCorrectionCard";
import { useCollapsedGroups } from "./useCollapsedGroups";

/** `toolList` false (Unified layout): ToolsBrowser arms the tools; the
 *  profile options, measurements, overlay style + tilt still render here. */
export default function MeasurePanel({ toolList = true }: { toolList?: boolean }) {
  const activeId = useViewer((s) => s.activeId);
  const meta = useViewer((s) =>
    s.activeId ? (s.images[s.activeId] ?? null) : null,
  );
  const measures = useViewer((s) =>
    s.activeId ? (s.measures[s.activeId] ?? NO_MEASURES) : NO_MEASURES,
  );
  const selected = useViewer((s) => s.selectedMeasure);
  const setSelected = useViewer((s) => s.setSelectedMeasure);
  const removeMeasure = useViewer((s) => s.removeMeasure);
  const roiStats = useViewer((s) => s.roiStats);
  const overlay = useViewer((s) => s.overlay);
  const setProfile = useStageInfo((s) => s.setProfile);
  // Latest click wins, and a change of active image drops what is in flight.
  const profileReq = useLatestRequest(activeId);
  const setStatus = useViewer((s) => s.setStatus);
  const tilt = useViewer((s) =>
    s.activeId ? (s.tilts[s.activeId] ?? null) : null,
  );
  const setTilt = useViewer((s) => s.setTilt);

  /** Aggregate statistics across all measures — pure, recomputed when
   *  measures / roiStats / tilt change.  Stable empty reference when there
   *  are no measures (no ?! inside the selector body per Zustand rule). */
  const aggStats = useMemo(
    () =>
      meta && measures.length > 0
        ? computeMeasureStats({
            measures,
            img: { w: meta.shape[1] ?? 1, h: meta.shape[0] ?? 1 },
            pixelSize: meta.pixel_size ?? null,
            pixelSpacing: meta.pixel_spacing ?? null,
            pixelUnit: meta.pixel_unit ?? "px",
            tilt,
            roiStats,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      measures,
      roiStats,
      tilt,
      meta?.shape,
      meta?.pixel_size,
      meta?.pixel_spacing,
      meta?.pixel_unit,
    ],
  );

  // Hooks stay above the early return below (rules-of-hooks).
  const setMeasureText = useViewer((s) => s.setMeasureText);

  const captureMode = useViewer((s) => s.captureMode);
  const setCaptureMode = useViewer((s) => s.setCaptureMode);
  const profileWidth = useViewer((s) => s.profileWidth);
  const setProfileWidth = useViewer((s) => s.setProfileWidth);
  const profileReduce = useViewer((s) => s.profileReduce);
  const setProfileReduce = useViewer((s) => s.setProfileReduce);
  const [toolQuery, setToolQuery] = useState("");
  const { collapsed, toggle } = useCollapsedGroups("measure");

  if (!activeId || !meta) return null;
  const img = { w: meta.shape[1] ?? 1, h: meta.shape[0] ?? 1 };

  const onSelect = (m: Measure) => {
    setSelected(m.id);
    if (m.kind === "profile") {
      const px = m.pts.map((p) => ({ x: p.x * img.w, y: p.y * img.h }));
      const lease = profileReq.begin();
      const newest = beginProfileRequest(); // shared with the Stage's handle refresh
      measureProfile(activeId, px[0], px[1], m.width ?? 1, tilt, profileReduce)
        .then((r) => {
          if (lease.isCurrent() && newest()) setProfile({ ...r, measureId: m.id });
        })
        .catch((e: Error) => {
          if (lease.isCurrent() && newest()) setStatus(e.message);
        });
    }
  };

  /** Integrate a rectangle ROI along both axes and download one CSV. */
  const onExportBoxCsv = (m: Measure) => {
    if (!activeId || m.pts.length < 2) return;
    const reduce = useViewer.getState().profileReduce;
    const px = m.pts.map((p) => ({ x: p.x * img.w, y: p.y * img.h }));
    measureBoxProfile(activeId, px[0], px[1], reduce)
      .then((b) => {
        const csv = boxProfileToCsv(b, {
          imageName: meta.name,
          pixelUnit: meta.pixel_unit,
          pixelSpacing: meta.pixel_spacing ?? null,
          kind: m.kind,
        });
        downloadCsv(`${csvBaseName(meta.name)}_box-profile.csv`, csv);
        setStatus(`box profile exported (${reduce})`);
      })
      .catch((e: Error) => setStatus(e.message));
  };

  const onSaveProfile = (m: Measure) => {
    const profile = useViewer.getState();
    const px = m.pts.map((p) => ({ x: p.x * img.w, y: p.y * img.h }));
    const request = m.kind === "polyline"
      ? measurePolyline(activeId, px, m.width ?? profile.profileWidth, profile.profileReduce, true)
      : measureProfile(activeId, px[0], px[1], m.width ?? profile.profileWidth, tilt, profile.profileReduce, true);
    request
      .then(() => {
        setStatus("profile saved to Results & Methods");
        void refreshPersistedResults().catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          setStatus(`profile saved · results refresh failed: ${message}`);
        });
      })
      .catch((e: Error) => setStatus(`save profile: ${e.message}`));
  };

  const sel = measures.find((m) => m.id === selected);
  const selStats =
    sel?.kind === "roi" || sel?.kind === "ellipse"
      ? roiStats[sel.id]
      : undefined;
  const selIsAnnotation =
    sel !== undefined &&
    (sel.kind === "text" ||
      sel.kind === "arrow" ||
      sel.kind === "box" ||
      sel.kind === "circle");
  const q = toolQuery.trim();
  const visibleTools = q
    ? MEASURE_TOOLS.filter((t) => fuzzy(q, t.label) !== null)
    : MEASURE_TOOLS;

  const profileOpts = (
    <div className="fvd-profile-opts">
      <span className="fvd-profile-opts-label">Profile options</span>
      <div className="fvd-slider-row">
        <span className="k">Width (px)</span>
        <NumField
          min={1}
          max={99}
          width={52}
          value={profileWidth}
          title="Perpendicular averaging width for profile captures"
          validate={(v) => (v >= 1 && v <= 99 ? null : "Width must be 1–99 px")}
          onCommit={(v) => setProfileWidth(v)}
        />
      </div>
      <div className="fvd-slider-row">
        <span className="k">Reduce</span>
        <div className="fvd-seg">
          {(["mean", "sum"] as ProfileReduce[]).map((r) => (
            <button
              key={r}
              className={`fvd-seg-btn${profileReduce === r ? " active" : ""}`}
              title={
                r === "mean"
                  ? "Average intensity across box width (default)"
                  : "Sum counts across box width — for quantitative integration"
              }
              onClick={() => setProfileReduce(r)}
            >
              {r === "mean" ? "Mean" : "Sum"}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {toolList ? (
        <Card title="Measure" defaultOpen={false}>
          <div className="fvd-cmd-search">
            <span className="ico">⌕</span>
            <input
              value={toolQuery}
              placeholder="Filter measure tools…"
              onChange={(e) => setToolQuery(e.target.value)}
            />
          </div>
          <div className="fvd-cmd-list">
            {MEASURE_GROUPS.map((group) => {
              const tools = visibleTools.filter((t) => t.group === group);
              if (tools.length === 0) return null;
              // a search query forces every group open so matches aren't hidden
              const open = q !== "" || !collapsed.has(group);
              return (
                <Fragment key={group}>
                  <button
                    className="fvd-cmd-group"
                    onClick={() => toggle(group)}
                    title={open ? "Collapse group" : "Expand group"}
                  >
                    <span className="lbl">
                      <span className="chev">{open ? "▾" : "▸"}</span>
                      {group}
                    </span>
                    <span className="count">{tools.length}</span>
                  </button>
                  {open &&
                    tools.map((t) => (
                      <button
                        key={t.kind}
                        className={`fvd-cmd-row${captureMode === t.kind ? " active" : ""}`}
                        onClick={() =>
                          setCaptureMode(captureMode === t.kind ? "none" : t.kind)
                        }
                        title={measureToolTitle(t)}
                      >
                        <span className="glyph">{t.glyph}</span>
                        <span className="label">{t.label}</span>
                        {captureMode === t.kind && <span className="dot" />}
                      </button>
                    ))}
                </Fragment>
              );
            })}
            {visibleTools.length === 0 && (
              <div className="fvd-cmd-empty">No tools match “{q}”.</div>
            )}
          </div>
          {profileOpts}
        </Card>
      ) : (
        <Card title="Profile options" defaultOpen={false}>
          {profileOpts}
        </Card>
      )}
      {measures.length > 0 && (
        <Card title="Measurements" count={measures.length} defaultOpen={false}>
          <div className="fvd-ws-row">
            <button
              className="fvd-btn"
              title="Open the measurement log table (CSV-exportable)"
              onClick={() => showLog(measures, img, meta, roiStats, tilt)}
            >
              Log / CSV
            </button>
            <button
              className="fvd-btn"
              title="Sorted distances + summary statistics"
              onClick={() => showStats(measures, img, meta, tilt)}
            >
              Stats
            </button>
          </div>
          {aggStats && aggStats.groups.length > 0 && (
            <div className="fvd-mstats-summary">
              {aggStats.groups.map((g) => (
                <div key={g.label} className="fvd-mstats-group">
                  <div className="fvd-mstats-header">
                    {g.label}
                    <span className="fvd-mstats-n">N={g.count}</span>
                  </div>
                  <div className="fvd-mstats-row">
                    <span className="k">mean</span>
                    <span className="v">
                      {Number(g.mean.toPrecision(5))} {g.unit}
                    </span>
                  </div>
                  <div className="fvd-mstats-row">
                    <span className="k">± std</span>
                    <span className="v">
                      {Number(g.std.toPrecision(5))} {g.unit}
                    </span>
                  </div>
                  <div className="fvd-mstats-row">
                    <span className="k">min</span>
                    <span className="v">
                      {Number(g.min.toPrecision(5))} {g.unit}
                    </span>
                  </div>
                  <div className="fvd-mstats-row">
                    <span className="k">max</span>
                    <span className="v">
                      {Number(g.max.toPrecision(5))} {g.unit}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
          {measures.map((m, i) => (
            <div
              key={m.id}
              className={`fvd-measure-row${m.id === selected ? " selected" : ""}`}
              onClick={() => onSelect(m)}
            >
              <span className="glyph">{KIND_GLYPH[m.kind]}</span>
              <span className="name">
                {m.kind} {i + 1}
              </span>
              <span className="val">{measureRowValue(m, img, meta, roiStats, tilt)}</span>
              <button
                className="fvd-icon-btn"
                title="Delete  Del"
                onClick={(e) => {
                  e.stopPropagation();
                  removeMeasure(activeId, m.id);
                }}
              >
                ✕
              </button>
            </div>
          ))}
          {sel && (
            <div className="fvd-slider-row">
              <span className="k">Item color</span>
              <input
                type="color"
                value={sel.color ?? overlay.color}
                style={{ width: 28, height: 20, padding: 0, border: "none" }}
                onChange={(e) =>
                  useViewer.getState().setMeasureStyle(activeId, sel.id, {
                    color: e.target.value,
                  })
                }
              />
              {sel.color && (
                <button
                  className="fvd-btn"
                  onClick={() =>
                    useViewer.getState().setMeasureStyle(activeId, sel.id, {
                      color: undefined,
                    })
                  }
                  title="Clear this item's colour override (use overlay default)"
                >
                  Reset
                </button>
              )}
            </div>
          )}
          {sel && (sel.kind === "profile" || sel.kind === "polyline") && (
            <div className="fvd-ws-row">
              <button className="fvd-btn" onClick={() => onSaveProfile(sel)} title="Keep this profile, geometry and settings in Results & Methods">
                Save result
              </button>
            </div>
          )}
          {selIsAnnotation && sel && (
            <div className="fvd-slider-row">
              <span className="k">Text</span>
              <input
                style={{ flex: 1 }}
                value={sel.text ?? ""}
                placeholder="caption…"
                onChange={(e) =>
                  setMeasureText(activeId, sel.id, e.target.value)
                }
              />
            </div>
          )}
          {selStats && sel && (
            <div className="fvd-ws-row">
              <button
                className="fvd-btn"
                title="Binned intensity histogram of this ROI (CSV-able)"
                onClick={() => showRoiHistogram(sel, img)}
              >
                ROI histogram
              </button>
              {sel.kind === "roi" && (
                <button
                  className="fvd-btn"
                  title={`Integrate this box along both axes → CSV (uses the Reduce mode: ${profileReduce})`}
                  onClick={() => onExportBoxCsv(sel)}
                >
                  Box profile CSV
                </button>
              )}
            </div>
          )}
          {selStats && (
            // PR #159 critical-review fix 4: roi/ellipse no longer offer
            // the Units menu (measureGlyphs.tsx's stage label for these
            // kinds only ever shows μ/σ and never reads displayUnit
            // either — see UNIT_DISPLAY_KINDS, store/viewerTypes.ts), so
            // this area row goes back to plain image-default rendering —
            // no override to apply, no menu that could have set one.
            <div className="fvd-roi-stats">
              {(
                [
                  ["mean", selStats.mean],
                  ["std", selStats.std],
                  ["min", selStats.min],
                  ["max", selStats.max],
                  ["area", selStats.area],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="fvd-meta-row">
                  <span className="k">{k === "area" ? `area (${selStats.unit}²)` : k}</span>
                  <span className="v">{Number(v.toPrecision(5))}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <OverlayStyleCard />

      <TiltCorrectionCard activeId={activeId} tilt={tilt} setTilt={setTilt} />
    </>
  );
}
