// CSV formula injection (ported from quantized). Exported CSVs carry
// dataset names and labels taken from imported files; a name such as
// `=HYPERLINK(...)` turns into a live formula in a spreadsheet. Every
// client-side CSV writer runs its TEXT cells through `csvTextCell` (OWASP:
// prefix `'` on a leading = + - @ tab CR) and its `# key: value` provenance
// lines through `csvCommentText` (no line break can start a row of its own).
// Numeric cells are never altered. The tests below pin this for the
// serializers that build their rows by hand (the rest go via tableToCsv).

import { describe, expect, it } from "vitest";

import { csvCommentText, csvTextCell, neutralizeFormula } from "./csvCell";
import { edsFitReportToCsv, eelsFitReportToCsv } from "./spectrum/fitReport";
import { eelsQuantToCsv } from "./eelsQuantCsv";
import { grainsToCsv } from "./grainsCsv";
import { profileToCsv } from "./profileCsv";
import { tableToCsv } from "./resultsExport";

const EVIL = '=HYPERLINK("http://evil.invalid","x")';

describe("neutralizeFormula / csvTextCell", () => {
  it.each([EVIL, "+SUM(A1)", "-2+3", "@SUM(1)", "\t=1", "\r=1", "-"])("prefixes %j", (text) => {
    expect(neutralizeFormula(text)).toBe(`'${text}`);
  });

  it.each(["-1.5", "+2", "-3e-4", "Moment", "T (K)", ""])("leaves %j untouched", (text) => {
    expect(neutralizeFormula(text)).toBe(text);
  });

  it("quotes after neutralizing", () => {
    expect(csvTextCell("=1,2")).toBe(`"'=1,2"`);
    expect(csvTextCell("plain")).toBe("plain");
  });
});

describe("results export", () => {
  it("escapes text cells and headers, never number cells", () => {
    const csv = tableToCsv([EVIL, "n"], [["@grp", -1.5], ["-1.5", 2]]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe(`"'=HYPERLINK(""http://evil.invalid"",""x"")",n`);
    expect(lines).toContain("'@grp,-1.5");
    expect(lines).toContain("-1.5,2");
  });
});

describe("csvCommentText", () => {
  it("collapses line breaks so a name cannot escape a # comment line", () => {
    expect(csvCommentText("a\r\n=1+1\u2028b")).toBe("a =1+1 b");
    expect(csvCommentText("plain")).toBe("plain");
  });

  it("holds for provenance headers and hand-built writers", () => {
    const name = "x\n=cmd|' /C calc'!A0";
    const t = tableToCsv(["a"], [[1]], { imageName: name, analysis: name });
    expect(t.split("\n").every((l) => l.startsWith("#") || l === "a" || l === "1" || l === "")).toBe(true);
    const eels = eelsQuantToCsv(
      { elements: ["=C", "O"], atomic_percent: [1, 2], intensity: [1, 2], sigma: [1, 2] } as never,
      { imageName: name },
    );
    expect(eels.split("\n").filter((l) => l.startsWith("=") || l.startsWith("'=cmd"))).toEqual([]);
    expect(eels).toContain("'=C,");
    const fit = eelsFitReportToCsv(
      { fit_range: [1, 2], reduced_chi2: 1, r_squared: 1, success: true,
        edges: [{ element: "-Fe", shell: "@L", onset_ev: 1, amplitude: 1, amplitude_error: 1, atomic_percent: 1, atomic_percent_error: 1 }] } as never,
      { imageName: name },
    );
    expect(fit).toContain("'-Fe,'@L,");
    expect(fit.split("\n").some((l) => l.startsWith("=cmd"))).toBe(false);
    const eds = edsFitReportToCsv(
      { energy: [0, 1], reduced_chi2: 1, r_squared: 1, success: true, quant: null,
        elements: [{ symbol: "+Fe", line: "Ka", energy_kev: 6.4, net_area: 1, net_area_error: 1 }] } as never,
      { imageName: name },
    );
    expect(eds).toContain("'+Fe,Ka,");
    const grains = grainsToCsv(
      { n_grains: 0, mean_diameter_px: 1, n_triple_junctions: 0, boundary_network_px: 1,
        areas_px: [], perimeters_px: [], eccentricity: [], height_above_base: [1], volume: [1],
        height_unit: "=nm", volume_unit: "nm^3" } as never,
      { imageName: name, method: name },
    );
    expect(grains).toContain("height_=nm,");
    expect(grains.split("\n").some((l) => l.startsWith("=cmd"))).toBe(false);
    const prof = profileToCsv(
      { reduce: "mean", dist: [0], intensity: [1], length: 1, unit: "nm" } as never,
      { imageName: name, pixelSize: 1, pixelUnit: "nm,x", kind: "profile" },
    );
    expect(prof).toContain('"position_nm,x"');
    expect(prof.split("\n").some((l) => l.startsWith("=cmd"))).toBe(false);
  });
});
