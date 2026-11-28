import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useViewer } from "../../store/viewer";
import { expectConsoleError } from "../../test/setup";

// The first import of the chunk fails (a blip), every later one succeeds.
const attempts = vi.hoisted(() => ({ n: 0 }));
vi.mock("./PrefsWindow", async () => {
  attempts.n += 1;
  if (attempts.n === 1) throw new Error("Failed to fetch dynamically imported module");
  return { default: () => <div>prefs body</div> };
});

import LazyOverlays from "./LazyOverlays";

describe("LazyOverlays retry", () => {
  beforeEach(() => {
    useViewer.setState({ prefsOpen: false });
  });

  it("loads a dialog on reopen after its chunk failed once", async () => {
    expectConsoleError("using the error boundary you provided, ChunkBoundary");
    expectConsoleError("Preferences failed to load");
    render(<LazyOverlays />);

    act(() => useViewer.setState({ prefsOpen: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Preferences failed to load");

    act(() => useViewer.setState({ prefsOpen: false }));
    act(() => useViewer.setState({ prefsOpen: true }));
    expect(await screen.findByText("prefs body")).toBeInTheDocument();
  });
});
