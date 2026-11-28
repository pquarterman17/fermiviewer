// CSV formula injection (ported from quantized). Exported CSVs carry
// dataset names and labels taken from imported files; a name such as
// `=HYPERLINK(...)` turns into a live formula in a spreadsheet. Every
// client-side CSV writer runs its TEXT cells through `csvTextCell` (OWASP:
// prefix `'` on a leading = + - @ tab CR). Numeric cells are never altered.

import { describe, expect, it } from "vitest";

import { csvTextCell, neutralizeFormula } from "./csvCell";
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
