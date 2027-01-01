/**
 * What the directories check before listing crawlmark:
 * - Claude's plugin and connector directories: every tool has a title and a readOnlyHint or destructiveHint,
 *   local servers ship a privacy policy (README section, manifest privacy_policies), and the plugin pins
 *   the npm package to an exact version.
 * - The official MCP Registry: server.json names the npm package at the same version, and package.json's
 *   mcpName matches server.json's name.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");

const root = join(import.meta.dirname, "..");
const readJson = (p: string) => JSON.parse(readFileSync(join(root, p), "utf8"));
const pkg = readJson("package.json");
const manifest = readJson("mcpb/manifest.json");
const serverJson = readJson("server.json");
const pluginDir = "plugins/crawlmark";
const plugin = readJson(`${pluginDir}/.claude-plugin/plugin.json`);
const pluginMcp = readJson(`${pluginDir}/.mcp.json`);
const marketplace = readJson(".claude-plugin/marketplace.json");

// Same list as src/server.ts.
const toolModules = await Promise.all([
  import("../src/tools/reports.js"),
  import("../src/tools/competitors.js"),
  import("../src/tools/brand.js"),
  import("../src/tools/opportunities.js"),
  import("../src/tools/ranks.js"),
  import("../src/tools/gtm.js"),
  import("../src/tools/crawl.js"),
  import("../src/tools/logs.js"),
  import("../src/tools/index-import.js"),
  import("../src/tools/bing.js"),
  import("../src/tools/local.js"),
  import("../src/tools/ai-visibility.js"),
  import("../src/tools/raw.js"),
  import("../src/tools/setup.js"),
]);

async function listAllTools() {
  const server = new McpServer({ name: "t", version: "0" });
  for (const mod of toolModules) {
    for (const [key, fn] of Object.entries(mod)) if (key.startsWith("register") && typeof fn === "function") (fn as (s: unknown) => void)(server);
  }
  const client = new Client({ name: "c", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return (await client.listTools()).tools;
}

describe("tool annotations", () => {
  it("every tool has a title and a readOnlyHint or destructiveHint", async () => {
    const tools = await listAllTools();
    expect(tools.length).toBe(manifest.tools.length);
    const missing = tools
      .filter((t) => !t.title || (t.annotations?.readOnlyHint !== true && typeof t.annotations?.destructiveHint !== "boolean"))
      .map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("tool names are 64 characters or fewer", async () => {
    for (const t of await listAllTools()) expect(t.name.length).toBeLessThanOrEqual(64);
  });
});

describe("privacy policy", () => {
  it("PRIVACY.md covers collection, storage, sharing, retention and contact", () => {
    const text = readFileSync(join(root, "PRIVACY.md"), "utf8");
    for (const heading of ["## What crawlmark collects", "## How it's used and stored", "## Third-party sharing", "## Data retention", "## Contact"]) {
      expect(text).toContain(heading);
    }
    expect(pkg.files).toContain("PRIVACY.md");
  });

  it("the README has a Privacy policy section linking PRIVACY.md", () => {
    const readme = readFileSync(join(root, "README.md"), "utf8");
    expect(readme).toMatch(/^Privacy policy\n-+\n[\s\S]*\(PRIVACY\.md\)/m);
  });

  it("the MCPB manifest lists the policy as an HTTPS URL", () => {
    expect(manifest.privacy_policies).toEqual(["https://github.com/idrewlong/crawlmark-mcp/blob/main/PRIVACY.md"]);
  });
});

describe("versions stay in step", () => {
  it("server.json, the MCPB manifest, the plugin and its npx pin all use package.json's version", () => {
    expect(manifest.version).toBe(pkg.version);
    expect(serverJson.version).toBe(pkg.version);
    expect(serverJson.packages).toEqual([{ registryType: "npm", identifier: pkg.name, version: pkg.version, transport: { type: "stdio" } }]);
    expect(plugin.version).toBe(pkg.version);
    expect(readFileSync(join(root, pluginDir, "README.md"), "utf8")).toContain(`npx -y ${pkg.name}@${pkg.version}`);
    expect(pluginMcp).toEqual({ mcpServers: { crawlmark: { command: "npx", args: ["-y", `${pkg.name}@${pkg.version}`] } } });
  });

  it("package.json's mcpName matches server.json's name in the io.github.idrewlong namespace", () => {
    expect(pkg.mcpName).toBe(serverJson.name);
    expect(serverJson.name).toMatch(/^io\.github\.idrewlong\//);
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
  });
});

describe("Claude plugin", () => {
  it("the marketplace points at the plugin folder", () => {
    expect(marketplace.plugins).toEqual([expect.objectContaining({ name: plugin.name, source: `./${pluginDir}` })]);
  });

  it("the plugin has a README of at least 40 words with a privacy section, and a license", () => {
    const readme = readFileSync(join(root, pluginDir, "README.md"), "utf8").replace(/```[\s\S]*?```/g, "");
    expect(readme.split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(40);
    expect(readme).toContain("## Privacy policy");
    expect(plugin.license).toBe(pkg.license);
  });

  it("the plugin folder holds only small text files and no package-manager config", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (f === ".DS_Store") continue; // git-ignored, so never in the repository the directory reads
        if (statSync(p).isDirectory()) walk(p);
        else files.push(relative(join(root, pluginDir), p).split(sep).join("/"));
      }
    };
    walk(join(root, pluginDir));
    expect(files.sort()).toEqual([".claude-plugin/plugin.json", ".mcp.json", "README.md"]);
    for (const f of [".npmrc", "package.json", "package-lock.json"]) expect(existsSync(join(root, pluginDir, f))).toBe(false);
  });
});
