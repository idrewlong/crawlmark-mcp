/**
 * Report template files (Phase 12 A, 12.A.2): the zod schema, the section type
 * catalogue and `validateTemplateText`, which parses YAML and reports problems
 * with YAML paths ("templates.monthly.sections[3].limit"). Pure apart from the
 * injected `fileExists` (used only for the logo warning).
 */
import { parseDocument } from "yaml";
import { z } from "zod";
import { DEFAULT_PAGE_GROUPS, OTHER_GROUP, validatePageGroups } from "../../lib/page-groups.js";
import { stripControl } from "../../lib/terminal-text.js";
import { chartRefCount, MAX_CHART_REFS, NarrativeParseError, parseNarrative } from "../render/narrative-parse.js";

/** Report themes (0.4.0). The schema owns the ids so it never imports renderer code. */
export const THEME_IDS = ["cards", "minimal", "editorial", "bold", "consulting", "friendly"] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME: ThemeId = "cards";

export const FORMATS = ["md", "html", "pdf", "docx", "pptx", "gdocs"] as const;
export type Format = (typeof FORMATS)[number];

/** Template and section ids: lowercase letters, digits and hyphens, starting with a letter or digit. */
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Template files are small; anything bigger is refused before parsing. */
export const MAX_TEMPLATE_BYTES = 256 * 1024;
/** A YAML alias bomb expands a few lines into millions of nodes; real templates need none or a few. */
export const MAX_ALIAS_COUNT = 10;
/** Search Console data lags about two days, so a custom period must end at least this many days ago. */
export const GSC_LAG_DAYS = 2;
export const MAX_SPAN_DAYS = 480;

const id = z.string().regex(ID_RE, "must be 1-40 characters: lowercase letters, digits and hyphens, starting with a letter or digit");
/** YYYY-MM-DD and a real calendar day (2026-02-31 is not). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD").refine(isRealDate, "is not a real date");
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb colour");
/**
 * Text that ends up in report files and terminal output (SEC-3): no control, bidi or invisible characters.
 * One-line text (titles, descriptions) has its tabs and line breaks collapsed to single spaces first (a folded
 * `>` or literal `|` YAML block ends in a newline and is fine), then the check runs on the collapsed value.
 * Free text (the text section) may have newlines and tabs only.
 */
const NO_CONTROL = "must not contain control or invisible characters";
const lineText = (max: number) =>
  z
    .string()
    .transform((s) => s.replace(/[\t\n\r]+/g, " ").trim())
    .pipe(
      z
        .string()
        .max(max)
        .refine((s) => stripControl(s) === s, NO_CONTROL)
        // SEC-6: stacked combining marks ("Zalgo") and blank filler characters that look like nothing.
        .refine((s) => !/[\p{Mn}\p{Me}]{3,}/u.test(s), "must not stack three or more combining marks")
        .refine((s) => !BLANK_FILLER_RE.test(s), "must not contain blank filler characters (Hangul fillers, braille blank)"),
    );
/** Characters that render as blank space but aren't whitespace. */
const BLANK_FILLER_RE = /[\u115F\u1160\u3164\uFFA0\u2800]/u;
const freeText = (max: number) => z.string().max(max).refine((s) => stripControl(s) === s, `${NO_CONTROL} (newlines and tabs are fine)`);

/** A font family name. The pattern makes it safe as a quoted CSS string and as XML text; no paths or URLs. */
const fontName = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 \-]*$/, "must be a font family name: letters, digits, spaces and hyphens");

export const BrandingSchema = z.strictObject({
  // Shown on the cover and in terminal output: no control, bidi or invisible characters.
  agencyName: z.string().min(1).max(80).refine((s) => stripControl(s) === s, "must not contain control or invisible characters").optional(),
  logo: z.string().min(1).max(500).optional(),
  primaryColor: color.optional(),
  accentColor: color.optional(),
  footer: z.string().max(200).refine((s) => stripControl(s) === s, "must not contain control or invisible characters").optional(),
  paper: z.enum(["Letter", "A4"]).optional(),
  /** White label: leave crawlmark's name and version out of client files (neutral wording instead). */
  hideCrawlmark: z.boolean().optional(),
  // Release B: fonts (family names only; Word, Docs and browsers substitute a font that isn't installed), provider
  // names, the commentary line and the client-text term check.
  bodyFont: fontName.optional(),
  headingFont: fontName.optional(),
  fontFallback: z.enum(["sans-serif", "serif"]).optional(),
  /** Hide data provider names such as DataForSEO. Defaults to the value of hideCrawlmark; Ahrefs and Semrush source lines stay. */
  hideProviders: z.boolean().optional(),
  /** The line that replaces "Commentary written with Claude; ..."; an empty string removes it. */
  commentaryNote: z.string().max(200).refine((s) => stripControl(s) === s, NO_CONTROL).optional(),
  allowTerms: z.array(z.string().min(2).max(60)).max(50).optional(),
  /** Report theme (0.4.0): the look of the HTML, PDF, Word and PowerPoint files. Default cards. */
  theme: z.enum(THEME_IDS).optional(),
  blockTerms: z.array(z.string().min(2).max(60)).max(100).optional(),
});
export type Branding = z.infer<typeof BrandingSchema>;

