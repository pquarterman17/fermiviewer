import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useViewer } from "../../store/viewer";
import Inspector from "./Inspector";

vi.mock("../workshops/EelsWorkshop", () => ({
  default: () => <div>EELS content</div>,
}));
vi.mock("../workshops/DiffractionWorkshop", () => ({
  default: () => <div>Diffraction content</div>,
}));

const cube: ImageMeta = {
  id: "cube",
  name: "cube.dm4",
  kind: "spectrum_image",
  shape: [8, 8, 128],
  dtype: "float32",
  pixel_size: 1,
  pixel_unit: "nm",
  value_unit: "",
  n_channels: 128,
  energy_first: 0,
  energy_last: 12.7,
  energy_units: "keV",
  stage_tilt_deg: null,
  meta: {},
};

beforeEach(() => {
  useViewer.setState({
    images: { cube },
    order: ["cube"],
    activeId: "cube",
    tools: [],
    toolsLayout: "cards",
  });
});

describe("Inspector Elemental launcher", () => {
  it("opens the authoritative workspace instead of mounting a duplicate", () => {
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "Elemental" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Open Elemental Analysis" }),
    );
    expect(useViewer.getState().tools).toEqual([
      expect.objectContaining({ kind: "eds" }),
    ]);
    expect(
      screen.getByText(/open together in\s+the Elemental Analysis window/),
    ).toBeVisible();
  });

  it("launches rather than mounting for EELS too, which used to differ", () => {
    // The EELS inspector tab mounted a full second workshop while EDS only
    // launched one — the asymmetry the merged workspace removes.
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "Elemental" }));
    expect(screen.queryByRole("tablist", { name: "EELS workflow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "EELS" })).toBeNull();
  });
});

describe("Inspector AFM identity", () => {
  it("promotes the scan channel to a labelled metadata row", () => {
    const afm: ImageMeta = {
      ...cube,
      id: "afm",
      name: "scan.spm",
      kind: "image",
      shape: [8, 8],
      n_channels: null,
      meta: { parser: "nanoscope", channel_label: "Height (retrace)" },
    };
    useViewer.setState({ images: { afm }, order: ["afm"], activeId: "afm" });
    render(<Inspector />);
    expect(screen.getByText("Channel")).toBeInTheDocument();
    expect(screen.getByText("Height (retrace)")).toBeInTheDocument();
  });
});

describe("Inspector unified tools layout", () => {
  it("keeps profile options, overlay style and tilt correction available", () => {
    const img: ImageMeta = { ...cube, id: "img", kind: "image", shape: [8, 8], n_channels: null };
    useViewer.setState({
      images: { img },
      order: ["img"],
      activeId: "img",
      toolsLayout: "unified",
    });
    render(<Inspector />);
    // the unified ToolsBrowser replaces the Measure tool list...
    expect(screen.queryByPlaceholderText("Filter measure tools…")).toBeNull();
    // ...but the cards that only MeasurePanel renders must survive
    expect(screen.getAllByText("Profile options").length).toBeGreaterThan(0);
    expect(screen.getByText("Overlay style")).toBeInTheDocument();
    expect(screen.getAllByText(/Tilt correction/i).length).toBeGreaterThan(0);
  });
});

describe("Inspector width grip", () => {
  beforeEach(() => {
    document.documentElement.style.setProperty("--right-w", "300px");
  });
  const width = () => document.documentElement.style.getPropertyValue("--right-w");

  it("is a focusable separator that widens and narrows with the arrow keys", () => {
    render(<Inspector />);
    const grip = screen.getByRole("separator", { name: "Resize inspector" });
    expect(grip).toHaveAttribute("tabindex", "0");
    expect(grip).toHaveAttribute("aria-valuenow", "300");
    // The inspector sits on the right, so ArrowLeft drags its edge left: wider.
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    expect(width()).toBe("316px");
    expect(grip).toHaveAttribute("aria-valuenow", "316");
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(width()).toBe("284px");
  });

  it("stops at the width limits", () => {
    document.documentElement.style.setProperty("--right-w", "520px");
    render(<Inspector />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize inspector" }), {
      key: "ArrowLeft",
    });
    expect(width()).toBe("520px");
  });
});
