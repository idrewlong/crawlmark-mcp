/**
 * Branded vs non-branded totals from Search Console query rows (pure, no I/O).
 */
import { isBranded, type BrandClient } from "../lib/brand.js";
import { pctChange } from "../lib/dates.js";

/** A Search Console row; for query-dimension rows `keys[0]` is the query. */
export interface QueryRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SplitTotals {
  queries: number;
  clicks: number;
  impressions: number;
  /** Percent, 2 decimals (clicks / impressions), the same unit as the other CTR values in the report. */
  ctr: number;
  /** Average position weighted by impressions, 1 decimal. Null when there are no impressions. */
  position: number | null;
}

export interface BrandSplit {
  branded: SplitTotals;
  nonBranded: SplitTotals;
}

function totals(rows: QueryRow[]): SplitTotals {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return {
    queries: rows.length,
    clicks,
    impressions,
    ctr: impressions ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
    position: impressions ? Number((weighted / impressions).toFixed(1)) : null,
  };
}

/** Split query-dimension rows into branded and non-branded totals. */
export function splitBranded(rows: QueryRow[], client: BrandClient): BrandSplit {
  const branded: QueryRow[] = [];
  const nonBranded: QueryRow[] = [];
  for (const r of rows) (isBranded(r.keys[0] ?? "", client) ? branded : nonBranded).push(r);
  return { branded: totals(branded), nonBranded: totals(nonBranded) };
}

export interface SplitComparison {
  current: SplitTotals;
  previous: SplitTotals;
  change: {
    clicks: number | null;
    impressions: number | null;
    /** Percentage-point difference. Null when either month has no impressions. */
    ctr: number | null;
    /** Lower is better, so a negative delta is an improvement. Null when either month has no impressions. */
    position: number | null;
  };
}

export function compareSplit(current: SplitTotals, previous: SplitTotals): SplitComparison {
  return {
    current,
    previous,
    change: {
      clicks: pctChange(current.clicks, previous.clicks),
      impressions: pctChange(current.impressions, previous.impressions),
      ctr: current.impressions && previous.impressions ? Number((current.ctr - previous.ctr).toFixed(2)) : null,
      position: current.position !== null && previous.position !== null ? Number((current.position - previous.position).toFixed(1)) : null,
    },
  };
}

/**
 * Google's own branded / non-branded split (Search Console's brandedClassification), a cross-check on the brand terms.
 * It counts every query, so gscExcludeQueries aren't left out. `internalNote` is for the operator, never a client file.
 */
export type GoogleSplit =
  | { available: true; branded: { clicks: number; impressions: number }; nonBranded: { clicks: number; impressions: number }; brandedShareOfClicks: number | null; internalNote?: string }
  | { available: false; reason: string };

/** Google's rows as a split. The values' casing is unconfirmed, so it and any separator are ignored. */
export function parseGoogleSplit(rows: QueryRow[]): GoogleSplit {
  const sum = { BRANDED: { clicks: 0, impressions: 0 }, NONBRANDED: { clicks: 0, impressions: 0 } };
  let known = 0;
  for (const r of rows) {
    const key = (r.keys[0] ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    if (key !== "BRANDED" && key !== "NONBRANDED") continue;
    known++;
    sum[key].clicks += r.clicks;
    sum[key].impressions += r.impressions;
  }
  if (!known) return { available: false, reason: "Google has no branded classification for this property and period." };
  const total = sum.BRANDED.clicks + sum.NONBRANDED.clicks;
  return { available: true, branded: sum.BRANDED, nonBranded: sum.NONBRANDED, brandedShareOfClicks: total ? Number(((sum.BRANDED.clicks / total) * 100).toFixed(1)) : null };
}

/** Both sides need this many classified clicks before a difference means anything. */
export const MIN_CLASSIFIED_CLICKS = 50;
export const MIN_SHARE_GAP_POINTS = 10;

/** The operator's note when the two branded shares of clicks are at least 10 points apart. */
export function brandDisagreementNote(google: { branded: number; total: number }, own: { branded: number; total: number }): string | undefined {
  if (google.total < MIN_CLASSIFIED_CLICKS || own.total < MIN_CLASSIFIED_CLICKS) return undefined;
  const g = (google.branded / google.total) * 100;
  const o = (own.branded / own.total) * 100;
  // Rounded so that floating-point noise can't turn exactly 10 points into 9.99.
  const gap = Number(Math.abs(g - o).toFixed(6));
  if (gap < MIN_SHARE_GAP_POINTS) return undefined;
  return `Google classes ${g.toFixed(1)}% of clicks as branded; the client's brand terms give ${o.toFixed(1)}% (${gap.toFixed(1)} points apart). The brand terms may ${g > o ? "miss a name or spelling" : "be too broad"}: check them with the review-brand-terms prompt.`;
}

export const QUERY_TOTALS_NOTE =
  "Branded and non-branded totals are built from Search Console query rows, which leave out anonymized queries (rare queries Google withholds), " +
  "so branded + non-branded will not add up to the site totals in vsPreviousMonth. Use them for the split, not as site totals.";

/** Add `branded` to each query row. */
export function markBranded<T extends { keys: string[] }>(rows: T[], client: BrandClient): (T & { branded: boolean })[] {
  return rows.map((r) => ({ ...r, branded: isBranded(r.keys[0] ?? "", client) }));
}