export const PeriodSchema = z.discriminatedUnion("range", [
  z.strictObject({ range: z.literal("last_month") }),
  z.strictObject({ range: z.literal("last_quarter") }),
  z.strictObject({ range: z.literal("last_n_days"), days: z.number().int().min(7).max(MAX_SPAN_DAYS) }),
  z.strictObject({ range: z.literal("custom"), start: date, end: date }),
  // Release 0.5.0 (C1): whole calendar years and the last 12 whole months, compared with the same dates a year earlier.
  z.strictObject({ range: z.literal("year_to_date") }),
  z.strictObject({ range: z.literal("last_year") }),
  z.strictObject({ range: z.literal("last_12_months") }),
]);
export type Period = z.infer<typeof PeriodSchema>;
/** Ranges a year long (or up to one): their previous period is the previous year, so they only ever compare with previous_year. */
export const YEAR_RANGES: ReadonlySet<string> = new Set(["year_to_date", "last_year", "last_12_months"]);

export const COMPARISONS = ["previous_period", "previous_year"] as const;
export type Comparison = (typeof COMPARISONS)[number];

const common = {
  id,
  title: lineText(120).pipe(z.string().min(1)).optional(),
  optional: z.boolean().optional(),
  paid: z.boolean().optional(),
  /** Start this section on a new page (DOCX and PDF; ignored by the onepage layout). */
  pageBreakBefore: z.boolean().optional(),
};
const limit = (max: number) => z.number().int().min(1).max(max).optional();

/** Release 0.5.0 (C3/C4): a page group in a page_groups section (the rest of the rules are validatePageGroups, in semanticIssues). */
const pageGroupSchema = z.strictObject({
  name: lineText(40).pipe(z.string().min(1)),
  prefix: z.array(z.string().max(200)).max(20).optional(),
  regex: z.array(z.string().max(200)).max(20).optional(),
});

/** technical_issues sources (spec 13.6.1). The Ahrefs Site Audit is paid. */
/** A source 0.1.0 templates may still name. It validates (with a warning) and is dropped when the section runs. */
export const REMOVED_ISSUE_SOURCE = "semrush_site_audit";
export const REMOVED_ISSUE_SOURCE_NOTE = "Semrush Site Audit is no longer available (Semrush's v4 API doesn't include it).";
export const ISSUE_SOURCES = ["audit", "local_crawl", "site_hygiene", "dataforseo_crawl", "gsc_inspection", "ahrefs_site_audit"] as const;
/** The free sources: the default when a technical_issues section names none. */
export const FREE_ISSUE_SOURCES = ["audit", "local_crawl", "site_hygiene", "dataforseo_crawl", "gsc_inspection"] as const;
/** Sources that spend Ahrefs units. */
export const PAID_ISSUE_SOURCES: ReadonlySet<string> = new Set(["ahrefs_site_audit"]);

