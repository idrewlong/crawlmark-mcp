import type { Client } from "../config.js";
import { brandDisagreementNote, compareSplit, markBranded, parseGoogleSplit, QUERY_TOTALS_NOTE, splitBranded, type GoogleSplit } from "../analysis/branded.js";
import { monthlyAuditSection } from "../analysis/diff.js";
import { latestAudit, latestAuditBefore } from "../lib/audits.js";
import { BudgetExceededError, spentThisMonth, withUsdReservation } from "../lib/budget.js";
import { spendKeys } from "../lib/spend.js";
import { stripControl } from "../lib/terminal-text.js";
import { lastCompleteMonth, monthRange, pctChange, previousMonth, sameMonthLastYear, type DateRange } from "../lib/dates.js";
import { ProviderUnavailableError } from "../lib/provider-ids.js";
import { ESTIMATE_USD } from "../providers/dataforseo.js";
import { requireDataForSeo, serp } from "../providers/seo-data.js";
import { findQuerySpikes, SPIKE_LOOKBACK_DAYS, shiftDay, type QuerySpike } from "../analysis/query-spikes.js";
import { fillGscMonths, windowStart, type FillResult } from "../lib/gsc-monthly.js";
import { ga4HostnameBreakdown, ga4OrganicSummary, ga4TopLandingPages, type Ga4HostnameBreakdown } from "../providers/ga4.js";
import { gscAiQuery, gscQuery, gscTotals, type GscRow } from "../providers/gsc.js";
import { isBranded } from "../lib/brand.js";
import { recordLiveRank } from "../lib/rank-history.js";
import { aiSearchData } from "./ai-search.js";
import { opportunitiesForMonth } from "./opportunities.js";
import { dataOf, section } from "./section.js";

/** Query rows fetched per month. The branded split sums these, so the limit is well above the old 500 (Search Console allows up to 25,000). */
export const QUERY_ROW_LIMIT = 5000;

export interface MonthlyReportOptions {
  month?: string;
  /** Also check live SERP rank for tracked keywords via DataForSEO (paid). Default: GSC average position only (free). */
  liveRanks?: boolean;
}

export interface PeriodTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  /** D4: what the client's gscExcludeQueries took out of these totals (present only when they applied). */
  excluded?: { clicks: number; impressions: number };
  /** R3: caveats from the Search Console read (saved history that predates the client's current exclusions). */
  notes?: string[];
}

/** D3 (C10): the report line naming hostnames GA4 left out, or undefined when nothing was left out. */
export function ga4ScopeNote(b: Ga4HostnameBreakdown): string | undefined {
  if (b.excludedSessions <= 0) return undefined;
  const hosts = b.excluded.map((h) => `${stripControl(h.hostName).slice(0, 80)} ${h.sessions}`).join(", ");
  return `GA4: ${b.excludedSessions} organic sessions from other hostnames were left out (${hosts}). If a hostname belongs to this site, add it with set_client_profile ga4Hostnames.`;
}

/** D4 (C10): the report line for query exclusions, or undefined when none applied. */
export function gscExclusionNote(excluded: { clicks: number; impressions: number } | undefined): string | undefined {
  return excluded ? `Search Console: ${excluded.clicks} clicks and ${excluded.impressions} impressions from excluded queries were left out of totals (positions are unadjusted).` : undefined;
}

/** D5 (C10): report lines for a history save (what was stored, and why anything couldn't be). */
export function historyNotes(r: FillResult): string[] {
  const out: string[] = [];
  if (r.stored.length) out.push(`Saved Search Console history for ${r.stored.length} month(s) (${r.stored.at(-1)}…${r.stored[0]}).`);
  if (r.failed.length) out.push(`Search Console history couldn't be saved this run: ${r.failed[0]!.error}.`);
  return out;
}

