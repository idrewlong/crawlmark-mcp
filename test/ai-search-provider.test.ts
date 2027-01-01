/**
 * Release 0.6.0: Search Console's generative AI scope and the brandedClassification dimension at the provider and
 * gsc_query: request bodies, cache keys, saved-history bypass, exclusions and what is refused before a request.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fake, filtersOf, row } from "./helpers/fake-analytics.js";

vi.mock("googleapis", async () => (await import("./helpers/fake-analytics.js")).googleapisMock);
vi.mock("../src/providers/google.js", async () => (await import("./helpers/fake-analytics.js")).googleProviderMock);
const c = vi.hoisted(() => ({ client: { slug: "example.com", domain: "example.com", gscProperty: "sc-domain:example.com" } as Record<string, unknown> }));
vi.mock("../src/clients.js", () => ({ resolveClient: vi.fn(async () => c.client) }));

const { gscAiQuery, gscQuery, gscTotals } = await import("../src/providers/gsc.js");
const { db } = await import("../src/lib/store.js");
const { cacheKey } = await import("../src/lib/cache.js");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
const { registerRawTools } = await import("../src/tools/raw.js");

const RANGE = { startDate: "2026-09-01", endDate: "2026-09-30" };
const client = (gscExcludeQueries: string[] = []) => ({ slug: "example.com", domain: "example.com", gscProperty: "sc-domain:example.com", gscExcludeQueries }) as never;
const cacheKeys = () => (db.prepare("SELECT key FROM cache").all() as { key: string }[]).map((r) => r.key);

beforeEach(() => {
  fake.reset();
  db.exec("DELETE FROM cache");
  db.exec("DELETE FROM gsc_monthly");
  c.client = { slug: "example.com", domain: "example.com", gscProperty: "sc-domain:example.com" };
});

describe("requests without the new options", () => {
  it("keep their exact body and cache key", async () => {
    fake.gsc = () => [row(["a"], 1, 10)];
    await gscQuery(client(), { ...RANGE, dimensions: ["query"], rowLimit: 50 });
    expect(JSON.stringify(fake.gscCalls[0])).toBe('{"startDate":"2026-09-01","endDate":"2026-09-30","dimensions":["query"],"rowLimit":50}');
    expect(cacheKeys()).toEqual([cacheKey("gsc2", "fake-analytics-identity", "sc-domain:example.com", { ...RANGE, dimensions: ["query"], rowLimit: 50 })]);
  });

  it('scope: "overall" is the same request and the same cache entry as leaving it out', async () => {
    fake.gsc = () => [row([], 1, 10)];
    await gscTotals(client(), RANGE);
    await gscQuery(client(), { ...RANGE, dimensions: [], scope: "overall" });
    expect(fake.gscCalls).toHaveLength(1);
    expect(fake.gscCalls[0]).not.toHaveProperty("scope");
  });
});

describe("gscAiQuery", () => {
  it("sends scope generativeAi with page filters, and returns rows without a position", async () => {
    fake.gsc = () => [{ keys: ["https://example.com/a"], clicks: 3, impressions: 200, ctr: 0.015 }];
    const rows = await gscAiQuery(client(), { ...RANGE, dimensions: ["page"], pageContains: "/a", rowLimit: 5 });
    expect(rows).toEqual([{ keys: ["https://example.com/a"], clicks: 3, impressions: 200, ctr: 1.5 }]);
    expect(fake.gscCalls).toEqual([
      { ...RANGE, dimensions: ["page"], rowLimit: 5, dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "contains", expression: "/a" }] }], scope: "generativeAi" },
    ]);
  });

  it("never sends the client's exclusions", async () => {
    await gscAiQuery(client(["example login"]), { ...RANGE, dimensions: [] });
    expect(fake.gscCalls).toHaveLength(1);
    expect(filtersOf(fake.gscCalls[0]!)).toEqual([]);
  });

  it("is cached apart from the overall request for the same range", async () => {
    fake.gsc = (b) => [row([], b.scope ? 1 : 100, 1000)];
    expect((await gscTotals(client(), RANGE)).clicks).toBe(100);
    expect((await gscAiQuery(client(), { ...RANGE, dimensions: [] }))[0]!.clicks).toBe(1);
    await gscAiQuery(client(), { ...RANGE, dimensions: [] });
    expect(fake.gscCalls).toHaveLength(2);
    expect(new Set(cacheKeys()).size).toBe(2);
  });

  it("never reads saved monthly history, and never writes to it", async () => {
    const old = { startDate: "2020-01-01", endDate: "2020-01-31" };
    db.prepare("INSERT INTO gsc_monthly (client, property, month, kind, key, clicks, impressions, ctr, position, complete, captured_at) VALUES (?, ?, '2020-01', 'totals', '', 9, 90, 10, 1, 1, 1)").run("example.com", "sc-domain:example.com");
    // The same range is answered from history without the scope.
    expect((await gscTotals(client(), old)).clicks).toBe(9);
    expect(fake.gscCalls).toHaveLength(0);
    expect(await gscAiQuery(client(), { ...old, dimensions: [] })).toEqual([]);
    expect(fake.gscCalls).toHaveLength(1);
    expect((db.prepare("SELECT COUNT(*) AS n FROM gsc_monthly").get() as { n: number }).n).toBe(1);
  });

  it.each([
    ["the query dimension", { dimensions: ["query"] }, /can't group by query/],
    ["the brandedClassification dimension", { dimensions: ["page", "brandedClassification"] }, /can't group by brandedClassification/],
    ["a query filter", { queryContains: "plumber" }, /can't filter by query/],
    ["a query regex", { queryRegex: "^plumb" }, /can't filter by query/],
  ])("refuses %s before any request", async (_n, opts, message) => {
    await expect(gscAiQuery(client(), { ...RANGE, ...opts } as never)).rejects.toThrow(message);
    expect(fake.gscCalls).toHaveLength(0);
  });

  it("gscQuery refuses the AI scope, so its rows never carry a made-up position 0", async () => {
    await expect(gscQuery(client(), { ...RANGE, scope: "generativeAi" })).rejects.toThrow(/gscAiQuery/);
    expect(fake.gscCalls).toHaveLength(0);
  });
});

describe("brandedClassification", () => {
  it("is requested raw: no exclusion filter and no second request", async () => {
    fake.gsc = () => [row(["BRANDED"], 5, 50)];
    const rows = await gscQuery(client(["example login"]), { ...RANGE, dimensions: ["brandedClassification"] });
    expect(rows).toEqual([{ keys: ["BRANDED"], clicks: 5, impressions: 50, ctr: 10, position: 5 }]);
    expect(fake.gscCalls).toHaveLength(1);
    expect(fake.gscCalls[0]!.dimensions).toEqual(["brandedClassification"]);
    expect(filtersOf(fake.gscCalls[0]!)).toEqual([]);
  });

  it("refuses a query filter before any request", async () => {
    await expect(gscQuery(client(), { ...RANGE, dimensions: ["brandedClassification"], queryContains: "x" })).rejects.toThrow(/brandedClassification can't be combined with a query filter/);
    expect(fake.gscCalls).toHaveLength(0);
  });
});

describe("gsc_query tool", () => {
  async function mcp() {
    const server = new McpServer({ name: "t", version: "0" });
    registerRawTools(server);
    const cl = new Client({ name: "c", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), cl.connect(b)]);
    return cl;
  }
  const textOf = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

  it("returns AI rows without a position", async () => {
    fake.gsc = () => [{ keys: ["2026-09-01"], clicks: 1, impressions: 50, ctr: 0.02 }];
    const text = textOf(await (await mcp()).callTool({ name: "gsc_query", arguments: { client: "example.com", ...RANGE, scope: "generativeAi", dimensions: ["date"] } }));
    expect(text).toContain("2026-09-01");
    expect(text).not.toContain("position");
    expect(fake.gscCalls[0]!.scope).toBe("generativeAi");
  });

  it("explains an unsupported combination, and its description says what AI scope can't do", async () => {
    const cl = await mcp();
    const r = await cl.callTool({ name: "gsc_query", arguments: { client: "example.com", scope: "generativeAi", dimensions: ["query"] } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain("can't group by query");
    expect(fake.gscCalls).toHaveLength(0);
    const tool = (await cl.listTools()).tools.find((t) => t.name === "gsc_query")!;
    expect(tool.description).toMatch(/generativeAi/);
    expect(tool.description).toMatch(/exclusions|gscExcludeQueries/);
  });
});
