# Crawlmark SEO plugin

This plugin adds [crawlmark](https://github.com/idrewlong/crawlmark-mcp), an MCP server for SEO audits and client reports, to Claude. Ask for a monthly report, an audit with what changed since last time, or a list of quick wins, and Claude writes it from your real Search Console, GA4 and site data.

## Install

In Claude Code:

```text
/plugin install crawlmark --marketplace idrewlong/crawlmark-mcp
```

## What it runs

The plugin has no code of its own. It starts the crawlmark MCP server from npm at a pinned version:

```text
npx -y crawlmark-mcp@0.5.1
```

The server runs on your computer. It needs Node 22.13 or later, and Google Chrome for Lighthouse, accessibility and rendering checks.

## Set up

Run the setup wizard once in a terminal. It asks for each data source you use (Google, DataForSEO, Ahrefs, Semrush, PageSpeed, Bing), checks each credential, and finds your clients. You can skip its step that adds crawlmark to your AI apps, because the plugin does that.

```bash
npx crawlmark-mcp@latest setup
```

Your settings and keys are saved in `~/.crawlmark` on your computer, never in the plugin. Then ask Claude to run `setup_status` to see what's working.

## What it sends and where

crawlmark only contacts the services you set up, and the sites you ask it to check:

- Google Search Console, GA4 and Tag Manager, with read-only access;
- DataForSEO, Ahrefs or Semrush, with your own API key, within monthly spend caps;
- Google PageSpeed Insights, the Chrome UX Report and Bing Webmaster Tools, if you add their keys;
- your clients' websites and any URL you ask it to audit.

It has no telemetry and sends nothing to its author.

## Privacy policy

See [PRIVACY.md](https://github.com/idrewlong/crawlmark-mcp/blob/main/PRIVACY.md) for what crawlmark collects, how it's stored, who it's shared with, how long it's kept and how to get in touch.

## Support

Report problems in [GitHub issues](https://github.com/idrewlong/crawlmark-mcp/issues). The [main README](https://github.com/idrewlong/crawlmark-mcp#readme) documents every tool.

## License

MIT
