// Shared by netlify/functions (Netlify) and functions/api (Cloudflare Pages). The host sets env and storage.
// Inputs for Bull Run's 1-year outlook that the page can't get on its own.
//   GET  /api/insight          → the economy: 10-year Treasury yield, 3-month T-bill, inflation, unemployment (no keys)
//   POST /api/insight          → an AI read of one stock's facts: a news score from -1 to 1, a short summary and what to watch
// The page does all the math. The model only scores the headlines and explains the numbers it is handed;
// it is told never to invent figures or say buy or sell.
// Model: same keys as Agent Studio (GROQ_API_KEY first, then GEMINI_API_KEY, then ANTHROPIC_API_KEY).
// Optional: INSIGHT_DAILY_CAP (default 400 AI reads a day), INSIGHT_VISITOR_CAP (default 60 per visitor a day).

const env = (k) => (globalThis.__ENV && globalThis.__ENV[k]) ?? globalThis.Netlify?.env?.get?.(k) ?? (typeof process !== "undefined" && process.env ? process.env[k] : undefined);
const memory = new Map();
const MACRO_TTL = 6 * 3600 * 1000;
let macroCache = null;

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
  });
}
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

async function store() {
  try {
    return globalThis.__STORE_FACTORY ? globalThis.__STORE_FACTORY("bullrun-insight") : null;
  } catch {
    return null;
  }
}
async function bump(key) {
  const st = await store();
  try {
    if (st) {
      const now = Number((await st.get(key)) || 0) + 1;
      await st.set(key, String(now));
      return now;
    }
  } catch {}
  const now = (memory.get(key) || 0) + 1;
  memory.set(key, now);
  return now;
}

/* ---------- economy, no keys:
   10-year Treasury yield and 3-month T-bill: Yahoo Finance (^TNX, ^IRX), the same source as the prices
   inflation (CPI) and unemployment: the U.S. Bureau of Labor Statistics public API */