const sectionSchemas = [
  z.strictObject({ ...common, type: z.literal("search_overview"), metrics: z.array(z.enum(["clicks", "impressions", "ctr", "position"])).min(1).optional() }),
  z.strictObject({ ...common, type: z.literal("branded_split") }),
  z.strictObject({ ...common, type: z.literal("organic_traffic"), metrics: z.array(z.enum(["sessions", "users", "engagementRate", "keyEvents"])).min(1).optional() }),
  // intent: local keeps local-intent searches ("near me", "open now", the client's town); with none, the top queries overall.
  z.strictObject({ ...common, type: z.literal("top_queries"), limit: limit(100), includeBranded: z.boolean().optional(), intent: z.enum(["local"]).optional() }),
  z.strictObject({ ...common, type: z.literal("query_movers"), limit: limit(50) }),
  z.strictObject({ ...common, type: z.literal("page_movers"), limit: limit(50) }),
  z.strictObject({ ...common, type: z.literal("top_pages"), limit: limit(100) }),
  z.strictObject({ ...common, type: z.literal("landing_pages"), limit: limit(100) }),
  z.strictObject({ ...common, type: z.literal("tracked_keywords"), liveRanks: z.boolean().optional() }),
  z.strictObject({ ...common, type: z.literal("opportunities"), limit: limit(25) }),
  z.strictObject({ ...common, type: z.literal("audit_changes"), limit: limit(50) }),
  z.strictObject({
    ...common,
    type: z.literal("core_web_vitals_history"),
    formFactor: z.enum(["PHONE", "DESKTOP", "TABLET", "ALL"]).optional(),
    weeks: z.number().int().min(1).max(40).optional(),
    scope: z.enum(["origin", "url"]).optional(),
    url: z.string().url().max(2000).optional(),
  }),
  z.strictObject({ ...common, type: z.literal("tag_manager"), limit: limit(100) }),
  z.strictObject({ ...common, type: z.literal("data_spend") }),
  // Phase 12 B: stored rank history (free, local) and the competitor keyword gap (paid).
  z.strictObject({ ...common, type: z.literal("rank_trend"), since: z.enum(["90d", "180d", "365d"]).optional(), source: z.enum(["gsc", "serp", "both"]).optional() }),
  z.strictObject({
    ...common,
    type: z.literal("keyword_gap"),
    limit: limit(500),
    competitors: z.array(z.string().min(1).max(253)).min(1).max(5).optional(),
  }),
  // Phase 12 C1: the newest saved local crawl (free, local; never starts a crawl).
  z.strictObject({ ...common, type: z.literal("site_crawl"), limit: limit(50) }),
  // Phase 12 C3: Bing Webmaster Tools for the report period (free with the user's own Bing key).
  z.strictObject({ ...common, type: z.literal("bing_overview"), limit: limit(25) }),
  // Phase 12 C4: the confirmed Google Business Profile and map-pack positions (paid, DataForSEO).
  z.strictObject({ ...common, type: z.literal("local_profile"), packKeywords: z.number().int().min(0).max(5).optional() }),
  // Phase 12 C5: AI-search visibility (paid, and only with AI_VISIBILITY_ENABLED=true).
  z.strictObject({ ...common, type: z.literal("ai_visibility"), mode: z.enum(["mentions", "metrics"]).optional(), platform: z.enum(["google", "chat_gpt"]).optional(), limit: limit(50) }),
  // llms.txt and AI crawler access from the newest saved audit (free, local; never fetches).
  z.strictObject({ ...common, type: z.literal("ai_readiness") }),
  // Release 0.6.0: Google's AI features (AI Overviews, AI Mode) from Search Console (free); limit is the pages listed.
  z.strictObject({ ...common, type: z.literal("ai_search"), limit: limit(100) }),
  // Phase 13 A: one deduplicated technical-issues list from stored results (free sources; the Ahrefs Site Audit is paid, Stage B).
  z.strictObject({
    ...common,
    type: z.literal("technical_issues"),
    limit: limit(200),
    minSeverity: z.enum(["critical", "high", "medium", "low"]).optional(),
    sources: z.array(z.enum([...ISSUE_SOURCES, REMOVED_ISSUE_SOURCE])).min(1).max(ISSUE_SOURCES.length + 1).optional(),
    issueUrls: z.number().int().min(0).max(5).optional(),
    maxAgeDays: z.number().int().min(7).max(120).optional(),
  }),
  // Phase 13 A: Google's indexing of a sample of the site's URLs (URL Inspection within a daily budget, free).
  z.strictObject({
    ...common,
    type: z.literal("indexing_issues"),
    maxInspections: z.number().int().min(0).max(200).optional(),
    staleDays: z.number().int().min(1).max(90).optional(),
    limit: limit(50),
    trendMonths: z.number().int().min(0).max(12).optional(),
  }),
  // Phase 13 B: provider sections (paid) through the client's SEO data provider, with month-over-month from stored snapshots.
  z.strictObject({ ...common, type: z.literal("backlinks"), trendMonths: z.number().int().min(0).max(24).optional(), history: z.boolean().optional() }),
  z.strictObject({ ...common, type: z.literal("organic_visibility"), trendMonths: z.number().int().min(0).max(24).optional(), history: z.boolean().optional() }),
  z.strictObject({ ...common, type: z.literal("competitor_overview"), limit: limit(10), source: z.enum(["saved", "suggested", "saved_then_suggested"]).optional() }),
  z.strictObject({ ...common, type: z.literal("text"), text: freeText(2000).pipe(z.string().min(1)) }),
  // Release B: a reusable text block from the template file's `blocks` library (a glossary, a methodology note).
  z.strictObject({ ...common, type: z.literal("block"), block: id }),
  // Release 0.5.0 (C4): the yearly sections.
  z.strictObject({ ...common, type: z.literal("channel_yoy"), limit: limit(20), metric: z.enum(["sessions", "users", "keyEvents"]).optional() }),
  z.strictObject({ ...common, type: z.literal("page_groups"), groups: z.array(pageGroupSchema).min(1).max(12).optional() }),
  z.strictObject({
    ...common,
    type: z.literal("content_by_year"),
    group: lineText(40).optional(),
    maxYears: z.number().int().min(3).max(20).optional(),
    minYear: z.number().int().min(1995).max(2100).optional(),
  }),
  z.strictObject({
    ...common,
    type: z.literal("wins_misses"),
    limit: limit(10),
    goals: z
      .array(z.strictObject({ metric: z.enum(["clicks", "impressions", "sessions", "keyEvents"]), target: z.number().int().min(1), label: lineText(80).optional() }))
      .min(1)
      .max(6)
      .optional(),
  }),
] as const;

