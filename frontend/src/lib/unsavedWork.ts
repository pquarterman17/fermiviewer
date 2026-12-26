// Whether the session holds work that a Save Project would keep and that has
// not been saved: the signal behind the opt-in preference "Ask before closing
// with unsaved work" (lib/closeGuard.ts). FermiViewer keeps the session on the
// local server and has no autosave of projects, so nothing else records this.
//
// The rule, on purpose conservative (it asks once too often before it misses):
//
//   there is unsaved work  <=>  at least one image is in the session (open, or
//   a project's unavailable placeholder) AND the work fingerprint differs from
//   the one taken at the last successful Save Project, Export Project Bundle,
//   Open Project, or named-workspace save or load in this page.
//
// So images that were opened and never saved as a project count as unsaved
// work, also when nothing was measured: closing loses the session, and the
// page cannot know that the user does not care.
//
// The fingerprint covers what the page knows of a project's content: which
// images are in the session and their names, shapes and calibration; the
// measurements, saved ROIs and image groups; the named regions and the ids of
// the recorded results; and each image's display settings once the user has
// changed them (a display the app seeded on first view is not work).
//
// It leaves out pure navigation, which a project also stores but nobody would
// call work: the active image, pan and zoom, the browse-scale lock, the
// compare grid, region selection and visibility, and the overlay style (a
// preference). What it cannot see: anything only the server holds, such as
// the pixels of an image edited in place under the same id. A page reload
// forgets the baseline, so a reloaded page with images open counts as unsaved.

import type { ViewerState } from "../store/viewerState";

type Work = Pick<
  ViewerState,
  | "order"
  | "images"
  | "unavailable"
  | "display"
  | "history"
  | "historyAt"
  | "measures"
  | "savedRois"
  | "imageGroups"
  | "regions"
  | "persistedResults"
>;

/** The display of image `id` if the user has changed it, else null: a first
 *  view seeds a display silently into the "Opened" history step, and that is
 *  not an edit (store/viewer.ts, `setDisplay`). */
function editedDisplay(s: Work, id: string): unknown {
  const steps = s.history[id]?.length ?? 0;
  const at = s.historyAt[id] ?? steps - 1;
  return at > 0 ? (s.display[id] ?? null) : null;
}

/** A string that changes when the session's saveable work changes. */
export function workFingerprint(s: Work): string {
  return JSON.stringify({
    images: s.order.map((id) => {
      const m = s.images[id];
      return [
        id,
        m?.name ?? null,
        m?.shape ?? null,
        m?.pixel_size ?? null,
        m?.pixel_unit ?? null,
        m?.value_unit ?? null,
        editedDisplay(s, id),
      ];
    }),
    unavailable: Object.keys(s.unavailable).sort(),
    measures: s.measures,
    savedRois: s.savedRois,
    imageGroups: s.imageGroups,
    regions: [s.regions.classes, s.regions.sets],
    results: s.persistedResults.map((r) => r.id),
  });
}

let saved: string | null = null;

/** Record that the work with this fingerprint is now on disk (or was just
 *  read from it). Take the fingerprint BEFORE awaiting a save, from the state
 *  that was sent: an edit made while the save was on its way is not saved. */
export function markWorkSaved(fingerprint: string): void {
  saved = fingerprint;
}

/** Forget the baseline (tests). */
export function resetSavedWork(): void {
  saved = null;
}

/** True when closing now would lose something a Save Project would keep. */
export function hasUnsavedWork(s: Work): boolean {
  const anything = s.order.length > 0 || Object.keys(s.unavailable).length > 0;
  return anything && workFingerprint(s) !== saved;
}
