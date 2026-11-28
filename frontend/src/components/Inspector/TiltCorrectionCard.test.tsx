import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { useViewer } from "../../store/viewer";
import TiltCorrectionCard from "./TiltCorrectionCard";

function Harness({ id }: { id: string }) {
  const tilt = useViewer((s) => s.tilts[id] ?? null);
  const setTilt = useViewer((s) => s.setTilt);
  return <TiltCorrectionCard activeId={id} tilt={tilt} setTilt={setTilt} />;
}

const angle = () => document.querySelector<HTMLInputElement>('input[type="number"]')!;

beforeEach(() => {
  useViewer.setState({ tilts: {} });
});

describe("TiltCorrectionCard angle field", () => {
  it("Enter on an out-of-range value shows the clamped stored value", async () => {
    const user = userEvent.setup();
    useViewer.setState({ tilts: { a: { angle: 89.9, axis: "Y", geometry: "cross-section" } } });
    render(<Harness id="a" />);
    fireEvent.click(screen.getByText("Tilt correction"));
    await user.clear(angle());
    await user.type(angle(), "120{Enter}");
    expect(useViewer.getState().tilts.a?.angle).toBe(89.9);
    expect(angle().value).toBe("89.9");
  });

  it("a draft does not leak onto another image with an equal value", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness id="a" />);
    fireEvent.click(screen.getByText("Tilt correction"));
    await user.clear(angle());
    await user.type(angle(), "30");
    rerender(<Harness id="b" />);
    expect(angle().value).toBe("0");
    expect(useViewer.getState().tilts.b).toBeUndefined();
  });
});
