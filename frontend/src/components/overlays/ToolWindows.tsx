

import { lazyRegion } from "../../lib/lazyRegion";
import { useViewer, type ToolKind } from "../../store/viewer";
import ChunkBoundary from "../ChunkBoundary";
import ToolWindow from "./ToolWindow";

const DiffractionWorkshop = lazyRegion(() => import("../workshops/DiffractionWorkshop"));
const FftMaskWorkshop = lazyRegion(() => import("../workshops/FftMaskWorkshop"));
const PixelInspector = lazyRegion(() => import("../workshops/PixelInspector"));
const ColorOverlayWorkshop = lazyRegion(() => import("../workshops/ColorOverlayWorkshop"));
const LayersWorkshop = lazyRegion(() => import("../workshops/LayersWorkshop"));
const StructureWorkshop = lazyRegion(() => import("../workshops/StructureWorkshop"));
const SurfaceView = lazyRegion(() => import("../workshops/SurfaceView"));
const RoughnessWorkshop = lazyRegion(() => import("../workshops/RoughnessWorkshop"));
const AfmSurfaceWorkshop = lazyRegion(() => import("../workshops/AfmSurfaceWorkshop"));
const AfmStepHeightWorkshop = lazyRegion(() => import("../workshops/AfmStepHeightWorkshop"));
const AfmForceWorkshop = lazyRegion(() => import("../workshops/AfmForceWorkshop"));
const ElementalWorkshop = lazyRegion(
  () => import("../workshops/ElementalWorkshop"),
);
const CrossSectionGuide = lazyRegion(() => import("../workshops/CrossSectionGuide"));
const NoiseWorkshop = lazyRegion(() => import("../workshops/NoiseWorkshop"));
const InterfaceWidthWorkshop = lazyRegion(() => import("../workshops/InterfaceWidthWorkshop"));
const DefectWorkshop = lazyRegion(() => import("../workshops/DefectWorkshop"));
const FourDWorkshop = lazyRegion(() => import("../workshops/FourDWorkshop"));
const ProjectComparePanel = lazyRegion(() => import("../workshops/ProjectComparePanel"));
const ProjectResultsWorkshop = lazyRegion(() => import("../workshops/ProjectResultsWorkshop"));

const titles: Record<ToolKind, string> = {
  // Both kinds open the one workspace; the title says so, and the
  // modality badge inside says which physics the cube gets.
  eels: "Elemental Analysis",
  eds: "Elemental Analysis",
  diffraction: "Diffraction",
  fftmask: "FFT Mask",
  pixels: "Pixel Inspector",
  structure: "Structure",
  overlay: "Color Overlay",
  surface: "Surface Plot",
  roughness: "Surface Roughness",
  afmsurface: "Surface Analysis (ISO 25178)",
  afmstep: "Step Height",
  afmforce: "Force Curves",
  layers: "Cross-section Layers",
  crosssection: "Cross-section Assistant",
  noise: "Noise Analysis",
  "interface-width": "Interface Width",
  defects: "Defect Analysis",
  fourd: "4D-STEM Viewer",
  projectcompare: "Compare Samples",
  results: "Results & Methods",
};

const defaultWidths: Partial<Record<ToolKind, number>> = {
  layers: 520,
  crosssection: 640,
  structure: 480,
  eds: 680,
  eels: 680,
  diffraction: 680,
  fftmask: 332,
  pixels: 300,
  roughness: 620,
  afmsurface: 620,
  afmstep: 520,
  afmforce: 660,
  noise: 620,
  "interface-width": 620,
  defects: 620,
  fourd: 640,
  projectcompare: 460,
  results: 580,
};

export default function ToolWindows() {
  const tools = useViewer((s) => s.tools);
  return tools.map((tool) => (
    <ToolWindow
      key={tool.kind}
      kind={tool.kind}
      title={titles[tool.kind]}
      x={tool.x}
      y={tool.y}
      z={tool.z}
      width={defaultWidths[tool.kind] ?? 360}
      height={["eds", "eels", "diffraction", "fourd", "results", "afmsurface"].includes(tool.kind) ? 620 : undefined}
      layoutKey={["eds", "eels"].includes(tool.kind)
        ? "elemental"
        : tool.kind === "afmsurface" ? "afm-surface" : undefined}
      workspaceControls={["eds", "eels", "afmsurface"].includes(tool.kind)}
    >
      <ChunkBoundary
        label={titles[tool.kind]}
        fallback={
          <div className="fvd-tool-loading" role="status">
            Loading {titles[tool.kind]}…
          </div>
        }
      >
        <Workshop kind={tool.kind} />
      </ChunkBoundary>
    </ToolWindow>
  ));
}

function Workshop({ kind }: { kind: ToolKind }) {
  switch (kind) {
    // Both legacy kinds resolve to the one Elemental Analysis workspace; the
    // modality comes from the cube, not from which menu item was used, so a
    // restored session that saved kind "eels" still lands somewhere sensible.
    case "eels":
    case "eds":
      return <ElementalWorkshop />;
    case "diffraction":
      return <DiffractionWorkshop />;
    case "fftmask":
      return <FftMaskWorkshop />;
    case "pixels":
      return <PixelInspector />;
    case "structure":
      return <StructureWorkshop />;
    case "overlay":
      return <ColorOverlayWorkshop />;
    case "surface":
      return <SurfaceView />;
    case "roughness":
      return <RoughnessWorkshop />;
    case "afmsurface":
      return <AfmSurfaceWorkshop />;
    case "afmstep":
      return <AfmStepHeightWorkshop />;
    case "afmforce":
      return <AfmForceWorkshop />;
    case "layers":
      return <LayersWorkshop />;
    case "crosssection":
      return <CrossSectionGuide />;
    case "noise":
      return <NoiseWorkshop />;
    case "interface-width":
      return <InterfaceWidthWorkshop />;
    case "defects":
      return <DefectWorkshop />;
    case "fourd":
      return <FourDWorkshop />;
    case "projectcompare":
      return <ProjectComparePanel />;
    case "results":
      return <ProjectResultsWorkshop />;
  }
}
