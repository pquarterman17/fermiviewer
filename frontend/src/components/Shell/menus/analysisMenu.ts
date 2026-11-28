// Analysis menu builder, split out of MenuBar.tsx (repo-health #33).
// Entries moved verbatim; only `store`/helper references now come from ctx.
import { analyzeBackProject, type ImageMeta } from "../../../lib/api";
import { isSpmHeightImage } from "../../../lib/spm";
import { askParams } from "../../../store/params";
import {
  openCrossSectionGuide,
  openStructureWorkshop,
} from "../../../store/workshopNavigation";
import { buildAfmMenu } from "./afmMenu";
import type { Entry, MenuCtx } from "./menuTypes";
import { num } from "./menuTypes";

export function roughnessToolFor(meta: ImageMeta | null | undefined): "afmsurface" | "roughness" {
  return isSpmHeightImage(meta) ? "afmsurface" : "roughness";
}

export function buildAnalysisMenu(ctx: MenuCtx): Entry[] {
  const { store, lastProfileMeasure, runBatchProfile } = ctx;
  return [
    {
      label: "Spectroscopy",
      submenu: [
        {
          label: "Elemental Analysis",
          action: () => store.openTool("eds"),
        },
      ],
    },
    {
      label: "Diffraction",
      submenu: [
        {
          label: "Index & Simulate…",
          action: () => store.openTool("diffraction"),
        },
      ],
    },
    {
      label: "4D-STEM",
      submenu: [
        {
          label: "Nav / Pattern Viewer…",
          action: () => store.openTool("fourd"),
        },
      ],
    },
    buildAfmMenu(ctx),
    {
      label: "Structure & Defects",
      submenu: [
        {
          label: "Atom Columns…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("Atoms"),
        },
        {
          label: "Particles…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("Particles"),
        },
        {
          label: "Grains…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("Grains"),
        },
        {
          label: "Template Match…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("Template"),
        },
        {
          label: "GPA Strain…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("GPA"),
        },
        {
          label: "CTF Estimate…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("CTF"),
        },
        {
          label: "Lattice Measurement…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => openStructureWorkshop("Lattice"),
        },
        {
          label: "Stitch Images…",
          disabled: store.selected.length < 2,
          disabledReason: "Select two or more images first",
          action: () => openStructureWorkshop("Stitch"),
        },
      ],
    },
    {
      label: "Surfaces & Interfaces",
      submenu: [
        {
          label: "Cross-section Assistant…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: openCrossSectionGuide,
        },
        {
          label: "Layer Analysis…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => store.openTool("layers"),
        },
        {
          label: "Surface Roughness",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => {
            const meta = store.activeId ? store.images[store.activeId] : null;
            store.openTool(roughnessToolFor(meta));
          },
        },
        {
          label: "Interface Width…",
          action: () => store.openTool("interface-width"),
        },
      ],
    },
    {
      label: "Image Statistics",
      submenu: [
        {
          label: "Noise Estimate",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => store.openTool("noise"),
        },
        {
          label: "Defect Analysis…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => store.openTool("defects"),
        },
        {
          label: `Batch Profile (${store.selected.length} images)`,
          disabled: store.selected.length < 2 || !lastProfileMeasure(),
          disabledReason: "Select two or more images and draw a profile line first",
          action: () => void runBatchProfile(),
        },
      ],
    },
    {
      label: "Samples",
      submenu: [
        {
          label: "Compare Samples…",
          action: () => store.openTool("projectcompare"),
        },
      ],
    },
    {
      label: "Reconstruction",
      submenu: [
        {
          label: "Reconstruct Sinogram (FBP)…",
          disabled: !store.activeId,
          disabledReason: "Open an image first",
          action: () => {
            void (async () => {
              const v = await askParams("Reconstruct Sinogram (FBP)", [
                {
                  key: "filter",
                  label: "Filter",
                  type: "select",
                  default: "ramp",
                  options: ["ramp", "shepp-logan", "hamming", "none"],
                },
                num("output_size", "Output size (0 = auto)", 0, undefined, { min: 0, max: 8192, int: true }),
              ]);
              const id = store.activeId;
              if (!v || !id) return;
              store.setStatus("reconstructing sinogram…");
              analyzeBackProject(
                id,
                v["filter"] as "ramp" | "shepp-logan" | "hamming" | "none",
                v["output_size"] as number,
              )
                .then((meta) => {
                  store.ingestDerived([meta]);
                  store.setStatus("sinogram reconstruction done");
                })
                .catch((e: Error) =>
                  store.setStatus(`reconstruction: ${e.message}`),
                );
            })();
          },
        },
      ],
    },
  ];
}