export const SECTION_TYPES = sectionSchemas.map((s) => s.shape.type.value);
export type SectionType = (typeof sectionSchemas)[number]["shape"]["type"]["value"];

export const SectionSchema = z.discriminatedUnion("type", sectionSchemas);
export type SectionSpec = z.infer<typeof SectionSchema>;

/** Default section titles (a section's own `title` wins). */
export const SECTION_TITLES: Record<SectionType, string> = {
  search_overview: "Search performance",
  branded_split: "Branded vs non-branded",
  organic_traffic: "Organic traffic (GA4)",
  top_queries: "Top queries",
  query_movers: "Query movers",
  page_movers: "Page movers",
  top_pages: "Top pages",
  landing_pages: "Top organic landing pages",
  tracked_keywords: "Tracked keywords",
  opportunities: "Opportunities",
  audit_changes: "Changes since the last audit",
  core_web_vitals_history: "Core Web Vitals history (real users)",
  tag_manager: "Tag Manager findings",
  data_spend: "Paid data spend this month",
  rank_trend: "Tracked keyword rank trends",
  keyword_gap: "Competitor keyword gap",
  site_crawl: "Site crawl",
  bing_overview: "Bing search performance",
  ai_readiness: "AI readiness",
  ai_search: "AI search performance",
  local_profile: "Local search (Google Business Profile)",
  ai_visibility: "AI search visibility",
  technical_issues: "Technical SEO issues",
  indexing_issues: "Google indexing",
  backlinks: "Backlinks",
  organic_visibility: "Organic search visibility",
  competitor_overview: "Competitors",
  text: "Note",
  block: "Note",
  channel_yoy: "Traffic by channel, year over year",
  page_groups: "Search clicks by page type",
  content_by_year: "Content by publish year",
  wins_misses: "Wins and misses",
};

export type SectionGroup = "search" | "analytics" | "site" | "seo_data" | "local" | "ai" | "other";
export type SectionCost = "free" | "free_key" | "paid" | "paid_optional";

/**
 * The section catalogue for the template builder (spec 13.6.1; Stage C reads it): each type's group, what it
 * costs (free, free with the user's own key, paid, or paid only with an option), what it needs, and one line
 * about what it shows.
 */
