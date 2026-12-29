/**
 * The TemplateReport model (12.A.2) shared by runTemplate, the highlights and
 * every renderer. Types only, so renderers never load provider code.
 */
import type { GoogleSplit } from "../analysis/branded.js";
import type { DateRange } from "../lib/dates.js";
import type { Comparison, CoverSpec, ThemeId } from "./templates/schema.js";
import type { TemplateSource } from "./templates/load.js";

export type { Comparison, DateRange, TemplateSource };

export interface PeriodTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface ComparedTotals {
  clicks: { value: number; change: number | null };
  impressions: { value: number; change: number | null };
  ctr: { value: number; change: number | null };
  position: { value: number; change: number | null };
  previous: PeriodTotals | null;
}

/** One day of Search Console totals (the `date` dimension). */
export interface DailySearchPoint {
  date: string;
  clicks: number;
  impressions: number;
}

/** A daily series for the period and its first comparison (charts in the report files). */
export interface DailySeries<T> {
  current: T[];
  /** The first comparison's days, or null when there is no comparison or it couldn't be fetched. */
  previous: T[] | null;
  comparedWith: Comparison | null;
}

export interface SearchOverviewData {
  metrics: ("clicks" | "impressions" | "ctr" | "position")[];
  current: PeriodTotals;
  vsPreviousPeriod: ComparedTotals | null;
  vsPreviousYear: ComparedTotals | null;
  /** Why a comparison is null because its fetch failed (tool result only; the files show fixed text). */
  comparisonErrors?: Partial<Record<Comparison, string>>;
  /** Clicks and impressions per day (free; absent when the daily rows couldn't be fetched). */
  daily?: DailySeries<DailySearchPoint>;
}

export interface SplitSide {
  current: { queries: number; clicks: number; impressions: number; ctr: number; position: number | null };
  previous: { queries: number; clicks: number; impressions: number; ctr: number; position: number | null };
  change: { clicks: number | null; impressions: number | null; ctr: number | null; position: number | null };
}

export interface BrandedSplitData {
  comparedWith: Comparison | null;
  branded: SplitSide;
  nonBranded: SplitSide;
  brandedShareOfClicks: { current: number | null; previous: number | null };
  queryRows: { current: number; previous: number; limit: number };
  note: string;
  brandTerms: string[];
  /** Google's own split, a cross-check for the operator. Client files never show it. Absent before 0.6.0. */
  googleSplit?: GoogleSplit;
}

/** AI-scope totals: Google reports no position. */
export type AiTotals = Omit<PeriodTotals, "position">;
export interface AiComparedTotals {
  clicks: { value: number; change: number | null };
  impressions: { value: number; change: number | null };
  ctr: { value: number; change: number | null };
  previous: AiTotals;
}

/** Google's AI features (AI Overviews, AI Mode) in Search Console: part of the search totals, never extra to them. */
export interface AiSearchData {
  range: DateRange;
  current: AiTotals;
  /** The range starts before Google has AI figures: they cover `dataFrom` onward only. */
  partial: boolean;
  dataFrom: string;
  vsPreviousPeriod: AiComparedTotals | null;
  vsPreviousYear: AiComparedTotals | null;
  /** Why a comparison asked for is null (plain text, safe for a client file). */
  comparisonReasons: Partial<Record<Comparison, string>>;
  /** AI features' percent of all search clicks and impressions (the raw totals, nothing excluded). Null on a partial range. */
  share: { clicks: number | null; impressions: number | null; overall: { clicks: number; impressions: number } } | null;
  shareReason?: string;
  /** The client leaves queries out elsewhere; these figures and the share include them. */
  exclusionsIgnored?: true;
  /** Counted per page, so they needn't add up to `current`. */
  pages: ({ keys: string[] } & AiTotals)[];
  daily?: DailySeries<DailySearchPoint>;
  note: string;
  /** Raw error text of parts that failed (tool result only, never rendered). */
  errors?: Partial<Record<Comparison | "share" | "pages", string>>;
}

