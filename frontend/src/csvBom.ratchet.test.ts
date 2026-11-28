// CSV downloads carry a UTF-8 BOM when they hold non-ASCII text.
//
// Excel on Windows reads a BOM-less CSV in the ANSI code page, so Å / ⁻¹ / µ
// arrive garbled. `csvBlob` (lib/csvCell.ts, the twin of the backend's
// `csv_safe.with_excel_bom`) adds the BOM only when the text needs it, so an
// ASCII file stays byte-identical. Every client-side CSV download builds its
// Blob through it. The ratchet enforces that three ways:
//   1. only lib/csvCell.ts may spell the text/csv type, in ANY quote style
//      (double, single, template literal, split across a `+`);
//   2. a generic helper call (`downloadText(...)`, `downloadBlob(...)`,
//      `saveAs(...)`) whose arguments mention csv (a .csv name or a csv mime)
//      is a leak, whatever mime it passes;
//   3. a module that names a `.csv` file AND saves a file itself (anchor
//      `.download =`, `new Blob(`, `saveAs(`) must build it with `csvBlob`.
//
// Sabotage: build any one download with `new Blob([csv], { type: 'text/csv' })`
// or `downloadText("x.csv", csv, "text/plain")` again and the ratchet names
// that file.

import { describe, expect, it } from "vitest";

import { csvBlob, withExcelBom } from "./lib/csvCell";

const modules = import.meta.glob("./**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

async function bytes(blob: Blob): Promise<number[]> {
  return [...new Uint8Array(await blob.arrayBuffer())];
}

describe("withExcelBom / csvBlob", () => {
  it("adds a BOM only for non-ASCII text, never twice", () => {
    expect(withExcelBom("a,b\n1,2\n")).toBe("a,b\n1,2\n");
    expect(withExcelBom("Q (Å^-1),R\n")).toBe("﻿Q (Å^-1),R\n");
    expect(withExcelBom("﻿µ")).toBe("﻿µ");
    expect(withExcelBom("")).toBe("");
  });

  it("writes the BOM bytes into the Blob", async () => {
    const plain = csvBlob("a,b\n");
    expect(plain.type).toBe("text/csv");
    expect(await bytes(plain)).toEqual([0x61, 0x2c, 0x62, 0x0a]);
    const accented = await bytes(csvBlob("µ\n"));
    expect(accented.slice(0, 3)).toEqual([0xef, 0xbb, 0xbf]);
    expect(accented.slice(3)).toEqual([0xc2, 0xb5, 0x0a]);
  });
});

/** The text of every call `name(...)` in `src`, balanced across lines. */
function callArgs(src: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`\\b${name}\\s*\\(`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") depth--;
    }
    out.push(src.slice(start, i - 1));
  }
  return out;
}

/** Why `src` (a non-test module other than lib/csvCell.ts) bypasses csvBlob,
 *  or [] when it does not. */
export function csvLeaks(src: string): string[] {
  const leaks: string[] = [];
  if (/text\/csv/i.test(src) || /["'`]text\/["'`]\s*\+/i.test(src)) {
    leaks.push("spells the text/csv type");
  }
  for (const helper of ["downloadText", "downloadBlob", "saveAs"]) {
    if (callArgs(src, helper).some((a) => /csv/i.test(a) && !/\bcsvBlob\(/.test(a))) {
      leaks.push(`${helper}() carries a csv file/type`);
    }
  }
  const savesItself = /\.download\s*=|\bnew Blob\(|\bsaveAs\(/.test(src);
  const namesCsvFile = /\.csv\b["'`]/i.test(src);
  if (savesItself && namesCsvFile && !/\bcsvBlob\(/.test(src)) {
    leaks.push("saves a .csv without csvBlob");
  }
  return leaks;
}

const isProd = (p: string): boolean =>
  !/\.test\.(ts|tsx)$/.test(p) && !p.endsWith("/lib/csvCell.ts") && !p.endsWith("/lib/downloadName.ts");

describe("CSV download ratchet", () => {
  it("no module bypasses csvBlob", () => {
    const offenders = Object.entries(modules)
      .filter(([p]) => isProd(p))
      .map(([p, src]) => [p, csvLeaks(src)] as const)
      .filter(([, why]) => why.length > 0);
    expect(offenders).toEqual([]);
  });

  it("the detector catches the evasions it exists for", () => {
    expect(csvLeaks("new Blob([c], { type: 'text/csv' })")).not.toEqual([]);
    expect(csvLeaks("new Blob([c], { type: `text/csv;charset=utf-8` })")).not.toEqual([]);
    expect(csvLeaks('const t = "text/" + "csv";')).not.toEqual([]);
    expect(csvLeaks('new Blob([c], { type: "TEXT/CSV" })')).not.toEqual([]);
    expect(csvLeaks('downloadText("out.csv", csv, "text/plain")')).not.toEqual([]);
    expect(csvLeaks('downloadText(\n  `${base}.csv`,\n  tableToCsv(a, b),\n  mime)')).not.toEqual([]);
    expect(csvLeaks('downloadBlob(name, blob, "application/csv")')).not.toEqual([]);
    expect(csvLeaks('const n = "a.csv"; a.download = n; a.click();')).not.toEqual([]);
    expect(csvLeaks('a.download = "x.csv"; new Blob([csvBlob(t)])')).toEqual([]);
    expect(csvLeaks('downloadBlob(name, csvBlob(text))')).toEqual([]);
    expect(csvLeaks('downloadText("a.json", j, "application/json")')).toEqual([]);
    expect(csvLeaks('downloadCsv(`${b}.csv`, csv)')).toEqual([]);
  });

  it("is not vacuous: the CSV downloads go through csvBlob", () => {
    const users = Object.entries(modules).filter(
      ([p, src]) => isProd(p) && /\bcsvBlob\(/.test(src),
    );
    expect(users.length).toBeGreaterThanOrEqual(6);
  });
});
