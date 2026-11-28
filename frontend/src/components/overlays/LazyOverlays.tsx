import { lazyRegion } from "../../lib/lazyRegion";
import { type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { useParamDialog } from "../../store/params";
import { useViewer, type ViewerState } from "../../store/viewer";
import ChunkBoundary from "../ChunkBoundary";

const BatchDialog = lazyRegion(() => import("./BatchDialog"));
const CalibrationManager = lazyRegion(() => import("./CalibrationManager"));
const ExportDialog = lazyRegion(() => import("./ExportDialog"));
const FolderOpenDialog = lazyRegion(() => import("./FolderOpenDialog"));
const GalleryGrid = lazyRegion(() => import("./GalleryGrid"));
const MetadataDialog = lazyRegion(() => import("./MetadataDialog"));
const ParamDialog = lazyRegion(() => import("./ParamDialog"));
const PrefsWindow = lazyRegion(() => import("./PrefsWindow"));
const ShortcutsOverlay = lazyRegion(() => import("./ShortcutsOverlay"));

/** Mount modal code only after its corresponding open state is requested. */
export default function LazyOverlays() {
  const open = useViewer(
    useShallow((state) => ({
      batch: state.batchOpen,
      calibrations: state.calibOpen,
      export: state.exportOpen,
      folder: state.folderOpen,
      gallery: state.galleryOpen,
      metadata: state.metaOpen,
      preferences: state.prefsOpen,
      shortcuts: state.shorts,
    })),
  );
  const params = useParamDialog((state) => state.queue.length > 0);

  // One boundary PER overlay, never a shared one. Overlays stack (BatchDialog
  // awaits askParams -> ParamDialog), and a shared boundary re-suspends on the
  // second chunk: React hides the already-committed dialog and tears down its
  // effects, so the open dialog blanks and its focus state is lost. Each
  // boundary mounts with its overlay. A failed chunk load recovers on reopen
  // (or Retry) only because these are lazyRegion(), which gives each mount its
  // own lazy(); a plain module-level lazy() would re-throw the same cached
  // rejection forever.
  return (
    <>
      {open.batch && <Boundary label="Batch" flag="batchOpen"><BatchDialog /></Boundary>}
      {open.calibrations && (
        <Boundary label="Calibrations" flag="calibOpen"><CalibrationManager /></Boundary>
      )}
      {open.export && <Boundary label="Export" flag="exportOpen"><ExportDialog /></Boundary>}
      {open.folder && <Boundary label="Open Folder" flag="folderOpen"><FolderOpenDialog /></Boundary>}
      {open.gallery && <Boundary label="Gallery" flag="galleryOpen"><GalleryGrid /></Boundary>}
      {open.metadata && <Boundary label="Metadata" flag="metaOpen"><MetadataDialog /></Boundary>}
      {params && (
        <ChunkBoundary
          label="Parameters"
          className="fvd-glass floating"
          onDismiss={() => useParamDialog.getState().close()}
        >
          <ParamDialog />
        </ChunkBoundary>
      )}
      {open.preferences && <Boundary label="Preferences" flag="prefsOpen"><PrefsWindow /></Boundary>}
      {open.shortcuts && <Boundary label="Shortcuts" flag="shorts"><ShortcutsOverlay /></Boundary>}
    </>
  );
}

type OverlayFlag = {
  [K in keyof ViewerState]: ViewerState[K] extends boolean ? K : never;
}[keyof ViewerState];

/** A failed overlay has no dialog of its own to close, so the notice floats
 *  and its Close clears the open flag that requested it. */
function Boundary({
  label,
  flag,
  children,
}: {
  label: string;
  flag: OverlayFlag;
  children: ReactNode;
}) {
  return (
    <ChunkBoundary
      label={label}
      className="fvd-glass floating"
      onDismiss={() => useViewer.setState({ [flag]: false })}
    >
      {children}
    </ChunkBoundary>
  );
}