export interface OrganicTrafficData {
  metrics: ("sessions" | "users" | "engagementRate" | "keyEvents")[];
  comparedWith: Comparison | null;
  sessions: { value: number; change: number | null };
  users: { value: number; change: number | null };
  engagementRate: { value: number; change: number | null };
  keyEvents: { value: number; change: number | null };
  previous: { sessions: number; users: number; engagementRate: number; keyEvents: number } | null;
  /** Organic sessions per day (GA4 `date` dimension; absent when it couldn't be fetched). */
  daily?: DailySeries<{ date: string; sessions: number }>;
}

export interface QueryRowOut {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  branded?: boolean;
}

export interface TopRowsData {
  rows: QueryRowOut[];
  /** top_queries with `intent: local`: the rows are local-intent searches, or (fallback) the top queries overall when there were none. */
  intent?: "local";
  intentFallback?: boolean;
}

export interface Mover {
  key: string;
  clicks: number;
  clicksDelta: number;
  position: number;
  positionDelta: number | null;
  branded?: boolean;
}

export interface MoversData {
  comparedWith: Comparison;
  gainers: Mover[];
  losers: Mover[];
}

export interface LandingPagesData {
  rows: Record<string, string | number>[];
}

export interface TrackedKeywordRow {
  keyword: string;
  branded: boolean;
  gscPosition: number | null;
  gscClicks: number;
  gscImpressions: number;
  liveRank: number | null;
  liveUrl: string | null;
  /** Search Console average position in the comparison period, when there is one. */
  gscPositionPrevious: number | null;
  /** gscPosition - gscPositionPrevious (negative is an improvement). */
  positionChange: number | null;
}

export interface TrackedKeywordsData {
  comparedWith: Comparison | null;
  keywords: TrackedKeywordRow[];
  liveRanks?: { available: true } | { available: false; reason: string };
}

/** monthly_report's `opportunities` section (type-only import: renderers never load provider code). */
export type OpportunityLists = Awaited<ReturnType<typeof import("./opportunities.js").opportunitiesForMonth>>;

export interface AuditFindingOut {
  id: string;
  source: string;
  rule: string;
  url: string;
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  evidence?: string;
}

export interface AuditChangesData {
  limit: number;
  /** Null when there is no audit from before the period and a newer one to compare it with. */
  comparison: {
    auditId: string;
    ranAt: string;
    summary: unknown;
    diff: {
      base: { auditId: string; ranAt: string };
      target: { auditId: string; ranAt: string };
      new: AuditFindingOut[];
      resolved: AuditFindingOut[];
      persistent: AuditFindingOut[];
      unverified: AuditFindingOut[];
      /** Not in the earlier audit and not checked by it. Absent in older stored data. */
      firstChecked?: AuditFindingOut[];
      /** Findings of a Tag Manager container the latest audit replaced. Absent in older stored data. */
      retired?: AuditFindingOut[];
      containerChange?: { from: string; to: string };
      scoreChanges: { url: string; category: string; from: number; to: number }[];
      warnings: string[];
      counts: { new: number; resolved: number; persistent: number; unverified: number; firstChecked?: number; retired?: number };
    };
  } | null;
}

export type CwvRating = "good" | "needs-improvement" | "poor";

export interface CwvSeries {
  unit: "ms" | "score";
  p75: (number | null)[];
  latest: number | null;
  first: number | null;
  change: number | null;
  rating: (CwvRating | null)[];
  trend: "improving" | "worsening" | "flat" | "insufficient-data";
}

export type CwvMetric = "lcp" | "inp" | "cls" | "fcp" | "ttfb";

export type CruxHistoryResult =
  | {
      key: { origin?: string; url?: string; formFactor: string };
      keySource: "CRUX_API_KEY" | "PSI_API_KEY";
      available: true;
      periods: { start: string; end: string }[];
      metrics: Partial<Record<CwvMetric, CwvSeries>>;
      fromCache: boolean;
    }
  | { key: { origin?: string; url?: string; formFactor: string }; keySource: "CRUX_API_KEY" | "PSI_API_KEY"; available: false; reason: string };

export interface TagManagerData {
  limit: number;
  container: { publicId: string; name: string };
  liveVersion: { versionId: string; name: string | null } | null;
  summary: { tags: number; triggers: number; variables: number; findings: number; bySeverity: Record<"medium" | "low", number>; consentModeDetected: boolean };
  /** The first `limit` findings (most severe first); `summary.findings` is the total. */
  findings: { id: string; rule: string; severity: "medium" | "low"; title: string; entity: { kind: "tag" | "trigger" | "variable"; id: string; name: string }; evidence?: string }[];
  notes: string[];
}