/** D5: store the newest missing months (at most 2 per run). Never throws: a failure becomes a note. */
export async function saveRecentHistory(client: Client): Promise<string[]> {
  if (!client.gscProperty) return [];
  try {
    return historyNotes(await fillGscMonths(client, { max: 2, newestFirst: true }, { gscQuery, now: Date.now }));
  } catch (err) {
    return [`Search Console history couldn't be saved this run: ${err instanceof Error ? err.message : String(err)}.`];
  }
}

/** D4 (C9): days in `period` whose impressions jumped on a few zero-click queries. One daily request plus at most 3 breakdowns. */
export async function querySpikesFor(client: Client, period: DateRange, query: typeof gscQuery = gscQuery): Promise<QuerySpike[]> {
  const rows = await query(client, { startDate: shiftDay(period.startDate, -SPIKE_LOOKBACK_DAYS), endDate: period.endDate, dimensions: ["date"], rowLimit: 1000 });
  const series = rows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.keys[0] ?? "")).map((r) => ({ date: r.keys[0]!, clicks: r.clicks, impressions: r.impressions }));
  return findQuerySpikes(series, period, (date) => query(client, { startDate: date, endDate: date, dimensions: ["query"], rowLimit: 1000 }));
}

/**
 * Current vs an earlier period. `previous` carries the earlier absolute values, so a percent change can be
 * reported beside the numbers it comes from. When the earlier period has no data (0 impressions) every
 * `change` is null: a change against an empty period is meaningless, not 0 or the raw value.
 */
export function compare(cur: PeriodTotals, prev: PeriodTotals) {
  const hasPrev = prev.impressions > 0;
  return {
    clicks: { value: cur.clicks, change: hasPrev ? pctChange(cur.clicks, prev.clicks) : null },
    impressions: { value: cur.impressions, change: hasPrev ? pctChange(cur.impressions, prev.impressions) : null },
    ctr: { value: cur.ctr, change: hasPrev ? Number((cur.ctr - prev.ctr).toFixed(2)) : null },
    // Lower is better for position, so a negative delta is an improvement.
    position: { value: cur.position, change: hasPrev ? Number((cur.position - prev.position).toFixed(1)) : null },
    previous: hasPrev ? { clicks: prev.clicks, impressions: prev.impressions, ctr: prev.ctr, position: prev.position } : null,
  };
}

/** Rows that gained or lost the most clicks between two periods. */
export function movers(cur: GscRow[], prev: GscRow[], n = 10, branded?: (key: string) => boolean) {
  const prevMap = new Map(prev.map((r) => [r.keys[0], r]));
  const deltas = cur.map((r) => {
    const p = prevMap.get(r.keys[0]);
    return {
      key: r.keys[0]!,
      clicks: r.clicks,
      clicksDelta: r.clicks - (p?.clicks ?? 0),
      position: r.position,
      positionDelta: p ? Number((r.position - p.position).toFixed(1)) : null,
      ...(branded ? { branded: branded(r.keys[0]!) } : {}),
    };
  });
  const sorted = [...deltas].sort((a, b) => b.clicksDelta - a.clicksDelta);
  return {
    gainers: sorted.slice(0, n).filter((d) => d.clicksDelta > 0),
    losers: sorted.reverse().slice(0, n).filter((d) => d.clicksDelta < 0),
  };
}

/** `search.branded` / `search.nonBranded` / the note, or an error shape under `brandedSplit` when the query rows were unavailable. */
function brandSplitFields(split: { error: string } | { branded: unknown; nonBranded: unknown; [k: string]: unknown }) {
  if ("error" in split) return { brandedSplit: split };
  const { branded, nonBranded, ...rest } = split;
  return { branded, nonBranded, ...rest };
}

