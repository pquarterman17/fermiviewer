// Which measures the selection keys (Delete, the polygon keys) may act on:
// only the ones the user can see as selected. The idea is quantized's
// `deleteByKey` (UX-022): Delete acts where a selection shows, and nowhere
// else.
//
// A marquee selection (`selectedMulti`) outlives the image it was made on:
// nothing clears it when the active image changes or a compare view replaces
// the stage. Its ids are then not on screen, so they must neither be deleted
// nor stand in the way of the measure that IS selected on the current image.

import type { CompareMode, Measure } from "../store/viewer";

export interface MeasureSelectionState {
  activeId: string | null;
  measures: Record<string, Measure[]>;
  selectedMeasure: string | null;
  selectedMulti: string[];
  compareSet: string[] | null;
  compareMode: CompareMode;
}

/** The marquee ids that belong to `measures` (one image's list). */
export function liveMulti(selectedMulti: string[], measures: Measure[]): string[] {
  if (selectedMulti.length === 0) return selectedMulti;
  const here = new Set(measures.map((m) => m.id));
  return selectedMulti.filter((id) => here.has(id));
}

/** The measures of the active image that show as selected: the marquee
 *  selection when it has any there, else the single selected measure. Empty
 *  while a split / flicker / subtract compare replaces the stage, because
 *  those views draw no measures.
 *
 *  Side-by-side panes also draw measures of images that are not the active
 *  one. A selection that is only on such a pane is returned as it is: Delete
 *  then removes nothing from the active image (as it always did there), and
 *  does not fall through to "close image" while a selection is on screen. */
export function visibleSelectedMeasures(s: MeasureSelectionState): string[] {
  if (!s.activeId) return [];
  const sideBySide = s.compareSet !== null && s.compareMode === "sidebyside";
  if (s.compareSet !== null && !sideBySide) return [];
  const here = s.measures[s.activeId] ?? [];
  const multi = liveMulti(s.selectedMulti, here);
  if (multi.length > 0) return multi;
  const one = s.selectedMeasure;
  if (one && here.some((m) => m.id === one)) return [one];
  if (!sideBySide) return [];
  if (s.selectedMulti.length > 0) return s.selectedMulti;
  return one ? [one] : [];
}