export interface DataSpendData {
  month: string;
  usd: number;
  units: { ahrefs: number; semrush: number };
}

/** Phase 12 B: one source's summary for a keyword (analysis/ranks.ts RankSummary; lower is better). */
export interface RankTrendSummary {
  latest: number | null;
  first: number | null;
  latestDay: string | null;
  firstDay: string | null;
  best: number | null;
  worst: number | null;
  change: number | null;
  change30d: number | null;
  change90d: number | null;
  checks: number;
  noRank: number;
}

export interface RankTrendData {
  since: string;
  until: string;
  source: "gsc" | "serp" | "both";
  keywords: {
    keyword: string;
    gsc?: RankTrendSummary;
    serp?: RankTrendSummary;
    /** The stored points (at most RANK_SERIES_MAX per source, evenly thinned), for the trend chart. */
    series?: { gsc?: { day: string; rank: number | null }[]; serp?: { day: string; rank: number | null }[] };
  }[];
}

export interface KeywordGapData {
  provider: "dataforseo" | "ahrefs" | "semrush";
  competitors: string[];
  limit: number;
  gaps: {
    keyword: string;
    volume: number | null;
    difficulty: { metric: "dataforseo_kd" | "ahrefs_kd" | "semrush_kd"; value: number | null };
    competitors: { domain: string; position: number | null; url: string | null }[];
    clientPosition: number | null;
    clientCheck: "provider" | "gsc";
  }[];
  perCompetitor: { domain: string; returned: number }[];
  notes?: string[];
}

/** Phase 12 C1: the newest saved local crawl, summarised (site_crawl section). */
export interface SiteCrawlData {
  crawlId: string;
  ranAt: string;
  exhaustive: boolean;
  /** Pages fetched. */
  pages: number;
  summary: {
    brokenLinks: number;
    redirects: number;
    missingTitles: number;
    duplicateTitles: number;
    missingDescriptions: number;
    duplicateDescriptions: number;
    canonicalIssues: number;
    noindex: number;
    orphans: { available: true; count: number } | { available: false; reason: string };
  };
  limit: number;
  findingCount: number;
  issues: { severity: "critical" | "high" | "medium" | "low"; rule: string; title: string; url: string }[];
}

/** Phase 12 C3: Bing Webmaster Tools for the report period (bing_overview section). Text fields are stripControl'd. */
export interface BingOverviewData {
  site: string;
  window: DateRange;
  comparedWith: { which: Comparison; range: DateRange } | null;
  totals: { clicks: number; impressions: number; ctr: number; change: { clicks: number | null; impressions: number | null; ctr: number | null } };
  previous: { clicks: number; impressions: number; ctr: number } | null;
  topQueries: { query: string; clicks: number; impressions: number; avgPosition: number | null }[];
  topPages: { page: string; clicks: number; impressions: number; avgPosition: number | null }[];
  crawl: { latest: { date: string; crawledPages: number; crawlErrors: number; inIndex: number } | null; issueCount: number };
  limit: number;
  notes: string[];
}

/** Phase 12 C4: the client's confirmed Google Business Profile and its map-pack positions (local_profile section, paid). Text is stripControl'd. */
export interface LocalProfileData {
  business: {
    title: string | null;
    category: string | null;
    address: string | null;
    url: string | null;
    rating: number | null;
    votes: number | null;
    ratingDistribution: { "1": number; "2": number; "3": number; "4": number; "5": number } | null;
    isClaimed: boolean | null;
    totalPhotos: number | null;
    currentStatus: string | null;
  };
  /** The area searched (a DataForSEO location name), or the location code when no area is set. */
  location: string;
  /** Map-pack position per keyword (null: not within the results read), and the business in first place. */
  pack: { keyword: string; clientRank: number | null; leader: { title: string | null; rating: number | null; votes: number | null } | null; failed?: boolean }[];
  notes: string[];
}

