/**
 * Release 0.6.0: the ai_search section and the branded cross-check through runTemplate, every file format and
 * monthly_report. Fixture data only (example.com); no network, no Chrome.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscAiRow, GscQueryOptions, GscRow } from "../src/providers/gsc.js";
import type { AiSearchData, BrandedSplitData } from "../src/reports/report-types.js";
import { exportReport } from "../src/reports/export.js";
import { BUILTIN_TEMPLATES } from "../src/reports/templates/builtin.js";
import { planRun } from "../src/reports/templates/run.js";
import { getReportTemplate } from "../src/reports/templates/service.js";
import { validateTemplateText } from "../src/reports/templates/schema.js";
import * as data from "./fixtures/reports/data.js";
import { client, fakeDeps } from "./fixtures/reports/deps.js";
import { fixtureReport } from "./fixtures/reports/report.js";

const m = vi.hoisted(() => ({ gscQuery: vi.fn(), gscTotals: vi.fn(), gscAiQuery: vi.fn() }));
vi.mock("../src/providers/gsc.js", () => m);
vi.mock("../src/providers/ga4.js", async () => {
  const d = await import("./fixtures/reports/data.js");
  return { ga4OrganicSummary: async (c: unknown, r: never) => d.ga4OrganicSummary(c, r), ga4TopLandingPages: async () => [], ga4HostnameBreakdown: async () => ({ excludedSessions: 0, excluded: [] }) };
});
vi.mock("../src/lib/gsc-monthly.js", async (orig) => ({
  ...(await orig<object>()),
  fillGscMonths: vi.fn(async () => ({ filled: [], revalidated: [], skipped: [], failed: [] })),
  windowStart: () => "2025-06-28",
}));
const { monthlyReport } = await import("../src/reports/monthly.js");

beforeEach(() => {
  m.gscQuery.mockReset().mockImplementation(async (c: unknown, o: GscQueryOptions) => data.gscQuery(c, o));
  m.gscTotals.mockReset().mockImplementation(async (c: unknown, r: never) => data.gscTotals(c, r));
  m.gscAiQuery.mockReset().mockImplementation(async (c: unknown, o: GscQueryOptions) => data.gscAiQuery(c, o));
});

const TITLE = "AI search performance";
const section = <T>(r: Awaited<ReturnType<typeof fixtureReport>>, type: string) => r.sections.find((s) => s.type === type) as { status: string; reason?: string; error?: string; data: T } | undefined;
/** Google's classification rows for the branded cross-check; everything else is the fixture. */
const withGoogle = (rows: GscRow[] | Error) => ({
  gscQuery: async (c: unknown, o: GscQueryOptions) => {
    if (o.dimensions?.[0] !== "brandedClassification") return data.gscQuery(c, o);
    if (rows instanceof Error) throw rows;
    return rows;
  },
});
const g = (key: string, clicks: number): GscRow => ({ keys: [key], clicks, impressions: clicks * 10, ctr: 10, position: 2 });

const xmlOf = async (path: string, re: RegExp) => {
  const zip = await JSZip.loadAsync(readFileSync(path));
  return (await Promise.all(Object.keys(zip.files).filter((n) => re.test(n)).map((n) => zip.file(n)!.async("string")))).join("\n");
};
async function files(report: Awaited<ReturnType<typeof fixtureReport>>, extra = {}) {
  const printer = vi.fn(async (_html: string) => Buffer.from("%PDF-1.7"));
  const out = await exportReport(report, { formats: ["md", "html", "docx", "pdf", "pptx", "gdocs"], reportsDir: join(mkdtempSync(join(tmpdir(), "crawlmark-aisearch-")), "reports"), branding: {}, version: "0.6.0", printer, ...extra });
  const client = out.files.filter((f) => f.audience === "client");
  const path = (f: string) => client.find((x) => x.format === f)!.path;
  const strip = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&apos;|&#39;|&#x27;/g, "'").replace(/\s+/g, " ");
  const internal = out.files.find((f) => f.audience === "internal");
  return {
    out,
    internal: internal ? readFileSync(internal.path, "utf8") : undefined,
    text: {
      md: readFileSync(path("md"), "utf8"),
      html: strip(readFileSync(path("html"), "utf8")),
      pdf: strip(printer.mock.calls[0]![0]),
      docx: strip(await xmlOf(path("docx"), /word\/.*\.xml$/)),
      gdocs: strip(await xmlOf(path("gdocs"), /word\/.*\.xml$/)),
      pptx: strip(await xmlOf(path("pptx"), /ppt\/(slides|notesSlides|charts)\/.*\.xml$/)),
    },
  };
}

