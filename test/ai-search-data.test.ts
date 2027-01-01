/**
 * Release 0.6.0: the AI search figures (aiSearchData) and Google's branded split cross-check. Pure apart from injected
 * queries, so nothing reaches the network.
 */
import { describe, expect, it, vi } from "vitest";
import type { GscAiRow, GscQueryOptions, GscRow } from "../src/providers/gsc.js";
import { brandDisagreementNote, parseGoogleSplit } from "../src/analysis/branded.js";
import { aiSearchData, AiSearchNoDataError, type AiSearchDeps } from "../src/reports/ai-search.js";
import { brandedSplitFor, googleSplitFor } from "../src/reports/monthly.js";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const month = (m: string, end: number) => ({ startDate: `${m}-01`, endDate: `${m}-${end}` });
const SEP = month("2026-09", 30);
const AUG = month("2026-08", 31);
const SEP25 = month("2025-09", 30);
const client = (gscExcludeQueries: string[] = []) => ({ slug: "example.com", domain: "example.com", name: "Example Co", brandTerms: ["example co"], gscExcludeQueries }) as never;
const ai = (keys: string[], clicks: number, impressions: number): GscAiRow => ({ keys, clicks, impressions, ctr: impressions ? Number(((clicks / impressions) * 100).toFixed(2)) : 0 });
const gsc = (keys: string[], clicks: number, impressions: number): GscRow => ({ ...ai(keys, clicks, impressions), position: 3 });

function deps(over: { ai?: (o: GscQueryOptions) => GscAiRow[]; overall?: (o: GscQueryOptions) => GscRow[]; now?: number } = {}) {
  const aiQuery = vi.fn(async (_c: unknown, o: GscQueryOptions) =>
    over.ai
      ? over.ai(o)
      : o.dimensions?.[0] === "page"
        ? [ai(["https://example.com/a"], 15, 900), ai(["https://example.com/b"], 9, 700)]
        : o.dimensions?.[0] === "date"
          ? [ai([o.startDate], 1, 40), ai([o.endDate], 2, 60)]
          : [o.startDate === "2026-08-01" ? ai([], 10, 1000) : ai([], 20, 1500)],
  );
  const query = vi.fn(async (_c: unknown, o: GscQueryOptions) => (over.overall ? over.overall(o) : [gsc([], 400, 20_000)]));
  return { aiQuery, query, now: over.now ?? NOW } satisfies AiSearchDeps & Record<string, unknown>;
}
const run = (d: AiSearchDeps, over: Partial<Parameters<typeof aiSearchData>[1]> = {}, c = client()) =>
  aiSearchData(c, { current: SEP, comparisons: { previous_period: AUG, previous_year: SEP25 }, pageLimit: 10, ...over }, d);