/** Phase 12 C5: AI-search visibility (ai_visibility section, paid, opt-in). Questions and URLs are stripControl'd. */
export interface AiVisibilityData {
  mode: "mentions" | "metrics";
  platform: string;
  domain: string;
  /** mentions: answers citing the domain, by AI search volume. */
  mentions?: { total: number | null; items: { question: string | null; aiSearchVolume: number | null; citedUrl: string | null; position: number | null }[] };
  /** metrics: aggregate mention counts. */
  metrics?: { total: { mentions: number | null; aiSearchVolume: number | null }; platform: { key: string; mentions: number | null; aiSearchVolume: number | null }[]; sourcesDomain: { key: string; mentions: number | null; aiSearchVolume: number | null }[] };
}

export interface TextData {
  text: string;
}

interface SectionBase {
  id: string;
  type: string;
  title: string;
  /** Release B: start this section on a new page. Absent in reports made before 0.3.0. */
  pageBreakBefore?: true;
  /**
   * Release 0.5.0 (C2a): set on a Search Console section when Search Console covers only part of the period: the range
   * its figures cover and that range's label ("Jul–Dec 2025"). Absent otherwise.
   */
  gscRange?: { range: DateRange; label: string };
}

/** A `block` section's data: the text is resolved from the template files' blocks library when the report runs. */
export interface BlockSectionData {
  blockId: string;
  /** Commentary Markdown (the same format as export_report's narrative). */
  text: string;
}

export type SectionResult =
  | (SectionBase & { status: "ok"; data: unknown })
  | (SectionBase & { status: "error"; error: string })
  | (SectionBase & { status: "unavailable"; reason: string })
  | (SectionBase & { status: "skipped"; reason: string });

export interface Highlight {
  kind: string;
  sectionId: string;
  text: string;
  value?: number;
}

export interface TemplateReport {
  reportId: string;
  client: { slug: string; name: string; domain: string };
  /** `cover`, `contents` and `theme` are stored with the report, so exporting a reportId renders the same layout. Absent before 0.3.0. */
  template: { id: string; title: string; source: TemplateSource; layout?: "onepage"; cover?: CoverSpec; contents?: true; theme?: ThemeId };
  period: { current: DateRange; label: string; folderMonth: string; comparisons: { previous_period?: DateRange; previous_year?: DateRange } };
  generatedAt: string;
  sections: SectionResult[];
  highlights: Highlight[];
  notes: string[];
  spend: { usd: number; units: { ahrefs: number; semrush: number } };
  /** Operator-only problems (for example an invalid template file that was ignored). Never rendered into report files. */
  warnings?: string[];
  /**
   * Release 0.5.0 (C2a): Search Console covers only part of the period (Google keeps 16 months and the earlier months
   * weren't saved), so its sections show `range`, labelled, with no comparison. Absent when Search Console covers the
   * period (and on every report made before 0.5.0).
   */
  gscPartial?: { range: DateRange; requested: DateRange; label: string; source: "google" | "stored"; missing: string[] };
}

/** llms.txt and AI crawler access from the newest saved audit's site hygiene (ai_readiness section). Text fields are stripControl'd. */
export interface AiReadinessData {
  auditId: string;
  ranAt: string;
  llmsTxt:
    | { checked: false }
    | {
        checked: true;
        url: string;
        present: boolean;
        status: number;
        contentType: string | null;
        bytes: number;
        /** The H1, stripped of control characters; render as escaped text, never as Markdown. */
        title: string | null;
        hasSummary: boolean;
        sections: number;
        links: number;
        hasOptionalSection: boolean;
        /** crawlmark's own fixed text, one per format problem. */
        issues: string[];
        linksChecked: number;
        brokenLinks: { url: string; status: number }[];
        full: { present: boolean; status: number; bytes: number } | null;
      };
  crawlers:
    | { checked: false }
    | {
        checked: true;
        robotsFound: boolean;
        /** Key pages other than the homepage. */
        keyPages: number;
        rows: { bot: string; vendor: string; purpose: "search" | "user" | "training"; honorsRobots: boolean; group: "named" | "*" | "none"; access: "allowed" | "partial" | "blocked"; homepage: "allowed" | "blocked"; blockedKeyPages: number }[];
      };
}

// ---------------------------------------------------------------- Phase 13 A (spec 13.6.2)

export type IssueSeverity = "critical" | "high" | "medium" | "low";