const DIAG = [];
async function getJSON(url, headers) {
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (compatible; BullRun/1.0)", accept: "application/json", ...(headers || {}) } });
    clearTimeout(t);
    DIAG.push({ url: url.slice(0, 70), status: r.status, ms: Date.now() - t0 });
    return r.ok ? await r.json() : null;
  } catch (e) {
    DIAG.push({ url: url.slice(0, 70), error: String(e && (e.name || e.message)), ms: Date.now() - t0 });
    return null;
  }
}
async function yahoo(sym) {
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=3mo&interval=1d`);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp) return null;
  const c = r.indicators.quote[0].close, pts = [];
  r.timestamp.forEach((t, i) => { if (c[i] != null) pts.push({ date: new Date(t * 1000).toISOString().slice(0, 10), value: c[i] > 20 ? c[i] / 10 : c[i] }); });
  return pts.length ? pts : null;
}
/* BLS public API v1 (no key): newest month first, three years of data per series */
async function blsAll(ids) {
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4500);
    const r = await fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/", { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (compatible; BullRun/1.0)" }, body: JSON.stringify({ seriesid: ids }) });
    clearTimeout(t);
    DIAG.push({ url: "api.bls.gov v1", status: r.status, ms: Date.now() - t0 });
    const j = r.ok ? await r.json() : null;
    if (!j || j.status !== "REQUEST_SUCCEEDED") { DIAG.push({ bls: j && j.status, msg: j && j.message && String(j.message).slice(0, 120) }); return {}; }
    const out = {};
    (j.Results && j.Results.series || []).forEach((s) => {
      out[s.seriesID] = (s.data || []).filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period)).map((d) => ({ date: `${d.year}-${d.period.slice(1)}`, value: Number(d.value) })).filter((d) => isFinite(d.value)).reverse();
    });
    return out;
  } catch (e) {
    DIAG.push({ url: "api.bls.gov v1", error: String(e && (e.name || e.message)), ms: Date.now() - t0 });
    return {};
  }
}
async function macro() {
  if (macroCache && Date.now() - macroCache.at < MACRO_TTL) return macroCache.body;
  const [tnx, irx, b] = await Promise.all([yahoo("^TNX"), yahoo("^IRX"), blsAll(["CUSR0000SA0", "LNS14000000"])]);
  const cpi = b.CUSR0000SA0, un = b.LNS14000000;
  const last = (a) => (a && a.length ? a[a.length - 1] : null);
  const out = { source: "Yahoo Finance (Treasury yields) and the U.S. Bureau of Labor Statistics", asOf: new Date().toISOString() };
  if (last(tnx)) out.treasury10y = { value: last(tnx).value / 100, date: last(tnx).date, monthAgo: tnx.length > 21 ? tnx[tnx.length - 22].value / 100 : null };
  if (last(irx)) out.tbill3m = { value: last(irx).value / 100, date: last(irx).date };
  if (cpi && cpi.length >= 13) out.inflation = { value: cpi[cpi.length - 1].value / cpi[cpi.length - 13].value - 1, date: cpi[cpi.length - 1].date };
  if (last(un)) out.unemployment = { value: last(un).value / 100, date: last(un).date, prior: un.length > 1 ? un[un.length - 2].value / 100 : null };
  if (out.treasury10y && out.inflation) macroCache = { at: Date.now(), body: out };
  else if (out.treasury10y) macroCache = { at: Date.now() - MACRO_TTL + 15 * 60 * 1000, body: out }; // partial: try the rest again in 15 minutes
  return out;
}

/* ---------- model call */
function provider() {
  if (env("GROQ_API_KEY")) return { id: "groq", key: env("GROQ_API_KEY"), model: env("GROQ_MODEL") || "openai/gpt-oss-120b" };
  if (env("GEMINI_API_KEY")) return { id: "gemini", key: env("GEMINI_API_KEY"), model: env("GEMINI_MODEL") || "gemini-3.1-flash-lite" };
  if (env("ANTHROPIC_API_KEY")) return { id: "anthropic", key: env("ANTHROPIC_API_KEY"), model: env("ANTHROPIC_MODEL") || "claude-haiku-4-5" };
  return null;
}
async function complete(p, system, user) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 22000);
  try {
    let r, j, text = "";
    if (p.id === "groq") {
      r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` },
        body: JSON.stringify({ model: p.model, temperature: 0.2, max_completion_tokens: 900, response_format: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          ...(/gpt-oss/.test(p.model) ? { reasoning_effort: "low", include_reasoning: false } : {}) }),
      });
      j = await r.json().catch(() => null);
      text = j && j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content || "" : "";
    } else if (p.id === "gemini") {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.model)}:generateContent`, {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-goog-api-key": p.key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 900, responseMimeType: "application/json" } }),
      });
      j = await r.json().catch(() => null);
      text = ((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).filter((x) => x.text && !x.thought).map((x) => x.text).join("");
    } else {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-api-key": p.key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: p.model, max_tokens: 700, temperature: 0.2, system, messages: [{ role: "user", content: user }] }),
      });
      j = await r.json().catch(() => null);
      text = ((j && j.content) || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    }
    if (!r.ok) return { error: (j && j.error && (j.error.message || j.error)) || `model returned ${r.status}`, status: r.status };
    const m = /\{[\s\S]*\}/.exec(text);
    if (!m) return { error: "no JSON in the answer" };
    return { data: JSON.parse(m[0]) };
  } catch (e) {
    return { error: e && e.name === "AbortError" ? "timeout" : "model call failed" };
  } finally {
    clearTimeout(t);
  }
}
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

const SYSTEM = [
  "You are a careful equity research assistant for an educational stock tool.",
  "You receive facts about one US stock: price statistics, analyst data, this week's headlines, the economy, and a blended 1-year outlook the tool already calculated.",
  "Return one JSON object and nothing else:",
  '{"news_score": number from -1 to 1, "news_reason": string, "summary": string, "main_risk": string, "watch": [string, string]}',
  "news_score: how good this week's headlines are for the company's next 12 months. Use 0 when headlines are mixed, minor, generic market news or not about the company. Most weeks are between -0.3 and 0.3.",
  "news_reason: one sentence naming the one or two headlines that drove the score.",
  "summary: 2 or 3 plain-English sentences for a beginner: what drives this outlook most, and the biggest uncertainty. Name inputs in words. Quote at most two numbers, copied exactly as given, and never call a return a weight or a weight a return. Do not state the final price range; the page shows it.",
  "main_risk: one plain sentence (under 25 words) naming the single biggest risk for the next year, based only on the facts.",
  "watch: two short things to watch, such as the next earnings date or an economic factor from the facts.",
  "Rules: never say buy, sell, hold or that someone should invest. Never invent numbers, dates or events. If something is missing, leave it out.",
].join("\n");

export default async (req, context) => {
  if (req.method === "GET") {
    const m = await macro();
    if (new URL(req.url).searchParams.get("debug")) return json({ ...m, diag: DIAG.slice(-8) });
    return json(m, 200, m.treasury10y || m.inflation ? 3600 : 0);
  }
  if (req.method !== "POST") return json({ error: "Use GET or POST." }, 405);
  const p = provider();
  if (!p) return json({ error: "AI is not switched on for this site.", code: "not_configured" }, 503);

  let b;
  try { b = await req.json(); } catch { return json({ error: "Send JSON." }, 400); }
  const sym = clip(b && b.symbol, 12).toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) return json({ error: "Bad symbol." }, 400);

  /* only plain facts go to the model, every field clipped */
  const f = b.facts || {};
  const facts = {
    symbol: sym,
    name: clip(f.name, 80),
    price: num(f.price),
    stats: Object.fromEntries(Object.entries(f.stats || {}).slice(0, 12).map(([k, v]) => [clip(k, 40), typeof v === "number" ? v : clip(v, 80)])),
    analysts: Object.fromEntries(Object.entries(f.analysts || {}).slice(0, 12).map(([k, v]) => [clip(k, 40), typeof v === "number" ? v : clip(v, 120)])),
    economy: Object.fromEntries(Object.entries(f.economy || {}).slice(0, 8).map(([k, v]) => [clip(k, 40), typeof v === "number" ? v : clip(v, 80)])),
    outlook: Object.fromEntries(Object.entries(f.outlook || {}).slice(0, 10).map(([k, v]) => [clip(k, 40), typeof v === "number" ? v : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).slice(0, 4).map(([a, b]) => [clip(a, 30), typeof b === "number" ? b : clip(b, 200)])) : clip(v, 120)])),
    headlines: (Array.isArray(f.headlines) ? f.headlines : []).slice(0, 8).map((h) => clip(h, 200)),
  };
  const day = new Date().toISOString().slice(0, 10);
  const key = `ai3:${day}:${sym}:${hash(JSON.stringify(facts))}`;

  const st = await store();
  try {
    const hit = st ? await st.get(key, { type: "json" }) : memory.get(key);
    if (hit) return json({ ...hit, cached: true });
  } catch {}

  const ip = (context && context.ip) || req.headers.get("x-nf-client-connection-ip") || req.headers.get("cf-connecting-ip") || "unknown";
  if ((await bump(`day:${day}`)) > Number(env("INSIGHT_DAILY_CAP") || 400)) return json({ error: "Today's AI reads are used up. The math-only outlook still works.", code: "daily_cap" }, 429);
  if ((await bump(`ip:${day}:${ip}`)) > Number(env("INSIGHT_VISITOR_CAP") || 60)) return json({ error: "You've used today's AI reads. The math-only outlook still works.", code: "visitor_cap" }, 429);

  const out = await complete(p, SYSTEM, "Facts:\n" + JSON.stringify(facts));
  if (out.error) return json({ error: String(out.error).slice(0, 200), code: out.status === 429 ? "rate_limit" : "model_error" }, out.status === 429 ? 429 : 502);
  const d = out.data || {};
  const score = Math.max(-1, Math.min(1, Number(d.news_score) || 0));
  const bad = /\b(you should|we recommend|recommend (buying|selling)|(buy|sell) (the|this) stock|strong buy|should invest)\b/i;
  const body = {
    newsScore: facts.headlines.length ? Math.round(score * 100) / 100 : 0,
    newsReason: facts.headlines.length ? clip(d.news_reason, 300) : "No company headlines this week, so news counts as neutral.",
    summary: bad.test(String(d.summary || "")) ? "" : clip(d.summary, 600),
    mainRisk: bad.test(String(d.main_risk || "")) ? "" : clip(d.main_risk, 220),
    watch: (Array.isArray(d.watch) ? d.watch : []).slice(0, 3).map((w) => clip(w, 140)).filter((w) => w && !bad.test(w)),
    model: p.model.replace(/^openai\//, ""),
    provider: p.id,
    at: new Date().toISOString(),
  };
  try {
    if (st) await st.setJSON(key, body);
    else memory.set(key, body);
  } catch {}
  return json(body);
};

