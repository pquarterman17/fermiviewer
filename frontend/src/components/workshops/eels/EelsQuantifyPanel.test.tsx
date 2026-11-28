// E0 / beta are numeric fields bound to parent state: clearing one mid-edit
// must not snap it to the fallback (the old `Number(text) || 200` did).

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { useEelsQuantMapJob } from "../useEelsQuantMapJob";
import EelsQuantifyPanel from "./EelsQuantifyPanel";

function Harness({ onE0 }: { onE0?: (v: number) => void }) {
  const [e0, setE0] = useState(200);
  const [beta, setBeta] = useState(10);
  return (
    <EelsQuantifyPanel
      tab="Quantify"
      isCube={false}
      e0Kv={e0}
      setE0Kv={(v) => {
        onE0?.(v);
        setE0(v);
      }}
      betaMrad={beta}
      setBetaMrad={setBeta}
      quantMethod="powerlaw"
      setQuantMethod={() => {}}
      addEdge={() => {}}
      edges={[]}
      setEdges={() => {}}
      runQuantify={() => {}}
      quantMapJob={{ run: () => {}, busy: false, progress: null } as unknown as ReturnType<typeof useEelsQuantMapJob>}
      runModelFit={() => {}}
      runModelFitMaps={() => {}}
      runElnes={() => {}}
      fitResult={null}
      elnes={null}
      quant={null}
      meta={null}
      activeId={null}
      setStatus={() => {}}
    />
  );
}

const field = (i: number) => screen.getAllByRole("spinbutton")[i] as HTMLInputElement;

describe("EelsQuantifyPanel numeric fields", () => {
  it("clearing E0 mid-edit leaves the field empty instead of snapping to 200", () => {
    render(<Harness />);
    fireEvent.focus(field(0));
    fireEvent.change(field(0), { target: { value: "" } });
    expect(field(0).value).toBe("");
    fireEvent.change(field(0), { target: { value: "3" } });
    expect(field(0).value).toBe("3");
  });

  it("clearing beta mid-edit leaves the field empty instead of snapping to 10", () => {
    render(<Harness />);
    fireEvent.focus(field(1));
    fireEvent.change(field(1), { target: { value: "" } });
    expect(field(1).value).toBe("");
  });

  it("commits a typed value on blur and reverts an empty one", () => {
    const onE0 = vi.fn();
    render(<Harness onE0={onE0} />);
    fireEvent.focus(field(0));
    fireEvent.change(field(0), { target: { value: "300" } });
    fireEvent.blur(field(0));
    expect(onE0).toHaveBeenCalledWith(300);
    expect(field(0).value).toBe("300");

    onE0.mockClear();
    fireEvent.focus(field(0));
    fireEvent.change(field(0), { target: { value: "" } });
    fireEvent.blur(field(0));
    expect(onE0).not.toHaveBeenCalled();
    expect(field(0).value).toBe("300");
  });
});
