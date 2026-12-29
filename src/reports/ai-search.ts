/**
 * Release 0.6.0: clicks and impressions from Google's AI features (AI Overviews, AI Mode), for monthly_report's
 * `search.aiFeatures` and the ai_search section. Free. They are part of the search totals, not extra to them.
 */
import type { Client } from "../config.js";
import { fillDays, pctChange, type DateRange } from "../lib/dates.js";
import { windowStart } from "../lib/gsc-monthly.js";
import { stripControl } from "../lib/terminal-text.js";
import type { GscAiRow, GscQueryOptions, GscRow } from "../providers/gsc.js";
import type { AiComparedTotals, AiSearchData, AiTotals, Comparison, DailySearchPoint } from "./report-types.js";

/** Google's first day of AI search data. */
export const AI_DATA_START = "2026-05-18";
const STARTS = "Google's AI search data starts on 18 May 2026";
const WINDOW = "Google keeps 16 months of AI search data";

/** The whole period is older than Google's AI search data. */
export class AiSearchNoDataError extends Error {
  override name = "AiSearchNoDataError";
}

export interface AiSearchDeps {
  aiQuery(client: Client, opts: GscQueryOptions): Promise<GscAiRow[]>;
  query(client: Client, opts: GscQueryOptions): Promise<GscRow[]>;
  /** The run's clock (epoch ms). */
  now: number;
}

export interface AiSearchRequest {
  current: DateRange;
  comparisons: Partial<Record<Comparison, DateRange | undefined>>;
  pageLimit: number;
  /** Also fetch daily rows (for the report files' chart). */
  daily?: boolean;
}

const NOTE = "Clicks and impressions from Google's AI features (AI Overviews and AI Mode). They are part of the overall search totals. Google reports no position and no queries for them, and page figures are counted per page, so they may not add up to the totals.";
const EXCLUSIONS_NOTE = " This client's excluded queries can't be left out of AI figures, so the share compares them with all search clicks and impressions, excluded queries included.";

const message = (err: unknown) => stripControl(err instanceof Error ? err.message : String(err)).slice(0, 1000);
const totalsOf = (rows: GscAiRow[]): AiTotals => ({ clicks: rows[0]?.clicks ?? 0, impressions: rows[0]?.impressions ?? 0, ctr: rows[0]?.ctr ?? 0 });
const shareOf = (part: number, whole: number) => (whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : null);

const compareAi = (cur: AiTotals, prev: AiTotals): AiComparedTotals => ({
  clicks: { value: cur.clicks, change: pctChange(cur.clicks, prev.clicks) },
  impressions: { value: cur.impressions, change: pctChange(cur.impressions, prev.impressions) },
  ctr: { value: cur.ctr, change: Number((cur.ctr - prev.ctr).toFixed(2)) },
  previous: prev,
});

/** The totals failing throws; everything else degrades to null or empty, with the reason. */
export async function aiSearchData(client: Client, req: AiSearchRequest, deps: AiSearchDeps): Promise<AiSearchData> {
  const { current } = req;
  const window = windowStart(deps.now);
  const dataFrom = window > AI_DATA_START ? window : AI_DATA_START;
  const why = dataFrom === AI_DATA_START ? STARTS : WINDOW;
  if (current.endDate < dataFrom) throw new AiSearchNoDataError(`${why}, after this period ended.`);
  const partial = current.startDate < dataFrom;
  const excludes = Boolean(client.gscExcludeQueries?.length);
  const errors: NonNullable<AiSearchData["errors"]> = {};
  const comparisonReasons: AiSearchData["comparisonReasons"] = {};
  const totals = async (r: DateRange) => totalsOf(await deps.aiQuery(client, { ...r, dimensions: [] }));

  const now = await totals(current);

  const versus = async (which: Comparison): Promise<AiComparedTotals | null> => {
    const r = req.comparisons[which];
    if (!r) return null;
    if (r.startDate < dataFrom) {
      comparisonReasons[which] = `${r.startDate < AI_DATA_START ? STARTS : WINDOW}.`;
      return null;
    }
    try {
      const prev = await totals(r);
      if (prev.impressions > 0) return compareAi(now, prev);
      comparisonReasons[which] = "the site wasn't shown in Google's AI features in that period.";
    } catch (err) {
      errors[which] = message(err);
      comparisonReasons[which] = "that period's figures couldn't be fetched.";
    }
    return null;
  };

  let shareReason: string | undefined;
  const share = async (): Promise<AiSearchData["share"]> => {
    if (partial) {
      shareReason = `${why}, so the period isn't covered in full.`;
      return null;
    }
    try {
      // The raw total: the AI figures can't leave the client's excluded queries out, so the total mustn't either.
      const all = (await deps.query(client, { ...current, dimensions: [], ...(excludes ? { includeExcludedQueries: true } : {}) }))[0];
      const overall = { clicks: all?.clicks ?? 0, impressions: all?.impressions ?? 0 };
      return { clicks: shareOf(now.clicks, overall.clicks), impressions: shareOf(now.impressions, overall.impressions), overall };
    } catch (err) {
      errors.share = message(err);
      shareReason = "The overall search totals couldn't be fetched.";
      return null;
    }
  };

  const pages = async (): Promise<AiSearchData["pages"]> => {
    try {
      return (await deps.aiQuery(client, { ...current, dimensions: ["page"], rowLimit: req.pageLimit })).slice(0, req.pageLimit);
    } catch (err) {
      errors.pages = message(err);
      return [];
    }
  };

  const [vsPreviousPeriod, vsPreviousYear, shareData, pageRows] = await Promise.all([versus("previous_period"), versus("previous_year"), share(), pages()]);

  const days = async (r: DateRange): Promise<DailySearchPoint[]> =>
    fillDays(r, (await deps.aiQuery(client, { ...r, dimensions: ["date"], rowLimit: 500 })).map((x) => ({ date: x.keys[0] ?? "", clicks: x.clicks, impressions: x.impressions })), (date) => ({ date, clicks: 0, impressions: 0 }));
  // Chart data only: a failure leaves the chart out.
  const daily = async (): Promise<AiSearchData["daily"]> => {
    if (!req.daily || now.impressions === 0) return undefined;
    try {
      const cur = await days(current);
      if (cur.length < 2) return undefined;
      const which: Comparison | null = vsPreviousPeriod ? "previous_period" : vsPreviousYear ? "previous_year" : null;
      const previous = which ? await days(req.comparisons[which]!).catch(() => []) : [];
      return { current: cur, previous: previous.length ? previous : null, comparedWith: previous.length ? which : null };
    } catch {
      return undefined;
    }
  };
  const series = await daily();

  return {
    range: current,
    current: now,
    partial,
    dataFrom,
    vsPreviousPeriod,
    vsPreviousYear,
    comparisonReasons,
    share: shareData,
    ...(shareReason ? { shareReason } : {}),
    ...(excludes ? { exclusionsIgnored: true as const } : {}),
    pages: pageRows,
    ...(series ? { daily: series } : {}),
    note: NOTE + (excludes ? EXCLUSIONS_NOTE : ""),
    ...(Object.keys(errors).length ? { errors } : {}),
  };
}
