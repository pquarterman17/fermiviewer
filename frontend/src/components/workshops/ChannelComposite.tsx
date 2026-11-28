// Generic multi-channel image compositor: 2–4 same-size library images
// blended on a canvas from their raw data16 rasters, each with its own
// colour, ramp, intensity and visibility.
//
// This is NOT the elemental overlay — that lives in components/elemental/
// MapOverlay.tsx and resolves colour from the element registry. This one
// composites arbitrary images whose "channel" is a filename, not an element,
// so its colour is supplied by the caller. Conflating the two is what broke
// ColorOverlayWorkshop: it was passing an explicit palette colour to a
// component that had started resolving colour from the element registry,
// keyed on a truncated image name.

import { useEffect, useRef, useState } from "react";

import { fetchData16, type Raster16 } from "../../lib/api";
import { compositeChannels } from "../../lib/composite";

export interface Channel {
  id: string; // library image id
  /** Short display label for the channel (an image name). */
  el: string;
  /** Flat tint for the "solid" ramp; supplied by the caller. */
  color: string;
  intensity: number; // 0–2
  visible: boolean;
  /** per-channel colour ramp (#6): undefined/"solid" → flat colour tint */
  cmap?: string;
}

// per-channel ramp options: flat colour, or a named LUT (tint like Velox/GMS)
const CHANNEL_CMAPS = ["solid", "gray", "viridis", "inferno", "fire", "ice"];

const VIEW_W = 300;

export default function ChannelComposite({
  channels,
  onChange,
}: {
  channels: Channel[];
  onChange: (chs: Channel[]) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef(new Map<string, Raster16>());
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [blend, setBlend] = useState<"add" | "max">("add");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (channels.length === 0) return;
    let stale = false;
    void (async () => {
      try {
        const rasters = await Promise.all(
          channels.map(async (c) => {
            let r = cacheRef.current.get(c.id);
            if (!r) {
              r = await fetchData16(c.id);
              cacheRef.current.set(c.id, r);
            }
            return r;
          }),
        );
        if (stale) return;
        const { w, h, rgba } = compositeChannels(rasters, channels, blend);
        const cv = canvasRef.current;
        if (!cv) return;
        cv.width = w;
        cv.height = h;
        const img = new ImageData(w, h);
        img.data.set(rgba);
        cv.getContext("2d")!.putImageData(img, 0, 0);
        setDims({ w, h });
        setErr(null);
      } catch (e) {
        if (!stale) setErr((e as Error).message);
      }
    })();
    return () => {
      stale = true;
    };
  }, [channels, blend]);

  if (channels.length === 0) return null;

  const set = (i: number, patch: Partial<Channel>) =>
    onChange(channels.map((c, k) => (k === i ? { ...c, ...patch } : c)));

  const savePng = () => {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `composite_${channels
        .filter((c) => c.visible)
        .map((c) => c.el)
        .join("")}.png`;
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const viewH = dims ? (dims.h / dims.w) * VIEW_W : VIEW_W;

  return (
    <>
      <div className="fvd-ws-row">
        <span className="k">Composite</span>
        <div className="fvd-seg">
          {(["add", "max"] as const).map((m) => (
            <button
              key={m}
              className={`fvd-seg-btn${blend === m ? " active" : ""}`}
              title={
                m === "max"
                  ? "per-channel max — cleaner element overlaps (GMS idiom)"
                  : "additive blend"
              }
              onClick={() => setBlend(m)}
            >
              {m}
            </button>
          ))}
        </div>
        <button
          className="fvd-btn"
          onClick={savePng}
          disabled={!dims}
          title="Download the element-composite image as PNG"
        >
          Save PNG
        </button>
      </div>
      <div className="fvd-ws-pattern" style={{ width: VIEW_W, height: viewH }}>
        <canvas
          ref={canvasRef}
          style={{
            width: VIEW_W,
            height: viewH,
            imageRendering: "pixelated",
          }}
        />
      </div>
      {err && <div className="fvd-ws-note">composite: {err}</div>}
      {channels.map((c, i) => (
        <div className="fvd-ws-row" key={c.id}>
          <input
            type="checkbox"
            checked={c.visible}
            title="visible"
            onChange={(e) => set(i, { visible: e.target.checked })}
          />
          <input
            type="color"
            value={c.color}
            title={`${c.el} channel colour`}
            aria-label={`Colour for ${c.el}`}
            disabled={!!c.cmap && c.cmap !== "solid"}
            style={{ width: 28, height: 20, padding: 0, border: "none" }}
            onChange={(e) => set(i, { color: e.target.value })}
          />
          <select
            value={c.cmap ?? "solid"}
            title="channel colour ramp"
            style={{ width: 64 }}
            onChange={(e) => set(i, { cmap: e.target.value })}
          >
            {CHANNEL_CMAPS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <span className="k" style={{ width: 24 }}>
            {c.el}
          </span>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={c.intensity}
            style={{ flex: 1 }}
            onChange={(e) => set(i, { intensity: Number(e.target.value) })}
          />
          <span className="k" style={{ width: 32, textAlign: "right" }}>
            {c.intensity.toFixed(2)}
          </span>
        </div>
      ))}
    </>
  );
}
