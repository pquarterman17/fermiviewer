// Status-bar image cycler (email 2026-07-02 "add buttons to cycle images
// too"): ‹ N / M › prev/next flanking the position counter, shown only when
// more than one image is open.

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { ImageMeta } from "../../lib/api";
import { useConnection } from "../../lib/lifecycle";
import { useViewer } from "../../store/viewer";
import StatusBar from "./StatusBar";

const meta = (name: string): ImageMeta =>
  ({
    id: name,
    name,
    kind: "image",
    shape: [10, 10],
    dtype: "uint8",
    pixel_size: null,
    pixel_unit: "px",
    meta: {},
  }) as unknown as ImageMeta;

beforeEach(() => {
  useViewer.setState({
    activeId: "a",
    order: ["a", "b", "c"],
    images: { a: meta("a"), b: meta("b"), c: meta("c") },
    selected: ["a"],
    selectedMeasure: null,
  });
});

describe("StatusBar image cycler", () => {
  it("shows prev/next around the N / M counter with >1 image", () => {
    render(<StatusBar />);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Previous image" }).querySelector("svg.fvd-icon"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Next image" })).toBeVisible();
  });

  it("steps the active image (next, prev, and wrap)", () => {
    render(<StatusBar />);
    fireEvent.click(screen.getByRole("button", { name: "Next image" })); // a -> b
    expect(useViewer.getState().activeId).toBe("b");
    fireEvent.click(screen.getByRole("button", { name: "Previous image" })); // b -> a
    expect(useViewer.getState().activeId).toBe("a");
    fireEvent.click(screen.getByRole("button", { name: "Previous image" })); // a -> c (wraps)
    expect(useViewer.getState().activeId).toBe("c");
  });

  it("hides the cycler when only one image is open", () => {
    useViewer.setState({ order: ["a"], activeId: "a", images: { a: meta("a") } });
    render(<StatusBar />);
    expect(screen.getByText("1 / 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Previous image" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull();
  });
});

describe("StatusBar live region", () => {
  it("announces status messages politely", () => {
    useViewer.setState({ status: "Saved export.png" });
    render(<StatusBar />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Saved export.png");
    expect(region).toHaveAttribute("aria-live", "polite");
  });
});

describe("StatusBar session expiry", () => {
  beforeEach(() => {
    useConnection.setState({ connected: true, sessionExpired: false });
  });

  it("reads connected while the session is good", () => {
    render(<StatusBar />);
    expect(screen.getByText("connected")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a persistent relaunch message and stops claiming to be connected", () => {
    useConnection.setState({ connected: true, sessionExpired: true });
    render(<StatusBar />);
    expect(screen.getByRole("alert")).toHaveTextContent("Session expired — relaunch FermiViewer");
    expect(screen.getByText("session expired")).toBeInTheDocument();
    expect(screen.queryByText("connected")).toBeNull();
  });
});

describe("StatusBar message", () => {
  it("keeps the live region, truncates via a class, and carries the full text in title", () => {
    const long = "load failed: ".concat("x".repeat(300));
    useViewer.setState({ status: long });
    render(<StatusBar />);
    const msg = screen.getByRole("status");
    expect(msg).toHaveAttribute("aria-live", "polite");
    expect(msg).toHaveClass("fvd-statusbar-msg");
    expect(msg).toHaveAttribute("title", long);
  });
});
