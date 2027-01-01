# Privacy policy

crawlmark is an open-source MCP server and command-line tool that runs on your own computer. Nobody operates a crawlmark service: there's no crawlmark account, server or analytics, and the author never receives your data.

This policy covers the `crawlmark-mcp` npm package, the Claude Desktop bundle (`crawlmark.mcpb`) and the crawlmark plugin for Claude.

## What crawlmark collects

crawlmark collects nothing about you for itself. It has no telemetry and sends no usage data to its author.

To do its job, it reads data that you connect it to:

- **Google Search Console, Google Analytics 4 and Google Tag Manager**, with the Google account or service account you set up. The Google sign-in asks for read-only access.
- **Optional paid SEO data providers**: DataForSEO, Ahrefs or Semrush, with your own API keys.
- **Optional Google and Bing APIs**: PageSpeed Insights, the Chrome UX Report and Bing Webmaster Tools, with your own API keys.
- **Websites**: your clients' sites, and any URL you ask it to check, fetched directly or with headless Chrome. Crawls obey robots.txt.
- **An alert webhook, if you set one**: the scheduled command-line jobs send alert summaries (client domains, findings, and rank or traffic drops) to the incoming webhook in `ALERT_WEBHOOK_URL`, such as a Slack channel. The MCP server never sends them.
- **Files you point it at**: server access logs and Search Console exports, read from the folders you allow.

## How it's used and stored

Everything crawlmark keeps is stored on your computer, in its data folder: `~/.crawlmark` by default, or the folder set by `CRAWLMARK_HOME`. That folder holds:

- your client list (`clients.yaml`) and report templates;
- your API keys (`.env`) and Google sign-in token, with the email address of the Google account you signed in with;
- a local database with cached API responses, saved audits, rank history, Search Console history and paid API spend;
- a log of tool calls (tool name, client, duration and whether it succeeded), used only by the `usage_summary` tool;
- reports you export (Markdown, HTML, PDF, Word and PowerPoint files).

crawlmark uses this data only to answer your requests: audits, reports and the questions you ask through your AI app.

## Third-party sharing

crawlmark sends requests only to the services above, and only the details each request needs: for example, a site's domain and the keywords you track, sent to your SEO data provider. The `log_analysis` tool also downloads Google's published list of crawler IP addresses once a week, to verify Googlebot hits. These services handle that data under their own privacy policies:

- [Google](https://policies.google.com/privacy)
- [DataForSEO](https://dataforseo.com/privacy-policy)
- [Ahrefs](https://ahrefs.com/legal/privacy-policy)
- [Semrush](https://www.semrush.com/company/legal/privacy-policy/)
- [Microsoft (Bing)](https://privacy.microsoft.com/privacystatement)

The command-line tool checks npm for a newer version at most once a day. That request is a plain download of the package's public version number and carries no data about you. Set `CRAWLMARK_NO_UPDATE_CHECK=1` to turn it off. The MCP server never makes this check.

What crawlmark returns to your AI app (Claude, ChatGPT, Cursor and others) is handled under that app's privacy policy. crawlmark doesn't read your chat history, memory or other files in the app.

## Data retention

Data stays on your computer until you delete it. crawlmark also removes some data on its own:

- cached API responses when they expire;
- Semrush figures after 31 days, and Ahrefs figures after 25 months;
- tool-call log entries older than 365 days.

To remove everything, delete the data folder. To revoke Google access, remove crawlmark at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## Contact

Ask questions or report a problem in [GitHub issues](https://github.com/idrewlong/crawlmark-mcp/issues). Report security issues privately, as [SECURITY.md](SECURITY.md) explains.

## Changes

Changes to this policy are made in this file, and its history is on [GitHub](https://github.com/idrewlong/crawlmark-mcp/commits/main/PRIVACY.md).
