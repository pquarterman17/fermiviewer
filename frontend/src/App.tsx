// Desktop shell (handoff §5 <App>): MenuBar / Filmstrip / Stage / Inspector /
// StatusBar grid + the global keyboard map (§9) + command palette / shortcuts /
// radial overlays. (The standalone title bar was folded into the menubar.)

import { lazyRegion } from "./lib/lazyRegion";
import { useEffect, useRef } from "react";

import ChunkBoundary from "./components/ChunkBoundary";
import Inspector from "./components/Inspector/Inspector";
import Filmstrip from "./components/Library/Filmstrip";
import CompactLayout from "./components/Shell/CompactLayout";
import MenuBar from "./components/Shell/MenuBar";
import StatusBar from "./components/Shell/StatusBar";
import ColorbarChip from "./components/Stage/ColorbarChip";
import Stage, { type StageHandle } from "./components/Stage/Stage";
import CommandPalette from "./components/overlays/CommandPalette";
import FolderImportBanner from "./components/overlays/FolderImportBanner";
import LazyOverlays from "./components/overlays/LazyOverlays";
import ResultsWindow from "./components/overlays/ResultsWindow";
import RadialMenu from "./components/overlays/RadialMenu";
import TooltipLayer from "./components/overlays/TooltipLayer";
import ToolWindows from "./components/overlays/ToolWindows";
import SpectralModalityPrompt from "./components/overlays/SpectralModalityPrompt";
import { useAppActions } from "./hooks/useAppCommands";
import { useAppHotkeys } from "./hooks/useAppHotkeys";
import { useCubeAutoExplore } from "./hooks/useCubeAutoExplore";
import { devSampleFiles, launchDir, listImages } from "./lib/api";
import { installCloseGuard } from "./lib/closeGuard";
import { installErrLog } from "./lib/errlog";
import { droppedDirectoryEntries, importDroppedFolders } from "./lib/folderDrop";
import { pruneStoredViews } from "./store/pruneViews";
import { useViewer } from "./store/viewer";

installErrLog(); // module scope: catch errors from the very first render

// Compare mode is opt-in; its stages and inspector load when it is entered.
const CompareInspector = lazyRegion(() => import("./components/Inspector/CompareInspector"));
const CompareStage = lazyRegion(() => import("./components/Stage/CompareStage"));
const SideBySideStage = lazyRegion(() => import("./components/Stage/SideBySideStage"));

