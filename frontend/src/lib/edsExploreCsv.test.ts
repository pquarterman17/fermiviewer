import { describe, expect, it } from "vitest";

import { elementMapCsv, integrationRegionsCsv, spectrumCsv } from "./edsExploreCsv";
import type { EdsElementMapResult, Spectrum } from "./api";
import type { IntegrationRegion } from "./spectrum/regions";

describe("elementMapCsv", () => {
  it("writes a window/background comment header then the counts grid", () => {
    const m = {
      map: [
        [1, 2],
        [3, 4],
      ],
      shape: [2, 2],
      e_lo: 6.4,
      e_hi: 6.5,
      bg: "linear",
      total_counts: 10,
      map_meta: null,
    } as EdsElementMapResult;
    expect(elementMapCsv(m)).toBe(
      "# EDS element map 6.400-6.500 keV (linear bg)\n" +
        "1.0000,2.0000\n" +
        "3.0000,4.0000",
    );
  });
});

describe("spectrumCsv", () => {
  it("writes an energy_<units>,counts header then paired rows", () => {
    const s = {
      energy: [0, 0.01],
      counts: [5, 7],
      units: "keV",
    } as Spectrum;
    expect(spectrumCsv(s)).toBe(
      "energy_keV,counts\n0.000000,5.000000\n0.010000,7.000000",
    );
  });
});

describe("integrationRegionsCsv", () => {
  const region = (over: Partial<IntegrationRegion>): IntegrationRegion =>
    ({
      id: "r", label: "Fe", source: "Sum spectrum", eLo: 6.3, eHi: 6.5,
      bg: "linear", channels: 20, gross: 100, background: 40, net: 60,
      sigma: 12.5, fraction: 0.25, ...over,
    }) as IntegrationRegion;

  it("neutralizes formula-leading and quotes comma-bearing text cells", () => {
    const csv = integrationRegionsCsv([
      region({ label: "=HYPERLINK(\"x\")", source: "+cmd|x, \"q\"", bg: "@bg" as never }),
    ]);
    const row = csv.split("\n")[1];
    expect(row.startsWith(`"'=HYPERLINK(""x"")",6.3000,6.5000,'@bg,20,`)).toBe(true);
    expect(row.endsWith(`,"'+cmd|x, ""q"""`)).toBe(true);
  });

  it("leaves plain text and numbers byte-identical", () => {
    const row = integrationRegionsCsv([region({})]).split("\n")[1];
    expect(row).toBe(
      "Fe,6.3000,6.5000,linear,20,100.0000,40.0000,60.0000,12.5000,0.250000,Sum spectrum",
    );
  });
});