export const SECTION_CATALOGUE: Record<SectionType, { group: SectionGroup; cost: SectionCost; needs?: string; summary: string }> = {
  search_overview: { group: "search", cost: "free", needs: "Google Search Console", summary: "Clicks, impressions, CTR and average position against the comparison periods, with daily charts." },
  branded_split: { group: "search", cost: "free", needs: "Google Search Console", summary: "Branded and non-branded searches side by side." },
  organic_traffic: { group: "analytics", cost: "free", needs: "Google Analytics 4", summary: "Organic sessions, users, engagement and key events." },
  top_queries: { group: "search", cost: "free", needs: "Google Search Console", summary: "The searches that brought the most clicks." },
  query_movers: { group: "search", cost: "free", needs: "Google Search Console", summary: "Searches that gained or lost the most clicks." },
  page_movers: { group: "search", cost: "free", needs: "Google Search Console", summary: "Pages that gained or lost the most clicks." },
  top_pages: { group: "search", cost: "free", needs: "Google Search Console", summary: "The pages with the most clicks from search." },
  landing_pages: { group: "analytics", cost: "free", needs: "Google Analytics 4", summary: "Top organic landing pages by sessions." },
  tracked_keywords: { group: "search", cost: "paid_optional", needs: "Google Search Console (live ranks: DataForSEO, paid)", summary: "Positions of the client's tracked keywords; live Google ranks only with liveRanks." },
  opportunities: { group: "search", cost: "free", needs: "Google Search Console", summary: "Searches close to page one, low click-through results and pages competing for one search." },
  audit_changes: { group: "site", cost: "free", needs: "a saved audit", summary: "New and resolved audit findings since the last audit." },
  core_web_vitals_history: { group: "site", cost: "free_key", needs: "CRUX_API_KEY or PSI_API_KEY", summary: "Real-user Core Web Vitals week by week (Chrome UX Report)." },
  tag_manager: { group: "analytics", cost: "free", needs: "Google Tag Manager access", summary: "Findings from the client's Tag Manager container (opt-in)." },
  data_spend: { group: "other", cost: "free", summary: "Paid data used this month (operator information)." },
  rank_trend: { group: "search", cost: "free", needs: "stored rank checks", summary: "Tracked keyword positions over time from stored checks." },
  keyword_gap: { group: "seo_data", cost: "paid", needs: "the client's SEO data provider", summary: "Keywords competitors rank for and the client doesn't." },
  site_crawl: { group: "site", cost: "free", needs: "a saved local crawl", summary: "Broken links, redirects, titles and orphans from the newest local crawl." },
  bing_overview: { group: "search", cost: "free_key", needs: "BING_WEBMASTER_API_KEY", summary: "Bing clicks, impressions, top queries and crawl stats." },
  local_profile: { group: "local", cost: "paid", needs: "DataForSEO and a confirmed Google Business Profile", summary: "The Google Business Profile and map-pack positions." },
  ai_visibility: { group: "ai", cost: "paid", needs: "DataForSEO with AI_VISIBILITY_ENABLED=true", summary: "AI answers (Google AI Overviews, ChatGPT) that cite the site." },
  ai_readiness: { group: "ai", cost: "free", needs: "a saved audit", summary: "llms.txt and which AI crawlers robots.txt lets in." },
  ai_search: { group: "ai", cost: "free", needs: "Google Search Console", summary: "Clicks and impressions from Google's AI features (AI Overviews and AI Mode), their share of all search, and the top pages." },
  technical_issues: { group: "site", cost: "paid_optional", needs: "a saved audit or crawl (the Ahrefs Site Audit source is paid)", summary: "One deduplicated, severity-grouped list of technical problems from every stored source, with what changed since the last report." },
  indexing_issues: { group: "site", cost: "free", needs: "Google Search Console (uses the daily URL Inspection quota)", summary: "Google's verdict for key pages, top pages and a rotating sample of sitemap URLs, plus sitemap errors." },
  backlinks: { group: "seo_data", cost: "paid", needs: "the client's SEO data provider (DataForSEO, Ahrefs or Semrush)", summary: "Referring domains, backlinks and the provider's authority metric, with the change since last month from stored snapshots." },
  organic_visibility: { group: "seo_data", cost: "paid", needs: "the client's SEO data provider (DataForSEO, Ahrefs or Semrush)", summary: "Ranking keywords by position band and estimated organic traffic, with the trend from stored snapshots." },
  competitor_overview: { group: "seo_data", cost: "paid", needs: "the client's SEO data provider (DataForSEO, Ahrefs or Semrush)", summary: "Top organic competitors (saved ones first), shared keywords and their visibility next to the client's." },
  text: { group: "other", cost: "free", summary: "A fixed paragraph of your own." },
  block: { group: "other", cost: "free", summary: "A reusable text block from the template file's blocks library (a glossary, a methodology note)." },
  channel_yoy: { group: "analytics", cost: "free", needs: "Google Analytics 4", summary: "Sessions, users and key events per GA4 channel against the same dates a year earlier (all traffic, not only organic)." },
  page_groups: { group: "search", cost: "free", needs: "Google Search Console", summary: "Search clicks and impressions per page type (blog, services, locations\u2026) from Search Console page filters." },
  content_by_year: { group: "site", cost: "free", needs: "a saved local crawl and Google Search Console", summary: "Pages and search clicks by the year each page was published, from the newest saved crawl." },
  wins_misses: { group: "search", cost: "free", needs: "Google Search Console (GA4 for traffic goals)", summary: "Goals met or missed, and the biggest gains and losses, by fixed published thresholds." },
};

/**
 * Section types that always cost money (Phase 12: keyword_gap, local_profile, ai_visibility; Phase 13 B: backlinks,
 * organic_visibility, competitor_overview).
 * `tracked_keywords` is paid only with `liveRanks: true`.
 */
export const PAID_SECTION_TYPES: ReadonlySet<string> = new Set<string>(["keyword_gap", "local_profile", "ai_visibility", "backlinks", "organic_visibility", "competitor_overview"]);

/** True when a section spends money (and so needs `paid: true` in the template and allowPaid at run time). */
export function isPaidSection(s: SectionSpec): boolean {
  if (s.type === "technical_issues") return (s.sources ?? []).some((x) => PAID_ISSUE_SOURCES.has(x));
  return PAID_SECTION_TYPES.has(s.type) || (s.type === "tracked_keywords" && s.liveRanks === true);
}