describe("aiSearchData", () => {
  it("gives totals, the comparison, the share of all search and the top pages", async () => {
    const d = deps();
    const r = await run(d);
    expect(r).toMatchObject({
      current: { clicks: 20, impressions: 1500, ctr: 1.33 },
      partial: false,
      vsPreviousPeriod: { clicks: { value: 20, change: 100 }, impressions: { value: 1500, change: 50 }, ctr: { value: 1.33, change: 0.33 }, previous: { clicks: 10, impressions: 1000, ctr: 1 } },
      share: { clicks: 5, impressions: 7.5, overall: { clicks: 400, impressions: 20_000 } },
    });
    expect(r.pages.map((p) => p.keys[0])).toEqual(["https://example.com/a", "https://example.com/b"]);
    expect(JSON.stringify(r)).not.toContain('"position":');
    expect(r).not.toHaveProperty("daily");
  });

  it("has no comparison with a period before 18 May 2026, says why, and doesn't ask Google for it", async () => {
    const d = deps();
    const r = await run(d);
    expect(r.vsPreviousYear).toBeNull();
    expect(r.comparisonReasons.previous_year).toContain("18 May 2026");
    expect(d.aiQuery.mock.calls.some(([, o]) => o.startDate === "2025-09-01")).toBe(false);
  });

  it.each([
    ["2026-05-18", false],
    ["2026-05-17", true],
  ])("a comparison starting %s: left out = %s", async (startDate, leftOut) => {
    const r = await run(deps(), { comparisons: { previous_period: { startDate, endDate: "2026-06-16" } } });
    expect(r.vsPreviousPeriod === null).toBe(leftOut);
    expect("previous_period" in r.comparisonReasons).toBe(leftOut);
  });

  it("marks a current range that starts before 18 May 2026 as partial, with no share", async () => {
    const d = deps();
    const r = await run(d, { current: { startDate: "2026-04-01", endDate: "2026-06-30" }, comparisons: {} });
    expect(r).toMatchObject({ partial: true, dataFrom: "2026-05-18", share: null, shareReason: expect.stringContaining("18 May 2026") });
    expect(d.query).not.toHaveBeenCalled();
    expect((await run(deps(), { current: { startDate: "2026-05-18", endDate: "2026-05-31" }, comparisons: {} })).partial).toBe(false);
  });

  it("a period that ended before the data starts has no figures and makes no request", async () => {
    const d = deps();
    await expect(run(d, { current: month("2026-04", 30), comparisons: {} })).rejects.toBeInstanceOf(AiSearchNoDataError);
    expect(d.aiQuery).not.toHaveBeenCalled();
  });

  it("treats Google's 16 months as a start too (nothing is saved for older months)", async () => {
    const r = await run(deps({ now: Date.parse("2027-12-15T12:00:00Z") }), { current: month("2027-08", 31), comparisons: { previous_period: month("2027-07", 31), previous_year: AUG } });
    expect(r.vsPreviousPeriod).not.toBeNull();
    expect(r.vsPreviousYear).toBeNull();
    expect(r.comparisonReasons.previous_year).toContain("16 months");
  });

  it.each([["one row of zeros", [ai([], 0, 0)]], ["no rows", []]])("no data (%s) is zeros, never NaN", async (_n, rows) => {
    const r = await run(deps({ ai: () => rows }));
    expect(r).toMatchObject({ current: { clicks: 0, impressions: 0, ctr: 0 }, vsPreviousPeriod: null, share: { clicks: 0, impressions: 0 } });
    expect(r.comparisonReasons.previous_period).toBeTruthy();
    expect((await run(deps({ ai: () => rows, overall: () => [] }))).share).toMatchObject({ clicks: null, impressions: null });
  });

  it("compares with the raw overall total when the client has exclusions, and says so", async () => {
    const d = deps();
    const r = await run(d, {}, client(["example login"]));
    expect(d.query.mock.calls[0]![1]).toMatchObject({ dimensions: [], includeExcludedQueries: true });
    expect(r.exclusionsIgnored).toBe(true);
    expect(r.note).toMatch(/exclu/i);
    const plain = deps();
    const p = await run(plain);
    expect(plain.query.mock.calls[0]![1]).not.toHaveProperty("includeExcludedQueries");
    expect(p).not.toHaveProperty("exclusionsIgnored");
    expect(p.note).not.toMatch(/exclu/i);
  });

  it("adds daily rows when asked, with gaps filled and the comparison's days", async () => {
    const r = await run(deps(), { daily: true });
    expect(r.daily!.current).toHaveLength(30);
    expect(r.daily!.current[1]).toEqual({ date: "2026-09-02", clicks: 0, impressions: 0 });
    expect(r.daily).toMatchObject({ comparedWith: "previous_period" });
    expect(r.daily!.previous).toHaveLength(31);
  });

  it("extras that fail leave the totals standing; the totals failing fails the call", async () => {
    const d = deps({ overall: () => { throw new Error("overall down"); }, ai: (o) => { if (o.dimensions?.length || o.startDate !== "2026-09-01") throw new Error("extra down"); return [ai([], 20, 1500)]; } });
    const r = await run(d, { daily: true });
    expect(r).toMatchObject({ current: { clicks: 20 }, vsPreviousPeriod: null, share: null, pages: [] });
    expect(r).not.toHaveProperty("daily");
    expect(r.errors).toMatchObject({ share: "overall down", pages: "extra down", previous_period: "extra down" });
    // Reasons reach client files, so they never carry the raw error.
    expect(JSON.stringify([r.comparisonReasons, r.shareReason])).not.toContain("down");
    await expect(run(deps({ ai: () => { throw new Error("no access"); } }))).rejects.toThrow("no access");
  });

  it("never calls the figures rankings or extra traffic", async () => {
    expect((await run(deps())).note).toMatch(/part of/);
    expect((await run(deps())).note).not.toMatch(/ranking|on top of/i);
  });
});