/** Google's own branded split for one period. Extra information: a failure becomes a reason, never an error. */
export async function googleSplitFor(client: Client, range: DateRange, query: typeof gscQuery, now: number): Promise<GoogleSplit> {
  try {
    if (range.startDate < windowStart(now)) return { available: false, reason: "The period starts before Google's 16 months, and saved history has no branded classification." };
    return parseGoogleSplit(await query(client, { ...range, dimensions: ["brandedClassification"] }));
  } catch (err) {
    return { available: false, reason: `Google's branded classification couldn't be fetched: ${stripControl(err instanceof Error ? err.message : String(err)).slice(0, 300)}` };
  }
}

/** Google's split with the operator's note when it disagrees with the brand terms' split. */
function crossChecked(client: Client, google: GoogleSplit, own: { branded: number; total: number }): GoogleSplit {
  if (!google.available) return google;
  const internalNote = brandDisagreementNote({ branded: google.branded.clicks, total: google.branded.clicks + google.nonBranded.clicks }, own);
  if (!internalNote) return google;
  const excluded = client.gscExcludeQueries?.length ? " Google's split also counts this client's excluded queries (gscExcludeQueries), which can explain part of the gap." : "";
  return { ...google, internalNote: internalNote + excluded };
}

/** The branded vs non-branded comparison monthly_report puts under `search` (both periods' query rows). */
export function brandedSplitFor(client: Client, qCur: GscRow[], qPrev: GscRow[], google?: GoogleSplit) {
  const c = splitBranded(qCur, client);
  const p = splitBranded(qPrev, client);
  return {
    branded: compareSplit(c.branded, p.branded),
    nonBranded: compareSplit(c.nonBranded, p.nonBranded),
    brandedShareOfClicks: {
      current: c.branded.clicks + c.nonBranded.clicks ? Number(((c.branded.clicks / (c.branded.clicks + c.nonBranded.clicks)) * 100).toFixed(1)) : null,
      previous: p.branded.clicks + p.nonBranded.clicks ? Number(((p.branded.clicks / (p.branded.clicks + p.nonBranded.clicks)) * 100).toFixed(1)) : null,
    },
    queryRows: { current: qCur.length, previous: qPrev.length, limit: QUERY_ROW_LIMIT },
    note:
      QUERY_TOTALS_NOTE +
      (qCur.length >= QUERY_ROW_LIMIT || qPrev.length >= QUERY_ROW_LIMIT ? ` Search Console returned the row limit (${QUERY_ROW_LIMIT}) of queries for a month, so the long tail is missing too.` : ""),
    brandTerms: client.brandTerms,
    ...(google ? { googleSplit: crossChecked(client, google, { branded: c.branded.clicks, total: c.branded.clicks + c.nonBranded.clicks }) } : {}),
  };
}

export interface Ga4Summary {
  sessions: number;
  users: number;
  engagementRate: number;
  keyEvents: number;
}

/** GA4 organic metrics with their change against an earlier period (percent; engagement rate in points). */
export function organicTrafficCompare(ac: Ga4Summary, ap: Ga4Summary) {
  return {
    sessions: { value: ac.sessions, change: pctChange(ac.sessions, ap.sessions) },
    users: { value: ac.users, change: pctChange(ac.users, ap.users) },
    engagementRate: { value: ac.engagementRate, change: Number((ac.engagementRate - ap.engagementRate).toFixed(1)) },
    keyEvents: { value: ac.keyEvents, change: pctChange(ac.keyEvents, ap.keyEvents) },
  };
}

/** Whether a paid live SERP check can run for this client (DataForSEO only); the reason when it can't. */
export function liveRanksAvailability(client: Client): { available: true } | { available: false; reason: string } {
  try {
    requireDataForSeo("serpLive", client);
    return { available: true };
  } catch (err) {
    if (!(err instanceof ProviderUnavailableError)) throw err;
    return { available: false, reason: err.message };
  }
}