// Cover (Release B): which fields the cover shows, in order, and who the report is for and from.
export const COVER_FIELDS = ["domain", "period", "compare", "generated", "preparedFor", "preparedBy", "badge"] as const;
export type CoverField = (typeof COVER_FIELDS)[number];
export const CoverSchema = z.strictObject({
  subtitle: lineText(160).optional(),
  preparedFor: lineText(120).optional(),
  preparedBy: lineText(120).optional(),
  fields: z.array(z.enum(COVER_FIELDS)).min(1).max(7).optional(),
});
export type CoverSpec = z.infer<typeof CoverSchema>;

export const TemplateSchema = z.strictObject({
  title: lineText(120).pipe(z.string().min(1)),
  description: lineText(300).optional(),
  period: PeriodSchema.optional(),
  compare: z.array(z.enum(COMPARISONS)).max(2).optional(),
  /** `onepage`: the compact executive layout (key figures, one chart, short lists) sized for one page. */
  layout: z.enum(["standard", "onepage"]).optional(),
  cover: CoverSchema.optional(),
  /** A contents page (a linked list of the sections) after the cover. Default false. */
  contents: z.boolean().optional(),
  /** Report theme for this template (beats the branding's theme). */
  theme: z.enum(THEME_IDS).optional(),
  sections: z.array(SectionSchema).min(1).max(40),
});
export type TemplateSpec = z.infer<typeof TemplateSchema>;

/** Reusable text blocks (Release B): commentary Markdown that a `block` section shows. */
export const MAX_BLOCK_CHARS = 20_000;
export const BlockSchema = z.strictObject({
  title: lineText(120).optional(),
  // Parsed when saved and loaded (SEC-1), so a block that can't render (a table over the limits) never reaches an export.
  text: freeText(MAX_BLOCK_CHARS)
    .pipe(z.string().min(1))
    .superRefine((text, ctx) => {
      try {
        const n = chartRefCount(parseNarrative(text));
        if (n > MAX_CHART_REFS) ctx.addIssue({ code: "custom", message: `has ${n} {{chart}} references; at most ${MAX_CHART_REFS}` });
      } catch (err) {
        if (!(err instanceof NarrativeParseError)) throw err;
        ctx.addIssue({ code: "custom", message: err.message });
      }
    }),
});
export type BlockSpec = z.infer<typeof BlockSchema>;

export const TemplateFileSchema = z.strictObject({
  version: z.literal(1),
  branding: BrandingSchema.optional(),
  defaults: z.strictObject({ template: id.optional(), formats: z.array(z.enum(FORMATS)).min(1).max(6).optional() }).optional(),
  // Optional: a file can hold only branding and defaults (a per-client branding override, say).
  templates: z.record(id, TemplateSchema).refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 50, "must have 1 to 50 templates").optional(),
  blocks: z.record(id, BlockSchema).refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 50, "must have 1 to 50 blocks").optional(),
});
export type TemplateFile = z.infer<typeof TemplateFileSchema>;

/** A template with its defaults filled in (period last_month, compare both). */
export interface ResolvedTemplateSpec extends TemplateSpec {
  period: Period;
  compare: Comparison[];
}

export function withTemplateDefaults(t: TemplateSpec): ResolvedTemplateSpec {
  return { ...t, period: t.period ?? { range: "last_month" }, compare: t.compare ?? ["previous_period", "previous_year"] };
}

export interface ValidationIssue {
  /** YAML path, e.g. `templates.monthly.sections[3].limit`; empty for the whole file. */
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  /** The parsed file, only when valid. */
  value?: TemplateFile;
}

/** `["templates","monthly","sections",3,"limit"]` → `templates.monthly.sections[3].limit`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const p of path) {
    if (typeof p === "number") out += `[${p}]`;
    else out += out ? `.${String(p)}` : String(p);
  }
  return out;
}

const DAY_MS = 86_400_000;
const dayOf = (s: string) => Date.parse(`${s}T00:00:00Z`);
const todayUtc = (today: Date) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());

/** Checks a custom range (template or run override). Returns problems as messages. */
export function customRangeProblems(start: string, end: string, today: Date): string[] {
  const problems: string[] = [];
  const s = dayOf(start);
  const e = dayOf(end);
  if (s > e) problems.push(`start (${start}) is after end (${end})`);
  else if ((e - s) / DAY_MS + 1 > MAX_SPAN_DAYS) problems.push(`the period spans more than ${MAX_SPAN_DAYS} days`);
  const latest = todayUtc(today) - GSC_LAG_DAYS * DAY_MS;
  if (e > latest) problems.push(`end (${end}) is less than ${GSC_LAG_DAYS} days ago; Search Console data isn't complete yet, so end on ${new Date(latest).toISOString().slice(0, 10)} or earlier`);
  return problems;
}