describe("Google's branded split", () => {
  it.each([
    ["BRANDED", "NON_BRANDED"],
    ["branded", "non-branded"],
    ["Branded", "Non_Branded"],
  ])("reads %s / %s", (b, n) => {
    expect(parseGoogleSplit([gsc([b], 60, 100), gsc([n], 40, 900)])).toEqual({ available: true, branded: { clicks: 60, impressions: 100 }, nonBranded: { clicks: 40, impressions: 900 }, brandedShareOfClicks: 60 });
  });

  it("is unavailable with no rows or only unknown values; no clicks give no share", () => {
    expect(parseGoogleSplit([])).toMatchObject({ available: false, reason: expect.any(String) });
    expect(parseGoogleSplit([gsc(["UNSPECIFIED"], 5, 5)])).toMatchObject({ available: false });
    expect(parseGoogleSplit([gsc(["BRANDED"], 0, 5)])).toMatchObject({ available: true, brandedShareOfClicks: null });
  });

  it.each([
    // google branded / total, own branded / total, noted
    [60, 100, 50, 100, true],
    [59, 100, 50, 100, false],
    [40, 100, 50, 100, true],
    [49, 49, 0, 100, false],
    [100, 100, 0, 49, false],
    [50, 50, 0, 50, true],
  ])("google %i/%i vs own %i/%i: note = %s", (gb, gt, ob, ot, noted) => {
    const n = brandDisagreementNote({ branded: gb, total: gt }, { branded: ob, total: ot });
    expect(Boolean(n)).toBe(noted);
    if (n) expect(n).toContain("review-brand-terms");
  });

  it("asks for the current period only, and a failure is a reason, not an error", async () => {
    const q = vi.fn(async (..._a: unknown[]) => [gsc(["BRANDED"], 90, 100), gsc(["NON_BRANDED"], 10, 100)]);
    expect(await googleSplitFor(client(), SEP, q as never, NOW)).toMatchObject({ available: true, brandedShareOfClicks: 90 });
    expect(q.mock.calls.map((c) => c[1])).toEqual([{ ...SEP, dimensions: ["brandedClassification"] }]);
    expect(await googleSplitFor(client(), SEP, async () => { throw new Error("HTTP 400"); }, NOW)).toMatchObject({ available: false, reason: expect.stringContaining("HTTP 400") });
  });

  it("isn't asked for when the range is older than Google's 16 months", async () => {
    const q = vi.fn();
    expect(await googleSplitFor(client(), month("2025-01", 31), q, NOW)).toMatchObject({ available: false });
    expect(q).not.toHaveBeenCalled();
  });

  it("sits beside crawlmark's split, which stays the reported one", () => {
    const cur = [gsc(["example co"], 30, 100), gsc(["plumber"], 70, 900)];
    const google = parseGoogleSplit([gsc(["BRANDED"], 80, 100), gsc(["NON_BRANDED"], 20, 900)]);
    const s = brandedSplitFor(client(), cur, [], google);
    expect(s.brandedShareOfClicks.current).toBe(30);
    expect(s.googleSplit).toMatchObject({ available: true, brandedShareOfClicks: 80, internalNote: expect.stringContaining("80.0%") });
    expect(JSON.stringify(s.googleSplit)).not.toContain("gscExcludeQueries");
    expect(brandedSplitFor(client(["example login"]), cur, [], google).googleSplit).toMatchObject({ internalNote: expect.stringContaining("gscExcludeQueries") });
    expect(brandedSplitFor(client(), cur, [])).not.toHaveProperty("googleSplit");
  });
});