/** Tracked keywords with their Search Console position for the period, and a live rank when `liveSerp` is given (paid). */
export async function trackedKeywordRows(
  client: Client,
  qCur: GscRow[],
  liveSerp?: (client: Client, keyword: string) => Promise<{ clientRank: number | null; clientUrl: string | null }>,
) {
  return Promise.all(
    client.trackedKeywords.map(async (kw) => {
      const row = qCur.find((r) => r.keys[0]?.toLowerCase() === kw.toLowerCase());
      const live = liveSerp ? await liveSerp(client, kw) : undefined;
      return {
        keyword: kw,
        branded: isBranded(kw, client),
        gscPosition: row?.position ?? null,
        gscClicks: row?.clicks ?? 0,
        gscImpressions: row?.impressions ?? 0,
        liveRank: live?.clientRank ?? null,
        liveUrl: live?.clientUrl ?? null,
      };
    }),
  );
}

export async function monthlyReport(client: Client, opts: MonthlyReportOptions = {}) {
  const month = opts.month ?? lastCompleteMonth();
  const cur = monthRange(month);
  const prev = monthRange(previousMonth(month));
  const yoy = monthRange(sameMonthLastYear(month));

  const [gscCur, gscPrev, gscYoy, queriesCur, queriesPrev, pagesCur, pagesPrev, gaCur, gaPrev, landing, opportunities, hostScope, spikes, aiFeatures, googleSplit] =
    await Promise.all([
      section(() => gscTotals(client, cur)),
      section(() => gscTotals(client, prev)),
      section(() => gscTotals(client, yoy)),
      section(() => gscQuery(client, { ...cur, dimensions: ["query"], rowLimit: QUERY_ROW_LIMIT })),
      section(() => gscQuery(client, { ...prev, dimensions: ["query"], rowLimit: QUERY_ROW_LIMIT })),
      section(() => gscQuery(client, { ...cur, dimensions: ["page"], rowLimit: 200 })),
      section(() => gscQuery(client, { ...prev, dimensions: ["page"], rowLimit: 200 })),
      section(() => ga4OrganicSummary(client, cur)),
      section(() => ga4OrganicSummary(client, prev)),
      section(() => ga4TopLandingPages(client, cur, 15)),
      // Free opportunity lists for the month (one more Search Console call, cached).
      section(() => opportunitiesForMonth(client, cur, 5)),
      // D3: which hostnames GA4 left out (one more cached GA4 call), and D4: zero-click query spikes.
      section(() => ga4HostnameBreakdown(client, cur, { organicOnly: true })),
      section(() => querySpikesFor(client, cur)),
      // 0.6.0 (free): Google's AI features, and Google's own branded split as a cross-check.
      section(() => aiSearchData(client, { current: cur, comparisons: { previous_period: prev, previous_year: yoy }, pageLimit: 10 }, { aiQuery: gscAiQuery, query: gscQuery, now: Date.now() })),
      googleSplitFor(client, cur, gscQuery, Date.now()),
    ]);

  // D5: save the newest missing months of Search Console history (at most 2 per run), after this run's own data.
  const historyLines = gscCur.ok ? await saveRecentHistory(client) : [];

  // Tracked keywords: free GSC average position, optionally a paid live SERP check. Live SERPs are
  // DataForSEO-only: when no SERP provider is available, every row keeps its GSC values (liveRank null)
  // and the section says why, instead of the whole section failing.
  const qCur = dataOf(queriesCur) ?? [];
  const liveRanks = opts.liveRanks ? liveRanksAvailability(client) : undefined;
  // Phase 12 B: each live rank is also saved to rank history (tracked keywords only); the output is unchanged.
  const liveSerp = async (c: Client, kw: string) => {
    const r = await serp(c, kw);
    recordLiveRank(c, kw, r);
    return r;
  };
  // The whole run's estimate is checked and reserved once, before the first SERP request (SEC-1), so concurrent
  // runs or a run near the cap can't each pass a per-call check. When it doesn't fit, no request is made: the
  // rows keep their Search Console values and `liveRanks` says why. Actual spend is still recorded per call.
  let liveRefusal: string | undefined;
  const trackedRows = await section(async () => {
    if (!liveRanks?.available) return trackedKeywordRows(client, qCur);
    const estimateUsd = Number((client.trackedKeywords.length * ESTIMATE_USD.serp).toFixed(4));
    let started = false;
    try {
      return await withUsdReservation(client, estimateUsd, () => {
        started = true;
        return trackedKeywordRows(client, qCur, liveSerp);
      });
    } catch (err) {
      if (started || !(err instanceof BudgetExceededError)) throw err;
      liveRefusal = `Live ranks skipped, no paid request was made: ${client.trackedKeywords.length} live SERP check(s) need about $${estimateUsd.toFixed(4)} in total. ${err.message}`;
      return trackedKeywordRows(client, qCur);
    }
  });
  const tracked = liveRanks ? { ...trackedRows, liveRanks: liveRefusal ? { available: false as const, reason: liveRefusal } : liveRanks } : trackedRows;

  // Latest saved audit, diffed against the most recent one from before the report month.
  const audit = await section(async () => {
    return monthlyAuditSection(
      latestAudit(client.slug),
      latestAuditBefore(client.slug, Date.parse(`${cur.startDate}T00:00:00Z`)),
    );
  });

  const gc = dataOf(gscCur);
  const gp = dataOf(gscPrev);
  const gy = dataOf(gscYoy);
  const qPrev = dataOf(queriesPrev);
  const brandSplit =
    qPrev && queriesCur.ok
      ? brandedSplitFor(client, qCur, qPrev, googleSplit)
      : { error: !queriesCur.ok ? queriesCur.error : !queriesPrev.ok ? queriesPrev.error : "unknown" };
  const ac = dataOf(gaCur);
  const ap = dataOf(gaPrev);
  const notes = [
    ...[hostScope.ok ? ga4ScopeNote(hostScope.data) : undefined, gc ? gscExclusionNote(gc.excluded) : undefined].filter((n): n is string => Boolean(n)),
    ...new Set([gc, gp, gy].flatMap((g) => g?.notes ?? [])),
    ...historyLines,
  ];

  const ai = aiFeatures.ok ? aiFeatures.data : { error: aiFeatures.error };

  return {
    client: { slug: client.slug, name: client.name, domain: client.domain },
    month,
    periods: { current: cur, previous: prev, yearAgo: yoy },
    search: gc && gp
      ? {
          vsPreviousMonth: compare(gc, gp),
          vsLastYear: gy ? compare(gc, gy) : null,
          ...(spikes.ok ? { querySpikes: spikes.data } : {}),
          ...brandSplitFields(brandSplit),
          aiFeatures: ai,
        }
      : { error: !gscCur.ok ? gscCur.error : !gscPrev.ok ? gscPrev.error : "unknown", ...brandSplitFields(brandSplit), aiFeatures: ai },
    organicTraffic: ac && ap
      ? organicTrafficCompare(ac, ap)
      : { error: !gaCur.ok ? gaCur.error : !gaPrev.ok ? gaPrev.error : "unknown" },
    topQueries: markBranded(qCur.slice(0, 20), client),
    queryMovers: queriesCur.ok && queriesPrev.ok ? movers(queriesCur.data, queriesPrev.data, 10, (q) => isBranded(q, client)) : null,
    topPages: (dataOf(pagesCur) ?? []).slice(0, 15),
    pageMovers: pagesCur.ok && pagesPrev.ok ? movers(pagesCur.data, pagesPrev.data) : null,
    topLandingPages: landing,
    trackedKeywords: tracked,
    opportunities: opportunities.ok ? opportunities.data : { error: opportunities.error },
    audit: audit.ok ? audit.data : { error: audit.error },
    dataSpendThisMonthUsd: Number(spentThisMonth(spendKeys(client)).toFixed(4)),
    notes,
  };
}