/** Rules beyond the shape (12.A.2). Pure. */
export function semanticIssues(file: TemplateFile, today: Date, opts: { knownBlocks?: ReadonlySet<string> } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (path: PropertyKey[], message: string) => issues.push({ path: formatPath(path), message });
  const templates = file.templates ?? {};
  if (file.defaults?.template && file.templates && !Object.hasOwn(templates, file.defaults.template) && file.defaults.template !== "monthly") {
    push(["defaults", "template"], `no template "${file.defaults.template}" in this file (and it isn't the builtin "monthly")`);
  }
  for (const [tid, t] of Object.entries(templates)) {
    const base = ["templates", tid];
    if (t.compare && new Set(t.compare).size !== t.compare.length) push([...base, "compare"], "entries must be unique");
    if (t.cover?.fields) {
      if (new Set(t.cover.fields).size !== t.cover.fields.length) push([...base, "cover", "fields"], "entries must be unique");
      for (const f of ["preparedFor", "preparedBy"] as const) {
        if (t.cover.fields.includes(f) && !t.cover[f]) push([...base, "cover", "fields"], `cover.fields lists ${f} but cover.${f} isn't set`);
      }
    }
    if (t.period?.range === "custom") {
      for (const p of customRangeProblems(t.period.start, t.period.end, today)) push([...base, "period"], p);
    }
    const seen = new Map<string, number>();
    // One indexing section per template: each tops up URL Inspection, and two would spend the daily budget twice (R-2).
    const firstIndexing = t.sections.findIndex((s) => s.type === "indexing_issues");
    t.sections.forEach((s, i) => {
      if (s.type === "indexing_issues" && i !== firstIndexing) push([...base, "sections", i, "type"], `a template can have only one indexing_issues section (also sections[${firstIndexing}])`);
      const at = [...base, "sections", i];
      const first = seen.get(s.id);
      if (first !== undefined) push([...at, "id"], `duplicate section id "${s.id}" (also sections[${first}])`);
      else seen.set(s.id, i);
      if (s.type === "tag_manager" && s.optional !== true) push([...at, "optional"], "a tag_manager section must set optional: true (Tag Manager findings are opt-in)");
      if (isPaidSection(s) && s.paid !== true) {
        push(
          [...at, "paid"],
          s.type === "tracked_keywords"
            ? "liveRanks: true is a paid live SERP check, so the section must set paid: true"
            : s.type === "technical_issues"
              ? "the ahrefs_site_audit source spends Ahrefs units, so the section must set paid: true"
              : `${s.type} is paid, so the section must set paid: true`,
        );
      }
      if (s.type === "technical_issues") {
        if (s.sources && new Set(s.sources).size !== s.sources.length) push([...at, "sources"], "entries must be unique");
        // A 0.1.0 template pairing issueUrls with the removed semrush_site_audit source still loads (warned about in validateTemplateText).
        const hasRemoved = (s.sources as readonly string[] | undefined)?.includes(REMOVED_ISSUE_SOURCE) === true;
        if ((s.issueUrls ?? 0) > 0 && !hasRemoved && !(s.sources ?? []).some((x) => PAID_ISSUE_SOURCES.has(x))) push([...at, "issueUrls"], "issueUrls needs the ahrefs_site_audit source (it fetches example URLs from the provider)");
      }
      if (s.type === "block" && !Object.hasOwn(file.blocks ?? {}, s.block) && !opts.knownBlocks?.has(s.block)) {
        push([...at, "block"], `no block "${s.block}" in this file or the global template file`);
      }
      if (s.type === "core_web_vitals_history") {
        if (s.scope === "url" && !s.url) push([...at, "url"], "scope: url needs a url");
        if (s.url && s.scope !== "url") push([...at, "url"], "url is only used with scope: url");
      }
      if (s.type === "page_groups" && s.groups) {
        const problem = validatePageGroups(s.groups);
        if (problem) push([...at, "groups"], problem);
      }
    });
  }
  return issues;
}

/** Layout problems that don't stop a template loading (Release B). Pure. */
export function semanticWarnings(file: TemplateFile): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const [tid, t] of Object.entries(file.templates ?? {})) {
    const base = ["templates", tid];
    if (t.layout === "onepage" && (t.contents === true || t.sections.some((s) => s.pageBreakBefore === true))) {
      out.push({ path: formatPath(base), message: "onepage reports ignore contents and page breaks" });
    }
    if (t.sections[0]?.pageBreakBefore === true) {
      out.push({ path: formatPath([...base, "sections", 0, "pageBreakBefore"]), message: "a page break before the first section does nothing" });
    }
    // Release 0.5.0 (C1): a year range's previous period is the previous year.
    if (t.period && YEAR_RANGES.has(t.period.range) && t.compare?.length === 1 && t.compare[0] === "previous_period") {
      out.push({ path: formatPath([...base, "compare"]), message: `for ${t.period.range}, the previous period is the same as the previous year; the report shows it as previous_year` });
    }
    // The client's own page groups aren't known here, so a name that isn't a default group is only a warning.
    t.sections.forEach((s, i) => {
      if (s.type !== "content_by_year" || s.group === undefined) return;
      const g = s.group.toLowerCase();
      if (g === OTHER_GROUP.toLowerCase() || DEFAULT_PAGE_GROUPS.some((d) => d.name.toLowerCase() === g)) return;
      out.push({ path: formatPath([...base, "sections", i, "group"]), message: `no default page group named "${s.group}"; the client's own groups may have it` });
    });
  }
  return out;
}