/** Where a technical issue was found. The Ahrefs Site Audit source is paid. */
export type IssueSource = "audit" | "local_crawl" | "site_hygiene" | "dataforseo_crawl" | "gsc_inspection" | "ahrefs_site_audit";

/** One source run a technical-issues snapshot read (D10). */
export interface SourceRun {
  source: IssueSource;
  /** Audit ID, local crawl ID, DataForSEO task ID, inspection batch day, … */
  runId: string;
  ranAt: string;
  /** Older than the section's maxAgeDays: still shown, with its date and a note. */
  stale: boolean;
  /** Audit: the finding sources that ran (lighthouse, axe, indexing, …). Local crawl: `site:crawl-complete` when it was exhaustive. */
  checks?: string[];
  /** Audit: the public ID of the Tag Manager container the audit checked, when it ran Tag Manager. */
  gtmContainer?: string;
}

export interface TechIssueSource {
  source: IssueSource;
  rule: string;
  /** The source's own severity label (crawlmark severity, DataForSEO check severity, Ahrefs importance, …). */
  nativeSeverity: string;
  /** Pages the source reports (count-only sources), or null for a URL-level finding. */
  count: number | null;
  /** Up to 3 example URLs. */
  examples: string[];
}

export interface TechIssue {
  /** Canonical key (tech-issues catalogue) or "<source>:<rule>" when unmapped. */
  key: string;
  title: string;
  category: string;
  /** Merged severity (D9). */
  severity: IssueSeverity;
  /** Null for count-only items. */
  url: string | null;
  /** Pages affected: the largest count any one source reports (D8). */
  affected: number;
  sources: TechIssueSource[];
  change: "new" | "persistent" | "resolved" | "unverified" | "first_run" | "first_checked" | "retired";
}

export interface TechnicalIssuesData {
  sources: SourceRun[];
  unavailable: { source: IssueSource; reason: string }[];
  /** Open items only. */
  counts: Record<IssueSeverity, number>;
  /** Null on the first run (nothing to compare with). */
  changes: { new: number; firstChecked: number; resolved: number; persistent: number; unverified: number; retired: number } | null;
  base: { snapshotId: string; capturedAt: string } | null;
  /** Open, sorted severity → affected desc → key; at most `limit`. */
  issues: TechIssue[];
  /** At most 10. */
  resolved: TechIssue[];
  limit: number;
  /** Open items in all (before `limit`). */
  total: number;
  /** Earlier not re-checked issues dropped because no source that reported them is read any more (or its data is too old). */
  noLongerChecked?: number;
  /** Section notes, e.g. that a source named in the template is no longer available. */
  notes?: string[];
}

export interface IndexingIssuesData {
  /** The Search Console property (operator detail; the files say "Google URL Inspection"). */
  property: string;
  sample: { inspected: number; inspectedThisRun: number; keyPages: number; sitemapUrls: number; sitemapUrlsKnown: number; oldestDays: number | null };
  /** PASS among the latest inspection per URL. */
  indexed: { count: number; share: number | null };
  /** Coverage states (stripControl'd), most common first. */
  byCoverage: { state: string; count: number; severity: IssueSeverity | null }[];
  worst: { url: string; coverage: string; severity: IssueSeverity; inSitemap: boolean; keyPage: boolean; lastCrawl: string | null; googleCanonical: string | null; inspectedAt: string }[];
  /** Google canonical differs from the page's own (among the latest inspections). */
  canonicalMismatches: number;
  sitemaps: { path: string; errors: number; warnings: number; submitted: number | null; lastDownloaded: string | null; isPending: boolean }[];
  trend: { month: string; inspected: number; indexedShare: number | null }[];
  /** Operator-only (tool result; never rendered). */
  quota: { day: string; used: number; budget: number; exhausted: boolean };
  /**
   * The newest stored sitemap URL set (from the last inspection run that read the sitemaps): how many had a
   * successful inspection in the last 30 days, and whether that's all of them. Absent before the first such run.
   */
  coverage?: { sitemapUrls: number; checked: number; windowDays: number | null; complete: boolean; listedAt: string } | undefined;
  /** Search Console's Pages report, from the newest imported export (import_index_report). Absent when none was imported. */
  pagesReport?: PagesReportData | undefined;
  notes: string[];
}

