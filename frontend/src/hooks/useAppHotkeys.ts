// Keyboard map (handoff §9), split out of App.tsx in the repo-health #33
// decomposition. applyAutoContrast + the keydown effect body moved verbatim;
// the only change is threading the Stage ref through an explicit
// AppHotkeysCtx instead of closing over App's local `stageRef`.

import { useEffect, type RefObject } from "react";

import type { StageHandle } from "../components/Stage/Stage";
import { autoWindow } from "../lib/display";
import { visibleSelectedMeasures } from "../lib/measureSelection";
import { loadPrefs } from "../lib/prefs";
import { registerEscape } from "../lib/escapeStack";
import { renameSingleImage } from "../lib/rename";
import { useStageInfo } from "../store/stage";
import { undoLabel, useViewer, type CaptureMode } from "../store/viewer";

export function applyAutoContrast(): void {
  const s = useViewer.getState();
  const raster = useStageInfo.getState().raster;
  if (s.activeId && raster) {
    const p = loadPrefs();
    s.setDisplay(s.activeId, autoWindow(raster, p.autoLoPct, p.autoHiPct));
  }
}

export interface AppHotkeysCtx {
  stageRef: RefObject<StageHandle | null>;
}

// ── keyboard map (handoff §9) ──
export function useAppHotkeys(ctx: AppHotkeysCtx): void {
  const { stageRef } = ctx;
  // One Escape closes ONE layer, innermost first (lib/escapeStack): the
  // shortcuts sheet and radial menu, then the armed tool, then compare mode,
  // then the selection. A palette or a backdrop dialog owns the key itself.
  useEffect(() => {
    const free = () =>
      !useViewer.getState().cmdk &&
      document.querySelector('[role="dialog"][aria-modal="true"]') == null;
    const offs = [
      registerEscape("overlay", () => {
        const s = useViewer.getState();
        if (!free() || !s.shorts) return false;
        s.setShorts(false);
        return true;
      }),
      registerEscape("overlay", () => {
        const s = useViewer.getState();
        if (!free() || !s.radial) return false;
        s.setRadial(null);
        return true;
      }),
      registerEscape("tool", () => {
        const s = useViewer.getState();
        if (!free() || s.captureMode === "none") return false;
        s.setCaptureMode("none");
        return true;
      }),
      registerEscape("compare", () => {
        const s = useViewer.getState();
        if (!free() || !s.compareSet) return false;
        s.exitCompare();
        return true;
      }),
      registerEscape("selection", () => {
        const s = useViewer.getState();
        // The old single Escape cleared the stage multi-selection; the
        // single selected measure and a filmstrip multi-selection are the
        // same "selection" to the user, so one press drops all of them.
        const multiFilm = s.selected.length > 1;
        if (
          !free() ||
          (s.selectedMulti.length === 0 && !s.selectedMeasure && !multiFilm)
        )
          return false;
        if (s.selectedMulti.length > 0) s.setSelectedMulti([]);
        if (s.selectedMeasure) s.setSelectedMeasure(null);
        if (multiFilm) {
          const keep =
            s.activeId && s.selected.includes(s.activeId)
              ? s.activeId
              : s.selected[s.selected.length - 1];
          useViewer.setState({ selected: [keep] });
        }
        return true;
      }),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused control (filmstrip card, workshop canvas, tab strip) that
      // already acted on this key calls preventDefault; running the global
      // binding too would act twice on one press.
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      // never hijack keys (Del closing files, sbs ←/→/Tab, capture shortcuts)
      // while a form control or rich-text editor has focus
      if (
        t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.tagName === "SELECT" ||
        t.isContentEditable
      )
        return;
      // A modal is modal: these shortcuts act on the workspace behind it, and
      // several are destructive (Backspace closes images). aria-modal="true"
      // has to be backed by actually withholding the global map.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      // AltGr arrives as ctrl+alt on Windows: AltGr+8/9 types "[" / "]" on a
      // German layout and must not toggle the side panels. No binding wants
      // a real Ctrl+Alt chord.
      if (e.ctrlKey && e.altKey) return;
      const s = useViewer.getState();
      const mod = e.metaKey || e.ctrlKey;
      // A focused menu owns its keys (Delete, arrows, letters): the plain-key
      // map below would act on the workspace behind it. Ctrl/Meta app
      // shortcuts above still work from a menu.
      const inMenu = t.closest?.('[role="menu"], [role="menubar"]') != null;

      const key = e.key.toLowerCase();
      if (mod && (key === "z" || (key === "y" && !e.shiftKey && !e.altKey))) {
        e.preventDefault();
        const isRedo = key === "y" || e.shiftKey;
        const entry = isRedo ? s.redo() : s.undo();
        const verb = isRedo ? "redo" : "undo";
        s.setStatus(
          entry ? `${verb}: ${undoLabel(entry)}` : `nothing to ${verb}`,
        );
        return;
      }
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.setCmdk(!s.cmdk);
        return;
      }
      if (mod && e.key.toLowerCase() === "e") {
        e.preventDefault();
        if (s.activeId) s.setExportOpen(true);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        s.toggleTheme();
        return;
      }
      if (mod && e.key === "[") {
        e.preventDefault();
        s.toggleLeft();
        return;
      }
      if (mod && e.key === "]") {
        e.preventDefault();
        s.toggleRight();
        return;
      }
      if (mod && e.key.toLowerCase() === "w") {
        // File ▸ Close Image advertises ⌘W (a browser tab may still claim
        // Ctrl+W first; the desktop shell delivers it here)
        e.preventDefault();
        if (s.activeId) void s.closeImage(s.activeId);
        return;
      }
      if (mod) return; // leave other ⌘/Ctrl chords to the browser
      if (inMenu) return;
      if (s.cmdk) return; // palette owns the keyboard while open
      // Alt chords belong to the menu bar / OS (Alt+F, Alt+D...), never to the
      // single-key tool map.
      if (e.altKey) return;
      const inToolWindow = t.closest?.(".fvd-tool-window") != null;

      // Side-by-side compare: ←/→ step the FOCUSED pane within its bound
      // group (the other panes stay frozen); Tab cycles which pane is focused
      // through the grid. SELECT is excluded so the per-pane dropdowns keep
      // their native arrow nav.
      if (s.compareMode === "sidebyside" && t.tagName !== "SELECT") {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          s.stepPane(s.sbsActive, 1);
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          s.stepPane(s.sbsActive, -1);
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          const n = s.sbsPanes.length;
          if (n > 0) {
            s.setActivePane((s.sbsActive + (e.shiftKey ? -1 : 1) + n) % n);
          }
          return;
        }
      }

      const capture = (m: CaptureMode) =>
        s.setCaptureMode(s.captureMode === m ? "none" : m);

      switch (e.key) {
        case "?":
          s.setShorts(!s.shorts);
          break;
        case "F2":
          if (s.activeId) void renameSingleImage(s.activeId);
          break;
        case "[":
          s.cycleImage(-1);
          break;
        case "]":
          s.cycleImage(1);
          break;
        case "+":
        case "=":
          stageRef.current?.zoomBy(1.25);
          break;
        case "-":
          stageRef.current?.zoomBy(0.8);
          break;
        case "f":
        case "F":
        case "0":
          stageRef.current?.fit();
          break;
        case "1":
          stageRef.current?.actualSize();
          break;
        case "z":
        case "Z":
          capture("zoom");
          break;
        case "x":
        case "X":
          // zoom-to-dimensions (MATLAB's `d`): place a fixed W×H box and zoom
          capture("fixed-zoom");
          break;
        case "h":
        case "H":
          s.setPanTool(!s.panTool);
          break;
        case "d":
        case "D":
          capture("distance");
          break;
        case "l":
        case "L":
          capture("profile");
          break;
        case "b":
        case "B":
          capture("box-profile");
          break;
        case "g":
        case "G":
          capture("angle");
          break;
        case "p":
        case "P":
          capture("polyline");
          break;
        case "v":
        case "V":
          s.setGalleryOpen(!s.galleryOpen);
          break;
        case "r":
        case "R":
          capture("roi");
          break;
        case "a":
        case "A":
          applyAutoContrast();
          break;
        case "Delete":
        case "Backspace":
          // Destructive: not a chord (Shift+Delete), and never from a button
          // inside a floating tool window, which has its own controls.
          if (e.shiftKey || inToolWindow) return;
          // Precedence: a selected annotation/measure wins (active-editing
          // context), but only one that shows as selected on the active
          // image (lib/measureSelection); otherwise Del removes the selected
          // file(s) from the library panel. closeImage is session-only — the file on disk
          // stays — so this just unloads, matching the right-click "Close".
          if (s.activeId && visibleSelectedMeasures(s).length > 0) {
            const picked = visibleSelectedMeasures(s);
            const prof = useStageInfo.getState().profile;
            for (const mid of picked) {
              s.removeMeasure(s.activeId, mid);
              // clear the dock chart if its profile measure was deleted
              if (prof?.measureId === mid) {
                useStageInfo.getState().setProfile(null);
              }
            }
            // drop only what was acted on: a marquee held for another image
            // is still drawn as selected when the user returns to it
            const kept = s.selectedMulti.filter((id) => !picked.includes(id));
            if (kept.length !== s.selectedMulti.length) s.setSelectedMulti(kept);
          } else {
            const ids = s.selected.length
              ? [...s.selected]
              : s.activeId
                ? [s.activeId]
                : [];
            // closing can't be undone and drops the image's measurements,
            // so a stray Del with nothing selected asks first
            if (
              ids.length === 0 ||
              !window.confirm(
                ids.length === 1
                  ? "Close this image? Its measurements are discarded (can't be undone)."
                  : `Close ${ids.length} images? Their measurements are discarded (can't be undone).`,
              )
            ) {
              break;
            }
            // serialize: closeImage is async; closing sequentially avoids the
            // activeId flicker / double-close races of parallel dispatch
            void (async () => {
              for (const id of ids) await s.closeImage(id);
            })().catch((err: Error) => s.setStatus(err.message));
          }
          break;
        // Arrows cycle through the open files (not pan the image — panning
        // is mouse-drag / the pan tool). ←/↑ previous, →/↓ next; wraps.
        case "ArrowLeft":
        case "ArrowUp":
          s.cycleImage(-1);
          break;
        case "ArrowRight":
        case "ArrowDown":
          s.cycleImage(1);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stageRef]);
}

