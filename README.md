# Nate Danilovich · portfolio

Live site: https://bullrunsoftwares.pages.dev (Cloudflare Pages). Older Netlify copy: https://smallmarketsoftwares.netlify.app

| Page | What it is |
|---|---|
| `/` | Home. NOCO Payback and a live Bull Run card side by side, Agent Studio, experience, contact. |
| `/lab` | **Bull Run.** Before you buy a stock, read this: a three-line Stock read (what Wall Street expects; a realistic 1-year range shown next to analysts' low-high targets and the options market's expected move; the biggest risk), then TradingView's live chart. Everything else (Wall Street detail, how the range is built, signals, charts) sits in one Details section. Also a forecast fan chart, a portfolio backtest and a CSV business analyzer. No buy or sell calls. |
| `/agents` | **Agent Studio.** Start from a small-business template (review replies, quote-request follow-up, customer emails, appointment reminders, social posts), each with an estimated time saved and its math. It designs the AI team: roles, handoffs, checks and every agent's instructions. Paste your own text (an email, reviews, a lead list) and run the team live on a free open model, with a live flow showing each handoff, or export it. |
| `/noco-payback` | **NOCO Payback.** The UB AI for Good prototype: customer app and staff console on one calculation engine. |

## How it's built

Plain HTML, CSS and JavaScript. No framework, no chart library, no build step.

- `lab-core.js`: the statistics, forecast simulation and charts, shared by every page
- `tech-data.js`: saved daily closes (Yahoo Finance) so the pages work offline; the hosted site refreshes them
- `retail-data.js`: U.S. Census Bureau Advance Retail Sales by store type (via FRED), the Business tab's starting data
- `lib/street.mjs`: `/api/street`, Wall Street data from Finnhub, the options market's implied volatility from Nasdaq's public option chain (at-the-money straddle, no key), Financial Modeling Prep (price targets, upgrades and downgrades) and Nasdaq.com's public analyst pages (target history and estimate trend, Zacks data, no key)
- `lib/insight.mjs`: `/api/insight`, the economy (10-year Treasury yield and 3-month bill from Yahoo Finance; inflation and unemployment from the Bureau of Labor Statistics' public API; no keys) and an AI read of a stock's facts (news score, summary, what to watch). The page does the math; the model only scores headlines and explains
- `lib/agent.mjs`: `/api/agent`, designs a team from the visitor's answers and runs one agent step on Groq, Gemini or Claude (whichever key is set), with per-visitor and daily caps

The server code in `lib/` doesn't depend on a host. Two thin adapters call it:

- **Cloudflare Pages** (project `bullrunsoftwares`): `functions/api/*.js` (plus `functions/api/quotes/[[path]].js`, the Yahoo Finance price proxy), `_redirects` (old `/relay` link to `/agents`) and `_headers`. Build command: none. Output directory: `/`
- **Netlify:** `netlify/functions/*.mjs` and `netlify.toml`. Netlify stores the usage caps and cached AI reads in Netlify Blobs; on Cloudflare they're kept in memory, so the caps are looser

## Settings (Cloudflare: Settings → Variables and Secrets. Netlify: Site configuration → Environment variables)

| Variable | Needed for |
|---|---|
| `FINNHUB_KEY` | Analyst ratings, earnings, key numbers and headlines in Bull Run |
| `FMP_KEY` (optional) | Analyst price targets, upgrades and downgrades |
| `GROQ_API_KEY` | Live runs in Agent Studio and Bull Run's AI news read. Free key from console.groq.com; uses `openai/gpt-oss-120b` (change with `GROQ_MODEL`) |
| `GEMINI_API_KEY` (alternative) | Free key from aistudio.google.com; uses `gemini-3.1-flash-lite` (change with `GEMINI_MODEL`) |
| `ANTHROPIC_API_KEY` (alternative, paid) | Uses `claude-haiku-4-5` (change with `ANTHROPIC_MODEL`) |
| `INSIGHT_DAILY_CAP` / `INSIGHT_VISITOR_CAP` (optional) | Bull Run AI reads per day for the site (default 400) and per visitor (default 60). Results are cached per stock per day |
| `AGENT_DAILY_CAP` / `AGENT_VISITOR_CAP` (optional) | Model calls per day for the whole site (default 300) and per visitor (default 24) |

Without the keys, every page still works: Bull Run uses prices and its own statistics, and Agent Studio designs and exports teams.

Statistics and simulations only. Nothing here is investment advice.