describe("ai_search section", () => {
  it("validates (limit only) and is on by default next to the search sections in monthly, quarterly and yearly", () => {
    const t = (s: string) => validateTemplateText(`version: 1\ntemplates:\n  t:\n    title: T\n    sections: [${s}]\n`, { today: new Date("2026-10-13T12:00:00Z") });
    expect(t("{ id: ai-search, type: ai_search, limit: 20 }").errors).toEqual([]);
    expect(t("{ id: ai-search, type: ai_search, limit: 101 }").valid).toBe(false);
    expect(t("{ id: ai-search, type: ai_search, query: x }").valid).toBe(false);
    for (const id of ["monthly", "quarterly", "yearly"]) {
      const i = BUILTIN_TEMPLATES[id]!.sections.findIndex((s) => s.type === "ai_search");
      expect(BUILTIN_TEMPLATES[id]!.sections[i]).toEqual({ id: "ai-search", type: "ai_search" });
      expect(["search_overview", "branded_split"]).toContain(BUILTIN_TEMPLATES[id]!.sections[i - 1]!.type);
    }
  });

  it("shows totals, share, trend and pages in every format, in plain words", async () => {
    const report = await fixtureReport({});
    expect(section<AiSearchData>(report, "ai_search")).toMatchObject({ status: "ok", data: { current: { clicks: 28, impressions: 2400 }, share: { clicks: 2.5, impressions: 12 }, daily: { comparedWith: "previous_period" } } });
    const { text } = await files(report);
    for (const [f, s] of Object.entries(text)) {
      expect(s, f).toContain(TITLE);
      expect(s, f).toContain("Clicks from AI features");
      expect(s, f).toContain("Share of all search clicks");
      expect(s, f).toContain("2.5%");
      expect(s, f).toContain("/blog/water-heaters");
    }
    for (const f of ["md", "html", "docx", "pdf", "gdocs"] as const) {
      expect(text[f], f).toContain("part of the site's search totals, not extra to them");
      expect(text[f], f).toContain("Not compared with September 2025: Google's AI search data starts on 18 May 2026.");
    }
    const part = text.md.slice(text.md.indexOf(`## ${TITLE}`)).split(/\n## /)[1] ?? text.md.slice(text.md.indexOf(`## ${TITLE}`));
    expect(part).not.toMatch(/position|ranking/i);
  });

  it("is left out of the files when there are no impressions", async () => {
    const report = await fixtureReport({}, fakeDeps({ gscAiQuery: async () => [{ keys: [], clicks: 0, impressions: 0, ctr: 0 }] }));
    expect(section(report, "ai_search")!.status).toBe("ok");
    const { text } = await files(report);
    expect(text.md).not.toContain(`## ${TITLE}`);
    expect(text.pptx).not.toContain("AI features");
    // Listed as left out, like any other section with no data.
    expect(text.pptx).toMatch(/Not included this time[^.]*AI search performance/);
  });

  it("a period that starts before 18 May 2026 is labelled partial, with no share", async () => {
    const report = await fixtureReport({ template: "quarterly", month: undefined, quarter: "2026-Q2", include: [] } as never);
    expect(section<AiSearchData>(report, "ai_search")).toMatchObject({ status: "ok", data: { partial: true, share: null } });
    const { text } = await files(report);
    expect(text.md).toContain("These figures cover 18 May 2026 onward");
    expect(text.md).not.toContain("Share of all search clicks");
  });

  it("is unavailable for a period that ended before the data starts", async () => {
    const s = section(await fixtureReport({ month: "2026-04" }), "ai_search")!;
    expect(s).toMatchObject({ status: "unavailable", reason: expect.stringContaining("18 May 2026") });
    const { text } = await files(await fixtureReport({ month: "2026-04" }));
    expect(text.md).not.toContain(`## ${TITLE}`);
  });

  it("a failure stays in its own section", async () => {
    const report = await fixtureReport({}, fakeDeps({ gscAiQuery: async () => { throw new Error("HTTP 500 secret detail"); } }));
    expect(section(report, "ai_search")).toMatchObject({ status: "error", error: expect.stringContaining("HTTP 500") });
    expect(report.sections.filter((s) => s.status === "error")).toHaveLength(1);
    expect((await files(report)).text.md).not.toContain("secret detail");
  });

  it("says excluded searches are included when the client leaves some out", async () => {
    const report = await fixtureReport({}, fakeDeps(), { ...client, gscExcludeQueries: ["example login"] });
    expect((await files(report)).text.md).toContain("Google can't leave them out here");
  });

  it("shows page addresses from the data as text, never as links", async () => {
    const rows: GscAiRow[] = [{ keys: ["https://evil.example/<script>alert(1)</script>"], clicks: 1, impressions: 10, ctr: 10 }];
    const report = await fixtureReport({}, fakeDeps({ gscAiQuery: async (c, o) => (o.dimensions?.[0] === "page" ? rows : data.gscAiQuery(c, o)) }));
    const { out } = await files(report);
    const html = readFileSync(out.files.find((f) => f.format === "html")!.path, "utf8");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain('href="https://evil.example');
  });

  it("runs from a template file with its own limit", async () => {
    const homeDir = mkdtempSync(join(tmpdir(), "crawlmark-aisearch-home-"));
    mkdirSync(join(homeDir, "config"));
    writeFileSync(join(homeDir, "config", "report-templates.yaml"), "version: 1\ntemplates:\n  ai:\n    title: AI\n    sections: [{ id: x, type: ai_search, limit: 1 }]\n");
    const report = await fixtureReport({ homeDir, template: "ai", include: [] });
    expect(section<AiSearchData>(report, "ai_search")!.data.pages).toHaveLength(1);
  });
});

describe("a template file from before 0.6.0", () => {
  // Its own monthly replaces the builtin one and has no ai-search section.
  const OLD = "version: 1\ntemplates:\n  monthly:\n    title: Monthly SEO report\n    period: { range: last_month }\n    compare: [previous_period, previous_year]\n    sections:\n      - { id: search, type: search_overview, metrics: [clicks, impressions, ctr, position] }\n      - { id: brand, type: branded_split }\n      - { id: cwv, type: core_web_vitals_history, optional: true }\n";
  const prompt = readFileSync(new URL("../src/prompts/templates/monthly-report-writeup.md", import.meta.url), "utf8");
  const AI_TEXT = "Google's AI features brought 28 clicks.";
  /** What the prompt says to do: the ai-search key only when the template has that section, else under search. */
  const narrativeFor = (homeDir: string) => {
    const ids = getReportTemplate(homeDir, "monthly", client.slug).template.sections.map((s) => s.id);
    return { summary: "A strong month.", sections: ids.includes("ai-search") ? { search: "Clicks rose.", "ai-search": AI_TEXT } : { search: `Clicks rose.\n\n${AI_TEXT}` } };
  };

  it("the write-up prompt checks the template's sections and never passes include", () => {
    expect(prompt).not.toMatch(/include:/);
    expect(prompt).toContain("get_report_template");
    expect(prompt).toContain("- { id: ai-search, type: ai_search }");
  });

  it.each([["the old file", OLD, false], ["the builtin", undefined, true]])("%s plans and exports monthly with the prompt's narrative", async (_n, yaml, hasSection) => {
    const homeDir = mkdtempSync(join(tmpdir(), "crawlmark-aisearch-old-"));
    if (yaml) {
      mkdirSync(join(homeDir, "config"));
      writeFileSync(join(homeDir, "config", "report-templates.yaml"), yaml);
    }
    const plan = planRun(client, { homeDir, template: "monthly", month: "2026-09" });
    expect(plan.loaded.files.global.valid).toBe(true);
    expect(plan.sections.some((s) => s.id === "ai-search")).toBe(hasSection);
    const report = await fixtureReport({ homeDir, template: "monthly", include: [] });
    const { text } = await files(report, { narrative: narrativeFor(homeDir) });
    expect(text.md).toContain("brought 28 clicks");
    expect(text.md.includes(`## ${TITLE}`)).toBe(hasSection);
  });
});

describe("branded cross-check in reports", () => {
  const DISAGREE = [g("BRANDED", 900), g("NON_BRANDED", 100)];

  it("a disagreement goes to the internal notes file and no client file, with or without commentary", async () => {
    const report = await fixtureReport({}, fakeDeps(withGoogle(DISAGREE)));
    const split = section<BrandedSplitData>(report, "branded_split")!.data;
    expect(split.googleSplit).toMatchObject({ available: true, brandedShareOfClicks: 90, internalNote: expect.any(String) });
    for (const extra of [{}, { narrative: { summary: "A strong month.", sections: { brand: { client: "Held.", internal: "Mine too." } } } }]) {
      const { text, internal } = await files(report, extra);
      expect(internal).toContain("90.0%");
      expect(internal).toContain("review-brand-terms");
      if ("narrative" in extra) expect(internal).toContain("Mine too.");
      for (const [f, s] of Object.entries(text)) {
        expect(s, f).not.toContain("90.0%");
        expect(s, f).not.toMatch(/review-brand-terms|Google classes/);
      }
    }
  });

  it.each([
    ["available and close", [g("branded", 40), g("non-branded", 60)]],
    ["empty", []],
    ["failing", new Error("HTTP 400 classification")],
  ])("%s: client files are the same as without it, and there is no internal file", async (_n, rows) => {
    const base = await files(await fixtureReport());
    const report = await fixtureReport({}, fakeDeps(withGoogle(rows as GscRow[] | Error)));
    const { text, internal, out } = await files(report);
    expect(internal).toBeUndefined();
    expect(out.warnings.join()).not.toContain("classification");
    expect(text).toEqual(base.text);
    expect(section(report, "branded_split")!.status).toBe("ok");
  });
});

describe("monthly_report", () => {
  type Out = { search: Record<string, any> };
  const run = async (c: object = client) => (await monthlyReport(c as never, { month: "2026-09" })) as unknown as Out;

  it("has search.aiFeatures without daily rows, and search.googleSplit", async () => {
    m.gscQuery.mockImplementation(withGoogle([g("BRANDED", 900), g("NON_BRANDED", 100)]).gscQuery as never);
    const r = await run();
    expect(r.search.aiFeatures).toMatchObject({ current: { clicks: 28 }, share: { clicks: 2.5 }, vsPreviousYear: null });
    expect(r.search.aiFeatures).not.toHaveProperty("daily");
    expect(r.search.googleSplit).toMatchObject({ available: true, internalNote: expect.stringContaining("review-brand-terms") });
  });

  it("a failing AI or classification request changes nothing else", async () => {
    const good = await run();
    m.gscAiQuery.mockRejectedValue(new Error("AI down"));
    m.gscQuery.mockImplementation(withGoogle(new Error("class down")).gscQuery as never);
    const bad = await run();
    expect(bad.search.aiFeatures).toEqual({ error: "AI down" });
    expect(bad.search.googleSplit).toMatchObject({ available: false, reason: expect.stringContaining("class down") });
    const strip = (o: Out) => ({ ...o, search: { ...o.search, aiFeatures: 0, googleSplit: 0 } });
    expect(strip(bad)).toEqual(strip(good));
  });

  it("AI figures survive the overall totals failing", async () => {
    m.gscTotals.mockRejectedValue(new Error("totals down"));
    const r = await run();
    expect(r.search).toMatchObject({ error: "totals down", aiFeatures: { current: { clicks: 28 } } });
  });
});
