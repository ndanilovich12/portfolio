// Shared by netlify/functions (Netlify) and functions/api (Cloudflare Pages). The host sets env and storage.
// Wall Street data for Bull Run: analyst ratings, earnings history, next earnings date,
// key stats, company profile, recent headlines, price targets, upgrades and downgrades,
// the monthly price-target history and the EPS estimate trend.
// Sources: Finnhub (free key), Financial Modeling Prep (free key), and Nasdaq.com's public
// analyst pages (no key; data from Zacks Investment Research).
// Keys live in Netlify environment variables, never in the page:
//   FINNHUB_KEY  (required)  free key from https://finnhub.io
//   FMP_KEY      (optional)  free key from https://financialmodelingprep.com, adds price targets
// GET /api/street?symbol=AAPL

const FINNHUB = "https://finnhub.io/api/v1";
const FMP = "https://financialmodelingprep.com/stable";
const TTL_MS = 30 * 60 * 1000; // cache each symbol for 30 minutes to stay far under the free limits
const cache = new Map();

const env = (k) => (globalThis.__ENV && globalThis.__ENV[k]) ?? globalThis.Netlify?.env?.get?.(k) ?? (typeof process !== "undefined" && process.env ? process.env[k] : undefined);
const day = (d) => d.toISOString().slice(0, 10);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}

const NASDAQ = "https://api.nasdaq.com/api/analyst";
const NASDAQ_HEADERS = {
  accept: "application/json, text/plain, */*",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  origin: "https://www.nasdaq.com",
  referer: "https://www.nasdaq.com/",
};
// press-release "market report" spam that shows up in company news feeds
const JUNK = /market report|global market|cagr|business report|research and markets|industry analysis|forecast to 20\d\d|\bby 20[3-4]\d\b/i;