/**
 * An imported Search Console Pages report: complete per reason (Google's own counts) as of its export date, with
 * example URLs from imported drilldowns. URL Inspection is fresher per URL: an example inspected after the export
 * says whether Google indexes it now.
 */
export interface PagesReportData {
  /** The summary's export date (YYYY-MM-DD), or null when only drilldowns were imported. */
  exportedOn: string | null;
  importedAt: string;
  indexed: number | null;
  notIndexed: number | null;
  reasons: {
    reason: string;
    /** not_indexed: "Why pages aren't indexed"; improve: indexed, with a problem. */
    group: "not_indexed" | "improve";
    severity: IssueSeverity;
    /** Google's count from the summary; null when only a drilldown names the reason. */
    pages: number | null;
    source: string | null;
    validation: string | null;
    /** Up to 10 example URLs from the newest drilldown for the reason. */
    examples: { url: string; lastCrawled: string | null; inspectedAt: string | null; indexedNow: boolean | null }[];
    /** URLs in that drilldown (Search Console exports at most 1,000). */
    examplesTotal: number | null;
    examplesExportedOn: string | null;
    /** Of the drilldown's stored URLs, how many URL Inspection found indexed after the export. */
    indexedSince: number;
  }[];
}

// ---------------------------------------------------------------- Phase 13 B (spec 13.6.2)

export type SeoProviderId = "dataforseo" | "ahrefs" | "semrush";
/** live = fetched in this run; reused = a stored live snapshot (D2/D3); provider_history = bought from the provider's history. */
export type SnapshotOrigin = "live" | "reused" | "provider_history";
/** A comparison point: the stored figures, when they describe (`asOf`), and current − previous per field (null when either is null). */
export interface Compared<T> {
  asOf: string;
  origin: SnapshotOrigin;
  previous: T;
  change: T;
}

export interface BacklinksNow {
  backlinks: number | null;
  referringDomains: number | null;
  authority: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
}

export interface BacklinksData {
  provider: SeoProviderId;
  target: string;
  /** YYYY-MM-DD the current figures describe. */
  asOf: string;
  origin: SnapshotOrigin;
  /** Each provider's own domain-strength metric, never mixed (D4). */
  authority: { metric: "dataforseo_rank" | "domain_rating" | "semrush_score"; label: string; scale: "0-100" | "0-1000" };
  current: BacklinksNow;
  /** What the new/lost figures cover, e.g. "September 2026 (DataForSEO, monthly)"; null when there are none (D5). */
  newLostLabel: string | null;
  comparisons: { previous_period?: Compared<BacklinksNow> | null; previous_year?: Compared<BacklinksNow> | null };
  trend: { day: string; referringDomains: number | null; backlinks: number | null; authority: number | null; origin: SnapshotOrigin }[];
  /** crawlmark's own fixed wording (no provider text). */
  notes: string[];
}

export interface VisibilityNow {
  keywords: number | null;
  top3: number | null;
  pos4_10: number | null;
  pos11_20: number | null;
  pos21_100: number | null;
  traffic: number | null;
}

export interface VisibilityData {
  provider: SeoProviderId;
  target: string;
  /** Location code (DataForSEO), country (Ahrefs) or database (Semrush). */
  market: string;
  asOf: string;
  origin: SnapshotOrigin;
  /** "DataForSEO estimated traffic", "Ahrefs organic traffic", "Semrush organic traffic": never compared across providers. */
  trafficLabel: string;
  /** False for Semrush (its API has no keywords by position band). */
  distributionAvailable: boolean;
  current: VisibilityNow;
  comparisons: { previous_period?: Compared<VisibilityNow> | null; previous_year?: Compared<VisibilityNow> | null };
  trend: ({ day: string; origin: SnapshotOrigin } & VisibilityNow)[];
  notes: string[];
}

export interface CompetitorRow {
  /** Bare domain (stripControl'd, normalised). */
  domain: string;
  origin: "saved" | "suggested" | "client";
  commonKeywords: number | null;
  keywords: number | null;
  traffic: number | null;
  /** False for a saved competitor missing from the provider's competitor list (its overlap is unknown). */
  inProviderList: boolean;
  /** Ranking keywords against the previous period's stored figures, when there are some. */
  keywordsChange: number | null;
}

