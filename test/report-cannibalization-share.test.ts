/**
 * "Pages competing for the same query" in client files. The analysis returns each page's share as a
 * percent already, so the report must not multiply it by 100 again (it showed 6000% for 60%).
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cannibalization } from "../src/analysis/opportunities.js";
import { exportReport } from "../src/reports/export.js";
import { client, fakeDeps } from "./fixtures/reports/deps.js";
import { fixtureReport } from "./fixtures/reports/report.js";

it("shows each competing page's share of impressions as a real percentage", async () => {
  const row = (path: string, impressions: number) => ({ keys: ["drain cleaning", `https://example.com${path}`], clicks: 1, impressions, ctr: 1, position: 8 });
  const top = cannibalization([row("/a", 662), row("/b", 338)], { client });
  expect(top[0]!.pages.map((p) => p.impressionShare)).toEqual([66.2, 33.8]);

  const base = fakeDeps();
  const report = await fixtureReport({}, fakeDeps({
    opportunitiesForMonth: async (...args) => ({ ...(await base.opportunitiesForMonth(...args)), cannibalization: { total: 1, top } }),
  }));
  const reportsDir = join(mkdtempSync(join(tmpdir(), "crawlmark-share-")), "reports");
  const out = await exportReport(report, { formats: ["md", "html"], reportsDir, branding: {}, version: "0.6.0", printer: async () => Buffer.from("%PDF-1.7") });
  for (const format of ["md", "html"]) {
    const text = readFileSync(out.files.find((f) => f.audience === "client" && f.format === format)!.path, "utf8").replace(/<[^>]+>/g, "");
    expect(text).toContain("Pages competing for the same query");
    expect(text).toContain("(66%)");
    expect(text).toContain("(34%)");
    expect(text).not.toMatch(/\d{4}%/);
  }
});
