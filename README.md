# Nate Danilovich · portfolio

Live site: https://smallmarketsoftwares.netlify.app

| Page | What it is |
|---|---|
| `/` | Home. NOCO Payback and a live Bull Run card side by side, Agent Studio, experience, contact. |
| `/lab` | **Bull Run.** Real daily prices for large US stocks (any ticker can be added), trend and risk stats, a year-ahead simulation, a portfolio backtest and a CSV business analyzer that opens on real U.S. Census retail sales. The Outlook card turns real data into small calls you can track: simulation odds, trend, analyst ratings, price targets and earnings history. The Wall Street view adds the price-target range and its monthly history against the actual price, upgrades and downgrades, and the EPS estimate trend, each labeled with its source. TradingView's free chart and technical summary widgets sit alongside for comparison. |
| `/agents` | **Agent Studio.** Describe a job in a few answers and it designs an AI agent team: roles, handoffs, checks and every agent's instructions. Export it, or run it live on a free open model, one visible call per agent. |
| `/noco-payback` | **NOCO Payback.** The UB AI for Good prototype: customer app and staff console on one calculation engine. |

## How it's built

Plain HTML, CSS and JavaScript. No framework, no chart library, no build step.

- `lab-core.js`: the statistics, forecast simulation and charts, shared by every page
- `tech-data.js`: saved daily closes (Yahoo Finance) so the pages work offline; the hosted site refreshes them
- `retail-data.js`: U.S. Census Bureau Advance Retail Sales by store type (via FRED), the Business tab's starting data
- `netlify/functions/street.mjs`: `/api/street`, Wall Street data from Finnhub, Financial Modeling Prep (price targets, upgrades and downgrades) and Nasdaq.com's public analyst pages (target history and estimate trend, Zacks data, no key)
- `netlify/functions/agent.mjs`: `/api/agent`, runs one agent step on Groq, Gemini or Claude (whichever key is set), with per-visitor and daily caps
- `netlify.toml`: functions, the Yahoo Finance price proxy, and the old `/relay` link redirecting to `/agents`

## Settings (Netlify → Site configuration → Environment variables)

| Variable | Needed for |
|---|---|
| `FINNHUB_KEY` | Analyst ratings, earnings, key numbers and headlines in Bull Run |
| `FMP_KEY` (optional) | Analyst price targets, upgrades and downgrades |
| `GROQ_API_KEY` | Live runs in Agent Studio. Free key from console.groq.com; uses `openai/gpt-oss-120b` (change with `GROQ_MODEL`) |
| `GEMINI_API_KEY` (alternative) | Free key from aistudio.google.com; uses `gemini-3.1-flash-lite` (change with `GEMINI_MODEL`) |
| `ANTHROPIC_API_KEY` (alternative, paid) | Uses `claude-haiku-4-5` (change with `ANTHROPIC_MODEL`) |
| `AGENT_DAILY_CAP` / `AGENT_VISITOR_CAP` (optional) | Model calls per day for the whole site (default 300) and per visitor (default 24) |

Without the keys, every page still works: Bull Run uses prices and its own statistics, and Agent Studio designs and exports teams.

Statistics and simulations only. Nothing here is investment advice.
