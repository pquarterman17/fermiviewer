import { beforeAll, describe, expect, it } from "vitest";

import { expectConsoleError, expectConsoleWarning } from "./setup";

describe("shared test environment", () => {
  it("provides a quiet no-context canvas default", () => {
    const canvas = document.createElement("canvas");
    expect(canvas.getContext("2d")).toBeNull();
    expect(canvas.getContext("webgl")).toBeNull();
  });

  it("reports a dark OS and leaves other media queries to jsdom", () => {
    expect(window.matchMedia("(prefers-color-scheme: light)").matches).toBe(false);
    expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(true);
    const wide = window.matchMedia(`(min-width: ${window.innerWidth}px)`);
    const narrow = window.matchMedia(`(max-width: ${window.innerWidth - 1}px)`);
    expect(wide.matches).toBe(true);
    expect(narrow.matches).toBe(false);
    const listener = (): void => {};
    expect(() => {
      wide.addEventListener("change", listener);
      wide.removeEventListener("change", listener);
    }).not.toThrow();
  });

  it("answers negated and compound colour-scheme queries as a dark OS would", () => {
    const m = (query: string): boolean => window.matchMedia(query).matches;
    expect(m("not all and (prefers-color-scheme: dark)")).toBe(false);
    expect(m("not all and (prefers-color-scheme: light)")).toBe(true);
    expect(m("(prefers-color-scheme: dark) and (min-width: 99999px)")).toBe(false);
    expect(m("(prefers-color-scheme:light), (min-width: 1px)")).toBe(true);
    const list = window.matchMedia("(prefers-color-scheme: dark)");
    expect(list.media).toBe("(prefers-color-scheme: dark)");
  });

  it("tolerates pointer capture for a synthetic pointer, and nothing else", () => {
    const el = document.createElement("div");
    document.body.append(el);
    expect(() => el.setPointerCapture(7)).not.toThrow();
    expect(() => el.releasePointerCapture(7)).not.toThrow();
    expect(el.hasPointerCapture(7)).toBe(false);
    el.remove();
    // A failure that is not "no such active pointer" must still surface.
    const capture = Element.prototype.setPointerCapture as (this: unknown, id: number) => void;
    expect(() => capture.call({}, 7)).toThrow(/not a valid instance of Element/);
  });

  it("allows explicitly expected console output", () => {
    expectConsoleError("intentional render failure");
    expectConsoleWarning(/intentional fallback/);
    console.error("intentional render failure");
    console.warn("intentional fallback");
  });

  it("captures console output from callbacks that outlive the test body", () => {
    expectConsoleError("intentional late failure");
    setTimeout(() => console.error("intentional late failure"), 0);
  });
});

describe("whole-file console capture", () => {
  beforeAll(() => console.warn("intentional suite setup warning"));

  it("attributes suite-hook output to the first test", () => {
    expectConsoleWarning("intentional suite setup warning");
  });
});
