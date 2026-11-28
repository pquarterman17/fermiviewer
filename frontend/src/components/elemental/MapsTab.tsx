// The Maps workflow: identify → confirm → colour-coded maps.
//
// Opening a cube identifies its elements and shows them as a checkable list.
// Ticking elements produces a montage of single-element maps plus a combined
// overlay with a colour legend, and one button exports the assembled figure.
// This is the path the workspace is built around; Explore remains for tuning
// a single window by hand.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  edsAutoAssign,
  edsLineEnergy,
  fetchData16,
  fetchSpectrum,
  type Spectrum,
} from "../../lib/api";
import type { CompositeRaster } from "../../lib/composite";
import type { EdsMapBackground } from "../../lib/eds/background";
import { integrateWindow } from "../../lib/eds/integrate";
import { exportElementalFigure } from "../../lib/elemental/figureExport";
import { tileKey } from "../../lib/elemental/mapTile";
import {
  compositeName,
  saveCompositeToLibrary,
} from "../../lib/elemental/saveComposite";
import type { LegendValue } from "../../lib/elemental/mapLegend";
import {
  identifyElementCandidates,
  measureElement,
  type IdentifiedElement,
  type RejectedElement,
} from "../../lib/elemental/identify";
import {
  buildRows,
  seedEdsSpeciesFrom,
  visibleSpecies,
  type SpeciesRow,
} from "../../lib/elemental/speciesRows";
import { edsSpecies } from "../../lib/spectrum/species";
import { speciesOf, useSpecies } from "../../store/species";
import { normalizeEdsSpectrum } from "../../lib/edsSpectrumDisplay";
import { useViewer } from "../../store/viewer";
import ElementList, { type LiveNet } from "./ElementList";
import MapMontage from "./MapMontage";
import MapOverlay from "./MapOverlay";
import { useEdsElementMaps } from "./useElementMaps";

type View = "both" | "montage" | "overlay";