export interface CompetitorOverviewData {
  provider: SeoProviderId;
  market: string;
  asOf: string;
  trafficLabel: string;
  client: CompetitorRow;
  /** Saved first, in saved order (D7), then suggested; at most `limit`. */
  competitors: CompetitorRow[];
  providerListSize: number;
  notes: string[];
}

// ------------------------------------------------------------------------------------------- Release 0.5.0 (C4)
// The yearly sections. Percent values have 1 decimal place; a change is null when its base is 0.

/** One GA4 default channel group (channel_yoy). `previous` is null for a channel with no row in the previous range. */
export interface ChannelRow {
  channel: string;
  sessions: number;
  users: number;
  keyEvents: number;
  /** Engaged sessions / sessions × 100; null at 0 sessions. */
  engagementRate: number | null;
  previous: { sessions: number; users: number; keyEvents: number } | null;
  change: { sessions: number | null; users: number | null; keyEvents: number | null };
}

/** Traffic by channel, year over year: all sessions on the site's hostnames, not only organic. */
export interface ChannelYoyData {
  current: DateRange;
  /** Always the same dates a year earlier, whatever the template compares with. */
  previous: DateRange;
  metric: "sessions" | "users" | "keyEvents";
  /** The top `limit` channels by `metric` (descending; ties by channel name). */
  rows: ChannelRow[];
  /** The channels after `limit`, summed (channel "Other channels"); null when there are none. */
  other: ChannelRow | null;
  totals: ChannelRow;
  /** The previous range has 0 sessions in total (the property may be newer than that). */
  previousEmpty: boolean;
}

export interface PageGroupRow {
  name: string;
  clicks: number;
  impressions: number;
  ctr: number;
  /** Null at 0 impressions. */
  position: number | null;
  /** This row's clicks / the sum of every row's clicks × 100 (not the site's total: page filters can count more). */
  share: number;
  previous: { clicks: number; impressions: number } | null;
  change: { clicks: number | null; clicksAbs: number } | null;
}

/** Search clicks by page type (page_groups). Rows in configured order, then "Other" (always present). */
export interface PageGroupsData {
  comparedWith: Comparison | null;
  /** filtered: one Search Console request per group; stored_top_pages: saved monthly top pages grouped locally. */
  method: "filtered" | "stored_top_pages";
  groupsSource: "default" | "yaml" | "template";
  rows: PageGroupRow[];
  /** stored_top_pages only: stored totals minus the grouped rows (clicks outside each month's top 250 pages). */
  unattributed: { clicks: number; impressions: number } | null;
}

export interface ContentYearRow {
  /** "2024", "2015 and earlier" or "Unknown". */
  year: string;
  pages: number;
  clicks: number;
  impressions: number;
  clicksShare: number;
  clicksPerPage: number;
}

/** Content by publish year (content_by_year), from the newest saved local crawl. */
export interface ContentByYearData {
  crawlId: string;
  crawledAt: string;
  /** The page group the section is limited to, or null for every page. */
  group: string | null;
  pagesConsidered: number;
  /** Newest year first, then "… and earlier", then "Unknown". */
  rows: ContentYearRow[];
  /** Pages counted by where their date came from (none: no date found). */
  sources: { jsonld: number; meta: number; url: number; none: number };
  /** Whole days between the crawl and the run when over 90, else null. */
  staleDays: number | null;
}

export type WinMissRule = "goal" | "kpi" | "page" | "page_new" | "page_lost" | "query_top3" | "query_top10";

export interface WinMissItem {
  kind: "win" | "miss";
  rule: WinMissRule;
  text: string;
  metric: string;
  current: number;
  previous: number | null;
  target?: number;
}

/** Wins and misses by fixed thresholds (src/analysis/wins-misses.ts). Goals are always listed, outside `limit`. */
export interface WinsMissesData {
  comparedWith: Comparison | null;
  goals: WinMissItem[];
  wins: WinMissItem[];
  misses: WinMissItem[];
  /** Goals whose source is unavailable (their label or metric name). */
  skippedGoals: string[];
  /**
   * Release 0.5.0 (C2a): the Search Console goals in `skippedGoals` that were left out because Search Console covers
   * only part of the period. Absent otherwise.
   */
  gscSkippedGoals?: string[];
}