export default function App() {
  const stageRef = useRef<StageHandle>(null);
  const leftCol = useViewer((s) => s.leftCol);
  const rightCol = useViewer((s) => s.rightCol);
  const colorbar = useViewer((s) => s.colorbar);
  const colorbarSide = useViewer((s) => s.colorbarSide);
  const comparing = useViewer((s) => s.compareSet !== null);
  const compareMode = useViewer((s) => s.compareMode);

  // Route spectral cubes to EELS/EDS; ambiguous formats get an explicit chooser.
  const cubeAutoExplore = useCubeAutoExplore();

  // restore any prior session (backend keeps images open across reloads)
  useEffect(() => {
    // Region geometry is server-carried alongside a loose-image session.
    // Restore it independently so a transient region request failure cannot
    // prevent the images themselves from reopening.
    useViewer.getState().refreshRegions().catch(() => undefined);
    listImages()
      .then((metas) => {
        // forget saved pan/zoom of images from sessions that no longer exist
        pruneStoredViews(metas.map((m) => m.id));
        if (metas.length > 0) {
          // route through ingest so a browser refresh seeds the same
          // per-image state a fresh open does — origin history step (WS4d),
          // tilt + display-pref seeding — instead of hand-rolling a subset
          useViewer.getState().ingest(metas);
          return;
        }
        // Dev testing mode: with an empty session under Vite dev, auto-open
        // a few sample files (jpeg/dm3/dm4/tif) so the load→inspect loop
        // isn't repeated by hand on every restart. The backend keeps the
        // images open across reloads, so this only fires on a fresh server.
        // Opt out with localStorage.fv_dev_autoload="off".
        if (
          import.meta.env.DEV &&
          localStorage.getItem("fv_dev_autoload") !== "off"
        ) {
          devSampleFiles()
            .then((paths) => {
              if (paths.length === 0) return;
              const s = useViewer.getState();
              s.openPaths(paths).catch((e: Error) => s.setStatus(e.message));
            })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  }, []);

  // The desktop app's opt-in "Ask before closing with unsaved work": a no-op
  // in a browser tab, and nothing is armed while the preference is off.
  useEffect(() => installCloseGuard(), []);

  // launch-folder context: when started from a folder of images
  // (`fermiviewer <dir>` / the launch cwd), the Open dialog defaults
  // there. Empty/absent on the installed app — Open stays the OS picker.
  useEffect(() => {
    launchDir()
      .then((ctx) => {
        if (ctx.files.length > 0) useViewer.getState().setLaunchContext(ctx);
      })
      .catch(() => undefined);
  }, []);

  // ── drag-drop open (checklist L; folders — item 4) ──
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      // A dropped folder gives a DataTransferItem, never a server-side
      // path (see lib/folderDrop.ts's header) — route it through the
      // folder-import path instead of the plain-file upload below.
      const dirs = droppedDirectoryEntries(dt.items);
      if (dirs.length > 0) {
        e.preventDefault();
        importDroppedFolders(dirs).catch((err: Error) =>
          useViewer.getState().setStatus(err.message),
        );
        return;
      }
      const files = dt.files;
      if (files && files.length > 0) {
        e.preventDefault();
        const s = useViewer.getState();
        s.openFiles(files).catch((err: Error) => s.setStatus(err.message));
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  // ── follow the OS colour scheme live while the theme choice is "System" ──
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!mq) return;
    const onChange = () => {
      // an explicit dark/light choice is pinned; only "system"/absent follows
      const choice = localStorage.getItem("fv_theme");
      if (choice === "dark" || choice === "light") return;
      useViewer.getState().setTheme("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // ── trap browser back/forward (mouse back button, ⌫ in old browsers) ──
  // The app is a single-page view with no in-app navigation, so a "back"
  // gesture unloads / "reloads" it (losing transient UI state). Push a
  // sentinel history entry and re-push on every popstate so back/forward
  // can't leave the app. Harmless in the desktop (pywebview/Tauri) shell.
  useEffect(() => {
    history.pushState(null, "", location.href);
    const onPop = () => history.pushState(null, "", location.href);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // keyboard map (handoff §9) + command palette action registry — both close
  // over the Stage ref, so they're extracted as ctx-based hooks (repo-health
  // #33 decomposition); see hooks/useAppHotkeys.ts and hooks/useAppCommands.ts.
  useAppHotkeys({ stageRef });
  const actions = useAppActions({ stageRef });

  const mainCls = [
    "fvd-main",
    leftCol ? "left-collapsed" : "",
    rightCol ? "right-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="fvd-app">
      <CompactLayout />
      <MenuBar
        onFit={() => stageRef.current?.fit()}
        onActualSize={() => stageRef.current?.actualSize()}
      />
      <div className={mainCls}>
        <Filmstrip />
        <div className="fvd-stage-cell" style={{ flexDirection: (colorbar && colorbarSide === "bottom") ? "column" : undefined }}>
          {colorbar && colorbarSide === "left" && <ColorbarChip />}
          {comparing ? (
            <ChunkBoundary
              label="Compare view"
              className="fvd-stage"
              fallback={
                <div className="fvd-stage">
                  <div className="fvd-stage-empty" role="status">Loading compare view…</div>
                </div>
              }
            >
              {compareMode === "sidebyside" ? <SideBySideStage /> : <CompareStage />}
            </ChunkBoundary>
          ) : (
            <Stage ref={stageRef} />
          )}
          {colorbar && colorbarSide === "right" && <ColorbarChip />}
          {colorbar && colorbarSide === "bottom" && <ColorbarChip />}
        </div>
        {comparing ? (
          <ChunkBoundary
            label="Compare inspector"
            className="fvd-inspector"
            fallback={
              <aside className="fvd-inspector">
                <div className="fvd-inspector-loading" role="status">Loading…</div>
              </aside>
            }
          >
            <CompareInspector />
          </ChunkBoundary>
        ) : (
          <Inspector />
        )}
      </div>
      <StatusBar />
      <TooltipLayer />
      <FolderImportBanner />
      <CommandPalette actions={actions} />
      <RadialMenu />
      <LazyOverlays />
      <ResultsWindow />
      <ToolWindows />
      {cubeAutoExplore.pending && (
        <SpectralModalityPrompt
          meta={cubeAutoExplore.pending}
          onChoose={cubeAutoExplore.choose}
          onClose={cubeAutoExplore.dismiss}
        />
      )}
    </div>
  );
}