export default function EdsMapsTab({
  bg,
  e0Kev,
  quantBySymbol,
  onFocusElement,
  onHoverElement,
}: {
  bg: EdsMapBackground;
  e0Kev: number;
  quantBySymbol?: Record<string, number>;
  /** Frame this species' window on the Explore spectrum. */
  onFocusElement?: (row: SpeciesRow) => void;
  onHoverElement?: (symbol: string | null) => void;
}) {
  const activeId = useViewer((s) => s.activeId);
  const images = useViewer((s) => s.images);
  const setStatus = useViewer((s) => s.setStatus);
  const ingest = useViewer((s) => s.ingest);
  const byImage = useSpecies((s) => s.byImage);
  const setSpecies = useSpecies((s) => s.setSpecies);
  const addSpecies = useSpecies((s) => s.addSpecies);
  const removeSpecies = useSpecies((s) => s.removeSpecies);
  const setVisible = useSpecies((s) => s.setVisible);
  const setAllVisible = useSpecies((s) => s.setAllVisible);
  const selectedByImage = useSpecies((s) => s.selectedByImage);
  const selectSpecies = useSpecies((s) => s.selectSpecies);
  const species = speciesOf(byImage, activeId);
  const selectedId = activeId ? (selectedByImage[activeId] ?? null) : null;

  // EVIDENCE ONLY. What the user decided lives in the species store, keyed by
  // image, so it survives switching cubes and a re-identification.
  const [evidence, setEvidence] = useState<IdentifiedElement[]>([]);
  const [rejected, setRejected] = useState<RejectedElement[]>([]);
  const [idBusy, setIdBusy] = useState(false);
  const [view, setView] = useState<View>("both");
  const [gains, setGains] = useState<Record<string, number>>({});
  const [legendValue, setLegendValue] = useState<LegendValue>("net");
  const [surveyId, setSurveyId] = useState<string | null>(null);
  const [survey, setSurvey] = useState<CompositeRaster | null>(null);
  const sumSpectrum = useRef<Spectrum | null>(null);
  // sumSpectrum lives in a ref so identify()'s synchronous
  // "already fetched?" check doesn't wait a render — but a memo can't depend
  // on a ref's contents, so this counter is bumped every time the ref
  // changes and stands in for it in dependency arrays below.
  const [spectrumVersion, setSpectrumVersion] = useState(0);
  const overlayCanvas = useRef<HTMLCanvasElement | null>(null);

  const stillOpen = useCallback(
    (id: string | null): id is string =>
      !!id && !!useViewer.getState().images[id],
    [],
  );
  const report = useCallback(
    (id: string | null, message: string) => {
      if (stillOpen(id)) setStatus(message);
    },
    [setStatus, stillOpen],
  );

  const meta = activeId ? images[activeId] : null;
  const cubeShape = meta?.shape;

  /** Identify from the whole-cube spectrum; the cube's own sum is the only
   *  spectrum with enough counts to judge a trace element against noise. */
  const identify = useCallback(async () => {
    const id = activeId;
    if (!id) return;
    setIdBusy(true);
    try {
      const [auto, raw] = await Promise.all([
        edsAutoAssign(id),
        sumSpectrum.current
          ? Promise.resolve(sumSpectrum.current)
          : fetchSpectrum(id),
      ]);
      if (!stillOpen(id)) return;
      sumSpectrum.current = raw;
      setSpectrumVersion((v) => v + 1);
      const spectrum = normalizeEdsSpectrum(raw);
      const result = identifyElementCandidates(auto, spectrum, { background: bg, e0Kev });
      const found = result.elements;
      setRejected(result.rejected);
      // Re-ID refreshes both automatic and retained manual evidence. Manual
      // species remain the user's decision, but their confidence must follow
      // the current spectrum/background/E0 rather than a stale measurement.
      setEvidence((previous) => {
        const currentSpecies = speciesOf(useSpecies.getState().byImage, id);
        const manual = previous.flatMap((item) => {
          if (item.source !== "manual") return [];
          const retained = currentSpecies.find(
            (sp) => sp.symbol === item.symbol && sp.transition === item.transition,
          );
          if (!retained) return [];
          return [
            measureElement(
              retained.symbol,
              retained.transition,
              retained.energy,
              spectrum,
              found,
              { background: bg, e0Kev },
            ) ?? item,
          ];
        });
        const manualKeys = new Set(manual.map((item) => `${item.symbol}|${item.transition}`));
        return [...found.filter((item) => !manualKeys.has(`${item.symbol}|${item.transition}`)), ...manual];
      });
      // Seed only when this image has no species yet. On a return visit, or a
      // re-ID, the user's decisions win and only the measured numbers refresh.
      const seeded = seedEdsSpeciesFrom(found, speciesOf(useSpecies.getState().byImage, id));
      if (seeded) setSpecies(id, seeded);
      const current = seeded ?? speciesOf(useSpecies.getState().byImage, id);
      const shown = current.filter((sp) => sp.visible).length;
      const recommended = found.filter((item) => item.recommended).length;
      const possible = found.length - recommended;
      report(
        id,
        found.length === 0
          ? `EDS: no recommended elements; ${result.rejected.length} rejected match${result.rejected.length === 1 ? "" : "es"}`
          : `EDS: ${recommended} recommended, ${possible} possible, ${shown} showing`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      report(id, `EDS identify: ${message}`);
    } finally {
      setIdBusy(false);
    }
  }, [activeId, bg, e0Kev, report, setSpecies, stillOpen]);

  // Auto-ID when a cube becomes active: the user should never face a blank
  // element box on a dataset whose elements are sitting in its own spectrum.
  useEffect(() => {
    sumSpectrum.current = null;
    setSpectrumVersion((v) => v + 1);
    setEvidence([]);
    setRejected([]);
    setGains({});
    setSurveyId(null);
    setSurvey(null);
    if (activeId) void identify();
    // identify() changes identity with bg/e0Kev; re-running on those would
    // re-identify mid-session and discard the user's ticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const rows = useMemo(() => buildRows(species, evidence), [species, evidence]);
  const shownSpecies = useMemo(() => visibleSpecies(rows), [rows]);

  // The spectrum a row's live net is measured against — read through the
  // version counter rather than the ref directly, so this recomputes exactly
  // when the ref's contents change and not on every unrelated re-render.
  const normalizedSpectrum = useMemo(
    () => (sumSpectrum.current ? normalizeEdsSpectrum(sumSpectrum.current) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spectrumVersion],
  );

  /** Live net ± σ per row, from the sum spectrum and each species' CURRENT
   *  window — unlike `evidence.net`, frozen at the last identify() pass,
   *  this tracks a window the user just dragged without waiting for a
   *  re-ID. Quantified at% still wins in the display (ElementList), and a
   *  row with no channels in its window (or no spectrum yet) is simply
   *  absent here, which ElementList reads as "nothing live to show". */
  const liveNetById = useMemo(() => {
    if (!normalizedSpectrum) return {};
    const out: Record<string, LiveNet | undefined> = {};
    for (const row of rows) {
      const { lo, hi } = row.species.windows.signal;
      const integration = integrateWindow(normalizedSpectrum, lo, hi, bg, { e0Kev });
      if (integration) {
        out[row.species.id] = { net: integration.net, sigma: integration.sigma };
      }
    }
    return out;
  }, [normalizedSpectrum, rows, bg, e0Kev]);

  const { tiles, mapsBusy } = useEdsElementMaps({
    imageId: activeId,
    species: shownSpecies,
    bg,
    e0Kev,
    isOpen: stillOpen,
    onStatus: report,
  });

  // Any 2-D library image matching the cube's spatial footprint can sit under
  // the overlay — a HAADF survey loaded alongside, or a derived map.
  const surveyOptions = useMemo(() => {
    if (!cubeShape) return [];
    const [h, w] = cubeShape;
    return Object.values(images)
      .filter(
        (image) =>
          image.id !== activeId &&
          image.kind !== "spectrum_image" &&
          image.shape?.[0] === h &&
          image.shape?.[1] === w,
      )
      .map((image) => ({ id: image.id, name: image.name ?? image.id }));
  }, [activeId, cubeShape, images]);

  useEffect(() => {
    if (!surveyId) {
      setSurvey(null);
      return;
    }
    let stale = false;
    fetchData16(surveyId)
      .then((raster) => {
        if (!stale) setSurvey(raster);
      })
      .catch((error: Error) => report(activeId, `EDS underlay: ${error.message}`));
    return () => {
      stale = true;
    };
  }, [activeId, report, surveyId]);

  /** Picking an element in the table toggles it: already on the list → remove,
   *  otherwise measure it against the spectrum and add it. Matches what the
   *  multi-select picker looks like it does. */
  const addElement = (symbol: string) => {
    const id = activeId;
    if (!id) return;
    const existing = species.find((sp) => sp.symbol === symbol);
    if (existing) {
      removeSpecies(id, existing.id);
      return;
    }
    const spectrum = sumSpectrum.current;
    if (!spectrum) return;
    edsLineEnergy(symbol)
      .then(({ energy_kev, line }) => {
        if (!stillOpen(id)) return;
        addSpecies(id, edsSpecies(symbol, line, energy_kev));
        // Measure it too, so the new row shows net and confidence like the
        // identified ones rather than a blank strength bar.
        const measured = measureElement(
          symbol, line, energy_kev,
          normalizeEdsSpectrum(spectrum), evidence,
          { background: bg, e0Kev },
        );
        if (measured) setEvidence((prev) => [...prev, measured]);
      })
      .catch((error: Error) => report(id, `EDS add: ${error.message}`));
  };

  const saveComposite = () => {
    const id = activeId;
    if (!id) return;
    saveCompositeToLibrary({
      canvas: overlayCanvas.current,
      parentId: id,
      name: compositeName(
        tiles.map((t) => t.symbol),
        meta?.name,
      ),
      recipe: {
        modality: "eds",
        channels: tiles.map((t) => ({
          symbol: t.symbol,
          line: t.line,
          gain: gains[tileKey(t)] ?? 1,
        })),
        legend: legendValue,
        survey: surveyId,
      },
    })
      .then((saved) => {
        if (!saved) {
          report(id, "EDS: no composite to save yet");
          return;
        }
        ingest([saved]);
        report(id, `EDS: "${saved.name}" added to the library`);
      })
      .catch((error: Error) => report(id, `EDS composite: ${error.message}`));
  };

  const exportFigure = () => {
    const id = activeId;
    void exportElementalFigure({
      tiles,
      overlayCanvas: view === "montage" ? null : overlayCanvas.current,
      title: meta?.name ?? "Elemental maps",
      filename: "eds-element-maps.png",
      legendValue,
      quantBySymbol,
      pixelSize: meta?.pixel_size,
      pixelUnit: meta?.pixel_unit,
    }).then((ok) =>
      report(
        id,
        ok
          ? `EDS: exported figure with ${tiles.length} maps`
          : "EDS: nothing to export yet",
      ),
    );
  };

  return (
    <div className="fvd-eds-maps">
      <ElementList
        rows={rows}
        groupCandidates
        rejectedCandidates={rejected}
        busy={idBusy}
        quantBySymbol={quantBySymbol}
        liveNetById={liveNetById}
        selectedId={selectedId}
        onToggle={(speciesId, visible) =>
          activeId && setVisible(activeId, speciesId, visible)
        }
        onSetAll={(visible) => activeId && setAllVisible(activeId, visible)}
        onReidentify={() => void identify()}
        onAdd={addElement}
        onRemove={(speciesId) => {
          if (!activeId) return;
          const removed = species.find((item) => item.id === speciesId);
          removeSpecies(activeId, speciesId);
          if (removed) {
            setEvidence((previous) => previous.filter(
              (item) => item.symbol !== removed.symbol || item.transition !== removed.transition,
            ));
          }
        }}
        onHover={(symbol) => onHoverElement?.(symbol)}
        onFocus={(row) => {
          // Clicking a row both selects it (for SpeciesChips and any other
          // surface reading the store's selection) and keeps firing the
          // optional montage-tile focus callback — the two are independent
          // consumers of the same click.
          if (activeId) selectSpecies(activeId, row.species.id);
          onFocusElement?.(row);
        }}
      />

      <div className="fvd-ws-row">
        <div className="fvd-seg">
          {(["both", "montage", "overlay"] as const).map((mode) => (
            <button
              key={mode}
              className={`fvd-seg-btn${view === mode ? " active" : ""}`}
              onClick={() => setView(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
        <span className="k">
          {mapsBusy ? "Extracting maps…" : `${tiles.length} maps`}
        </span>
        <button
          className="fvd-btn"
          style={{ marginLeft: "auto" }}
          disabled={tiles.length === 0 || view === "montage"}
          title="Register the colour overlay as a library image — it reaches the filmstrip, comparison and export like any other image"
          onClick={saveComposite}
        >
          Save to library
        </button>
        <button
          className="fvd-btn primary"
          disabled={tiles.length === 0}
          title="Export the montage, overlay and legend as one figure"
          onClick={exportFigure}
        >
          Export figure
        </button>
      </div>

      {tiles.length === 0 && !mapsBusy && (
        <div className="fvd-ws-empty">
          Tick species above to extract their maps.
        </div>
      )}

      {view !== "overlay" && (
        <MapMontage
          tiles={tiles}
          onFocus={(symbol) => {
            const row = rows.find((r) => r.species.symbol === symbol);
            if (row) onFocusElement?.(row);
          }}
        />
      )}

      {view !== "montage" && (
        <MapOverlay
          tiles={tiles}
          gains={gains}
          onGain={(symbol, gain) =>
            setGains((prev) => ({ ...prev, [symbol]: gain }))
          }
          survey={survey}
          surveyOptions={surveyOptions}
          surveyId={surveyId}
          onSurveyId={setSurveyId}
          legendValue={legendValue}
          onLegendValue={setLegendValue}
          quantBySymbol={quantBySymbol}
          canvasRef={overlayCanvas}
        />
      )}
    </div>
  );
}
