import { afterEach, describe, expect, it, vi } from "vitest";

import { safeDownloadName, saveBlobAs } from "./downloadName";

describe("safeDownloadName", () => {
  it("keeps the extension for the name that broke Chromium", () => {
    const out = safeDownloadName('+cmd|x µ"q,z_profile.csv');
    expect(out).toBe("+cmd_x µ_q,z_profile.csv");
    expect(out.endsWith(".csv")).toBe(true);
  });

  it.each([
    ["a\\b/c:d*e?f\"g<h>i|j.csv", "a_b_c_d_e_f_g_h_i_j.csv"],
    ["tab\there\nnl\u0000.png", "tab_here_nl_.png"],
    ["x‮gpj.exe", "xgpj.exe"],
    ["..\\..\\evil.csv", "_.._evil.csv"],
  ])("replaces forbidden characters: %j", (input, expected) => {
    expect(safeDownloadName(input)).toBe(expected);
  });

  it("strips leading dots/spaces and trailing dots/spaces", () => {
    expect(safeDownloadName("  ..hidden.csv")).toBe("hidden.csv");
    expect(safeDownloadName("name. . ")).toBe("name");
    expect(safeDownloadName("name .csv")).toBe("name.csv");
    expect(safeDownloadName("a...")).toBe("a");
  });

  it("never returns an empty name and keeps a lone extension", () => {
    expect(safeDownloadName("")).toBe("download");
    expect(safeDownloadName(null)).toBe("download");
    expect(safeDownloadName(undefined)).toBe("download");
    expect(safeDownloadName("...")).toBe("download");
    expect(safeDownloadName(".csv")).toBe("download.csv");
    expect(safeDownloadName("///")).toBe("___");
  });

  it("prefixes Windows device names", () => {
    expect(safeDownloadName("CON.csv")).toBe("_CON.csv");
    expect(safeDownloadName("nul")).toBe("_nul");
    expect(safeDownloadName("console.csv")).toBe("console.csv");
  });

  it("caps the length but keeps the extension", () => {
    const out = safeDownloadName(`${"é".repeat(400)}_profile.csv`);
    expect(Array.from(out).length).toBeLessThanOrEqual(150);
    expect(out.endsWith(".csv")).toBe(true);
    expect(safeDownloadName("x".repeat(400)).length).toBe(150);
  });

  it("leaves ordinary names byte-identical", () => {
    for (const n of ["sample_01_profile.csv", "eds map (Fe).png", "µm-scan.tif.csv", "a,b.csv"]) {
      expect(safeDownloadName(n)).toBe(n);
    }
  });
});

describe("saveBlobAs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sets a sanitized download name on the anchor", () => {
    let seen = "";
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      seen = this.download;
    });
    saveBlobAs('+cmd|x µ"q,z.csv', new Blob(["a"]));
    expect(seen).toBe("+cmd_x µ_q,z.csv");
    vi.unstubAllGlobals();
  });
});

// Ratchet: every `a.download = …` outside downloadName.ts is a fixed literal
// or goes through safeDownloadName, so no helper can reintroduce a raw name.
const modules = import.meta.glob("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("download ratchet", () => {
  it("no anchor takes a raw, computed filename", () => {
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(modules)) {
      if (/\.test\.(ts|tsx)$/.test(path) || path.endsWith("/downloadName.ts")) continue;
      for (const m of src.matchAll(/\.download\s*=\s*([^;]+);/g)) {
        const rhs = m[1].trim();
        const literal = /^(["'])[^"'$]*\1$/.test(rhs);
        const bugReport = path.endsWith("/errlog.ts");
        if (!literal && !bugReport && !rhs.startsWith("safeDownloadName(")) {
          offenders.push(`${path}: ${rhs}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // not vacuous: the glob reaches components and the lib helpers
    const paths = Object.keys(modules);
    expect(paths.some((p) => p.includes("components/"))).toBe(true);
    expect(paths.length).toBeGreaterThan(100);
  });
});