function zodIssues(error: z.ZodError): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const k of issue.keys) out.push({ path: formatPath([...issue.path, k]), message: `unknown field "${k}"` });
      continue;
    }
    // A section with an unknown type: name the valid ones.
    if (issue.code === "invalid_union" && "discriminator" in issue && issue.discriminator === "type") {
      out.push({ path: formatPath(issue.path), message: `unknown section type; use one of ${SECTION_TYPES.join(", ")}` });
      continue;
    }
    if (issue.code === "invalid_union" && "discriminator" in issue && issue.discriminator === "range") {
      out.push({ path: formatPath(issue.path), message: "range must be last_month, last_quarter, last_n_days, custom, year_to_date, last_year or last_12_months" });
      continue;
    }
    out.push({ path: formatPath(issue.path), message: issue.message });
  }
  return out;
}

export interface ValidateOptions {
  today?: Date;
  /** Resolves a branding.logo path and says whether it exists (warning only). */
  logoExists?: (logo: string) => boolean;
  /** Block ids that another file provides (the global file, when validating a client file). */
  knownBlocks?: ReadonlySet<string>;
}

/**
 * Parse and validate a template file's text. YAML syntax errors carry line and
 * column; files over 256 KB and alias bombs are refused before any further work.
 */
export function validateTemplateText(text: string, opts: ValidateOptions = {}): ValidationResult {
  const today = opts.today ?? new Date();
  if (Buffer.byteLength(text, "utf8") > MAX_TEMPLATE_BYTES) {
    return { valid: false, errors: [{ path: "", message: `the file is larger than ${MAX_TEMPLATE_BYTES / 1024} KB` }], warnings: [] };
  }
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  if (doc.errors.length) {
    return {
      valid: false,
      errors: doc.errors.map((e) => {
        const pos = e.linePos?.[0];
        return { path: "", message: `YAML ${pos ? `line ${pos.line}, column ${pos.col}` : "error"}: ${e.message.split("\n")[0]!.replace(/ at line \d+, column \d+:?$/, "")}` };
      }),
      warnings: [],
    };
  }
  let raw: unknown;
  try {
    raw = doc.toJS({ maxAliasCount: MAX_ALIAS_COUNT });
  } catch (err) {
    return { valid: false, errors: [{ path: "", message: `YAML: ${(err as Error).message.split("\n")[0]} (at most ${MAX_ALIAS_COUNT} aliases)` }], warnings: [] };
  }
  const parsed = TemplateFileSchema.safeParse(raw);
  if (!parsed.success) return { valid: false, errors: zodIssues(parsed.error), warnings: [] };
  const errors = semanticIssues(parsed.data, today, opts.knownBlocks ? { knownBlocks: opts.knownBlocks } : {});
  const warnings: ValidationIssue[] = semanticWarnings(parsed.data);
  const logo = parsed.data.branding?.logo;
  if (logo && opts.logoExists && !opts.logoExists(logo)) {
    warnings.push({ path: "branding.logo", message: `${logo} doesn't exist; reports are rendered without a logo until it does` });
  }
  (parsed.data.templates ? Object.entries(parsed.data.templates) : []).forEach(([id, t]) =>
    t.sections.forEach((s, i) => {
      if (s.type === "technical_issues" && (s.sources as readonly string[] | undefined)?.includes(REMOVED_ISSUE_SOURCE)) {
        warnings.push({ path: `templates.${id}.sections[${i}].sources`, message: `${REMOVED_ISSUE_SOURCE}: ${REMOVED_ISSUE_SOURCE_NOTE} It is skipped when the report runs; you can remove it.${(s.issueUrls ?? 0) > 0 && !(s.sources ?? []).some((x) => PAID_ISSUE_SOURCES.has(x)) ? " issueUrls has no source left to fetch example URLs from, so it is ignored." : ""}` });
      }
    }),
  );
  return errors.length ? { valid: false, errors, warnings } : { valid: true, errors: [], warnings, value: parsed.data };
}
