// Post-edit analysis refresh (on handle release) — split out of
// MeasureOverlay.tsx to keep that drag-heavy SVG component under the
// frontend size ratchet. Reads only stable store actions plus the ctx
// passed in; no refs, no drag state.

import { useRef } from "react";

import { useLatestRequest } from "../../hooks/useLatestRequest";
import {
  measurePolyline,
  measureProfile,
  measureRoi,
  type RoiStats,
} from "../../lib/api";
import type { Size, TiltSettings } from "../../lib/geometry";
import { beginProfileRequest } from "../../lib/profileRequest";
import type { ActiveProfile } from "../../store/stage";
import { useViewer, type Measure } from "../../store/viewer";
import { toImagePx } from "./measureGlyphs";

export interface MeasureRefreshCtx {
  imageId: string;
  img: Size;
  tilt: TiltSettings | null;
  setProfile: (p: ActiveProfile | null) => void;
  setStatus: (msg: string) => void;
  setRoiStats: (measureId: string, stats: RoiStats) => void;
}

/** Fires the right measure/{profile,roi} API call after a handle drag ends,
 *  and feeds the result back into the active-profile / ROI-stats stores. */
export function useMeasureRefresh(ctx: MeasureRefreshCtx) {
  const { imageId, img, tilt, setProfile, setStatus, setRoiStats } = ctx;
  // One active profile: the newest request wins (across this hook AND the
  // Inspector's select, via lib/profileRequest), and a change of image
  // invalidates whatever is in flight. ROI stats are per measure, so those
  // keep a latest-wins counter per measure id and share only the image guard.
  const profileReq = useLatestRequest(imageId);
  const roiSeq = useRef(new Map<string, number>());
  const roiScope = useRef(imageId);
  if (roiScope.current !== imageId) {
    roiScope.current = imageId;
    roiSeq.current = new Map();
  }
  return (m: Measure) => {
    const px = toImagePx(m, img);
    // box-profile measures carry their own ⊥ width (the box's short axis)
    const width = m.width ?? useViewer.getState().profileWidth;
    const reduce = useViewer.getState().profileReduce;
    if (m.kind === "profile" || m.kind === "polyline") {
      const lease = profileReq.begin();
      const newest = beginProfileRequest(); // shared with the Inspector's select
      const request =
        m.kind === "profile"
          ? measureProfile(imageId, px[0], px[1], width, tilt, reduce)
          : measurePolyline(imageId, px, width, reduce);
      request
        .then((r) => {
          if (lease.isCurrent() && newest()) setProfile({ ...r, measureId: m.id });
        })
        .catch((e: Error) => {
          if (lease.isCurrent() && newest()) setStatus(e.message);
        });
    } else if (m.kind === "roi" || m.kind === "ellipse") {
      const seqs = roiSeq.current;
      const mine = (seqs.get(m.id) ?? 0) + 1;
      seqs.set(m.id, mine);
      const current = () =>
        seqs.get(m.id) === mine && roiScope.current === imageId;
      measureRoi(
        imageId,
        px[0],
        px[1],
        m.kind === "ellipse" ? "ellipse" : "rect",
      )
        .then((r) => {
          if (current()) setRoiStats(m.id, r);
        })
        .catch((e: Error) => {
          if (current()) setStatus(e.message);
        });
    }
  };
}