async function get(url, headers) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 7000);
    const r = await fetch(url, { signal: ctl.signal, headers: headers || {} });
    clearTimeout(t);
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export default async (req) => {
  const url = new URL(req.url);
  const sym = (url.searchParams.get("symbol") || "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) return json({ error: "Use a ticker symbol like AAPL." }, 400);

  const key = env("FINNHUB_KEY");
  if (!key) return json({ configured: false, symbol: sym });

  const hit = cache.get(sym);
  if (hit && Date.now() - hit.at < TTL_MS) return json(hit.body, 200, 600);

  const now = new Date();
  const from = day(now);
  const to = day(new Date(now.getTime() + 120 * 864e5));
  const weekAgo = day(new Date(now.getTime() - 7 * 864e5));
  const q = (path) => get(`${FINNHUB}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(key)}`);

  const fmpKey = env("FMP_KEY");
  const nq = (path) => get(`${NASDAQ}/${sym}/${path}`, NASDAQ_HEADERS).then((j) => (j && j.data) || null);
  const optFrom = day(new Date(now.getTime() + 25 * 864e5)), optTo = day(new Date(now.getTime() + 75 * 864e5));
  const [rec, earn, cal, met, prof, news, pt, grades, pts, nqTarget, nqMomentum, nqRatings, cbq] = await Promise.all([
    q(`/stock/recommendation?symbol=${sym}`),
    q(`/stock/earnings?symbol=${sym}&limit=4`),
    q(`/calendar/earnings?from=${from}&to=${to}&symbol=${sym}`),
    q(`/stock/metric?symbol=${sym}&metric=all`),
    q(`/stock/profile2?symbol=${sym}`),
    q(`/company-news?symbol=${sym}&from=${weekAgo}&to=${from}`),
    fmpKey ? get(`${FMP}/price-target-consensus?symbol=${sym}&apikey=${encodeURIComponent(fmpKey)}`) : Promise.resolve(null),
    fmpKey ? get(`${FMP}/grades?symbol=${sym}&apikey=${encodeURIComponent(fmpKey)}`) : Promise.resolve(null),
    fmpKey ? get(`${FMP}/price-target-summary?symbol=${sym}&apikey=${encodeURIComponent(fmpKey)}`) : Promise.resolve(null),
    nq("targetprice"),
    nq("estimate-momentum"),
    nq("ratings"),
    get(`https://api.nasdaq.com/api/quote/${sym}/option-chain?assetclass=stocks&limit=200&fromdate=${optFrom}&todate=${optTo}&money=at&type=all`, NASDAQ_HEADERS).then((j) => (j && j.data) || null),
  ]);

  const recs = (Array.isArray(rec) ? rec : [])
    .filter((r) => r && r.period)
    .sort((a, b) => (a.period < b.period ? 1 : -1))
    .slice(0, 4)
    .map((r) => ({
      period: r.period,
      strongBuy: r.strongBuy || 0,
      buy: r.buy || 0,
      hold: r.hold || 0,
      sell: r.sell || 0,
      strongSell: r.strongSell || 0,
    }));

  const earnings = (Array.isArray(earn) ? earn : [])
    .filter((e) => e && e.period)
    .sort((a, b) => (a.period < b.period ? 1 : -1))
    .slice(0, 4)
    .map((e) => ({
      period: e.period,
      actual: num(e.actual),
      estimate: num(e.estimate),
      surprisePercent: num(e.surprisePercent),
    }));

  const upcoming = (cal && Array.isArray(cal.earningsCalendar) ? cal.earningsCalendar : [])
    .filter((e) => e && e.date && e.date >= from)
    .sort((a, b) => (a.date > b.date ? 1 : -1))[0];
  const next = upcoming
    ? {
        date: upcoming.date,
        hour: upcoming.hour || "",
        epsEstimate: num(upcoming.epsEstimate),
        revenueEstimate: num(upcoming.revenueEstimate),
      }
    : null;

  const m = (met && met.metric) || {};
  const metrics = {
    pe: num(m.peTTM) ?? num(m.peBasicExclExtraTTM),
    high52: num(m["52WeekHigh"]),
    low52: num(m["52WeekLow"]),
    beta: num(m.beta),
    dividendYield: num(m.currentDividendYieldTTM) ?? num(m.dividendYieldIndicatedAnnual),
    revenueGrowth: num(m.revenueGrowthTTMYoy),
    epsGrowth: num(m.epsGrowthTTMYoy),
    netMargin: num(m.netProfitMarginTTM),
  };

  const profile = prof && prof.name
    ? {
        name: prof.name,
        industry: prof.finnhubIndustry || "",
        marketCapMillions: num(prof.marketCapitalization),
        weburl: prof.weburl || "",
        exchange: prof.exchange || "",
      }
    : null;

  const headlines = (Array.isArray(news) ? news : [])
    .filter((n) => n && n.headline && n.url && !JUNK.test(n.headline))
    .sort((a, b) => (b.datetime || 0) - (a.datetime || 0))
    .slice(0, 5)
    .map((n) => ({ headline: n.headline, source: n.source || "", url: n.url, time: n.datetime || null }));

  const t = Array.isArray(pt) ? pt[0] : pt;
  const target = t && (num(t.targetConsensus) || num(t.targetMedian))
    ? {
        consensus: num(t.targetConsensus),
        median: num(t.targetMedian),
        high: num(t.targetHigh),
        low: num(t.targetLow),
      }
    : null;

  /* upgrades and downgrades: FMP first, Nasdaq as a backup */
  const ACT = { upgrade: "Upgrade", downgrade: "Downgrade", maintain: "Reiterated", hold: "Reiterated", init: "Initiated", initialise: "Initiated", initiate: "Initiated", reiterated: "Reiterated" };
  let changes = (Array.isArray(grades) ? grades : [])
    .filter((g) => g && g.date && g.gradingCompany)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 10)
    .map((g) => ({ date: String(g.date).slice(0, 10), firm: g.gradingCompany, action: ACT[String(g.action || "").toLowerCase()] || (g.action || ""), from: g.previousGrade || "", to: g.newGrade || "" }));
  let changesSource = changes.length ? "Financial Modeling Prep" : null;
  if (!changes.length && nqRatings && Array.isArray(nqRatings.upgradesDowngrades) && nqRatings.upgradesDowngrades.length) {
    changes = nqRatings.upgradesDowngrades.slice(0, 10).map((u) => ({ date: u.date || "", firm: u.brokerName || u.broker || "", action: u.action || u.ratingChange || "", from: u.fromRating || "", to: u.toRating || u.rating || "" }));
    changesSource = "Nasdaq / Zacks";
  }

  /* monthly price-target consensus and rating counts (Nasdaq, from Zacks) */
  const hist = (nqTarget && Array.isArray(nqTarget.historicalConsensus) ? nqTarget.historicalConsensus : [])
    .filter((h) => h && h.z && typeof h.y === "number")
    .map((h) => {
      const d = String(h.z.date || ""); // MM/DD/YYYY
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d);
      return { month: m ? `${m[3]}-${m[1]}` : null, target: h.y, buy: h.z.buy || 0, hold: h.z.hold || 0, sell: h.z.sell || 0, consensus: h.z.consensus || "" };
    })
    .filter((h) => h.month)
    .slice(-13);
  const ov = nqTarget && nqTarget.consensusOverview;
  const targetHistory = hist.length
    ? { months: hist, now: ov ? { low: num(ov.lowPriceTarget), avg: num(ov.priceTarget), high: num(ov.highPriceTarget), buy: ov.buy || 0, hold: ov.hold || 0, sell: ov.sell || 0 } : null, source: "Nasdaq / Zacks" }
    : null;

  /* how the average target moved: last month, quarter and year (FMP) */
  const S0 = Array.isArray(pts) ? pts[0] : pts;
  const targetWindows = S0 && (num(S0.lastMonthAvgPriceTarget) || num(S0.lastQuarterAvgPriceTarget) || num(S0.lastYearAvgPriceTarget))
    ? [
        { label: "Last month", avg: num(S0.lastMonthAvgPriceTarget), count: S0.lastMonthCount || 0 },
        { label: "Last quarter", avg: num(S0.lastQuarterAvgPriceTarget), count: S0.lastQuarterCount || 0 },
        { label: "Last year", avg: num(S0.lastYearAvgPriceTarget), count: S0.lastYearCount || 0 },
      ].filter((w) => w.avg && w.count)
    : null;

  /* EPS estimate trend (Nasdaq, from Zacks) */
  let estimateTrend = null;
  if (nqMomentum && nqMomentum.changeInConsensus) {
    const c = nqMomentum.changeInConsensus, e = nqMomentum.estimatesChanged || {};
    const pick = (k) => ({ now: num(c.currentData && c.currentData[k]), weekAgo: num(c.weekData && c.weekData[k]), monthAgo: num(c.monthData && c.monthData[k]) });
    estimateTrend = {
      quarter: { label: String(c.fiscalQtrEndText || "Next quarter").replace(/^Fiscal Quarter End\s*/i, "Quarter ending "), ...pick("qtrMean"), raised: (e.quarterDataUp && e.quarterDataUp.changeValue) || 0, lowered: (e.quarterDataDown && e.quarterDataDown.changeValue) || 0 },
      year: { label: String(c.fiscalYearEndText || "Fiscal year").replace(/^Fiscal Year End\s*/i, "Fiscal year ending "), ...pick("yrMean"), raised: (e.yearDataUp && e.yearDataUp.changeValue) || 0, lowered: (e.yearDataDown && e.yearDataDown.changeValue) || 0 },
      source: "Nasdaq / Zacks",
    };
  }

  /* options market: implied volatility from the at-the-money straddle (call + put) about 45 days out, Nasdaq's public option chain.
     ATM straddle ≈ 0.798 × price × σ × √T  →  σ = straddle / (0.798 × price × √T)  (Brenner–Subrahmanyam) */
  let options = null;
  try {
    const oc = cbq, rows = (oc && oc.table && oc.table.rows) || [];
    const px = Number(String((oc && oc.lastTrade) || "").replace(/,/g, "").match(/\$([\d.]+)/)?.[1]);
    const n2 = (v) => { const x = Number(String(v ?? "").replace(/,/g, "")); return isFinite(x) && x > 0 ? x : null; };
    const groups = []; let g = null;
    rows.forEach((r) => {
      if (r.expirygroup) { const d = new Date(r.expirygroup + " 21:00 UTC"); g = isNaN(d) ? null : { date: d, label: r.expirygroup, rows: [] }; if (g) groups.push(g); return; }
      if (g && r.strike) g.rows.push(r);
    });
    let best = null;
    groups.forEach((gr) => {
      const days = (gr.date - now) / 864e5;
      if (!(px > 0) || days < 14) return;
      const atm = gr.rows.map((r) => ({ k: n2(r.strike), r })).filter((x) => x.k).sort((a, b) => Math.abs(a.k - px) - Math.abs(b.k - px))[0];
      if (!atm) return;
      const mid = (b, a, l) => (n2(b) && n2(a) ? (n2(b) + n2(a)) / 2 : n2(l));
      const c = mid(atm.r.c_Bid, atm.r.c_Ask, atm.r.c_Last), p = mid(atm.r.p_Bid, atm.r.p_Ask, atm.r.p_Last);
      if (!c || !p) return;
      const T = days / 365, iv = (c + p) / (0.7979 * px * Math.sqrt(T));
      const cand = { iv, days: Math.round(days), expiry: gr.label, strike: atm.k, straddle: c + p, price: px };
      if (iv > 0.05 && iv < 2.5 && (!best || Math.abs(days - 45) < Math.abs(best.days - 45))) best = cand;
    });
    if (best) options = { iv30: +best.iv.toFixed(4), expiry: best.expiry, days: best.days, strike: best.strike, straddle: +best.straddle.toFixed(2), source: "Nasdaq option chain (at-the-money straddle)" };
  } catch {}

  const srcs = ["Finnhub"];
  if (target || targetWindows || changesSource === "Financial Modeling Prep") srcs.push("Financial Modeling Prep");
  if (targetHistory || estimateTrend || changesSource === "Nasdaq / Zacks") srcs.push("Nasdaq (Zacks data)");
  if (options) srcs.push("Nasdaq option chain");

  const body = {
    configured: true,
    symbol: sym,
    asOf: now.toISOString(),
    sources: srcs,
    recs,
    earnings,
    next,
    metrics,
    profile,
    news: headlines,
    target,
    changes,
    changesSource,
    targetHistory,
    targetWindows,
    estimateTrend,
    options,
  };
  cache.set(sym, { at: Date.now(), body });
  return json(body, 200, 600);
};

