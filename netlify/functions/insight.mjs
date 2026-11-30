// Inputs for Bull Run's 1-year outlook that the page can't get on its own.
//   GET  /api/insight          → the economy: 10-year Treasury yield, fed funds rate, inflation, unemployment (FRED, no key)
//   POST /api/insight          → an AI read of one stock's facts: a news score from -1 to 1, a short summary and what to watch
// The page does all the math. The model only scores the headlines and explains the numbers it is handed;
// it is told never to invent figures or say buy or sell.
// Model: same keys as Agent Studio (GROQ_API_KEY first, then GEMINI_API_KEY, then ANTHROPIC_API_KEY).
// Optional: INSIGHT_DAILY_CAP (default 400 AI reads a day), INSIGHT_VISITOR_CAP (default 60 per visitor a day).

const env = (k) => (globalThis.Netlify?.env?.get?.(k)) ?? process.env[k];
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
    const { getStore } = await import("@netlify/blobs");
    return getStore("bullrun-insight");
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

/* ---------- economy (FRED public CSV, no key) */
const DIAG = [];
async function fred(id, months) {
  const from = new Date(Date.now() - months * 31 * 864e5).toISOString().slice(0, 10);
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 9000);
    const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from}`, { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (compatible; BullRun/1.0)", accept: "text/csv,*/*" } });
    clearTimeout(t);
    DIAG.push({ id, status: r.status, ms: Date.now() - t0, type: r.headers.get("content-type") });
    if (!r.ok) return [];
    const rows = (await r.text()).trim().split("\n").slice(1);
    return rows.map((l) => l.split(",")).filter((p) => p.length === 2 && p[1] !== "." && p[1] !== "").map((p) => ({ date: p[0], value: Number(p[1]) })).filter((p) => isFinite(p.value));
  } catch (e) {
    DIAG.push({ id, error: String(e && (e.name || e.message)), ms: Date.now() - t0 });
    return [];
  }
}
async function macro() {
  if (macroCache && Date.now() - macroCache.at < MACRO_TTL) return macroCache.body;
  const [dgs10, ff, cpi, un] = await Promise.all([fred("DGS10", 2), fred("FEDFUNDS", 3), fred("CPIAUCSL", 15), fred("UNRATE", 3)]);
  const last = (a) => (a.length ? a[a.length - 1] : null);
  const out = { source: "FRED, Federal Reserve Bank of St. Louis", asOf: new Date().toISOString() };
  if (last(dgs10)) out.treasury10y = { value: last(dgs10).value / 100, date: last(dgs10).date, monthAgo: dgs10.length > 21 ? dgs10[dgs10.length - 22].value / 100 : null };
  if (last(ff)) out.fedFunds = { value: last(ff).value / 100, date: last(ff).date };
  if (cpi.length >= 13) out.inflation = { value: cpi[cpi.length - 1].value / cpi[cpi.length - 13].value - 1, date: cpi[cpi.length - 1].date };
  if (last(un)) out.unemployment = { value: last(un).value / 100, date: last(un).date, prior: un.length > 1 ? un[un.length - 2].value / 100 : null };
  if (out.treasury10y || out.inflation) macroCache = { at: Date.now(), body: out };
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
  '{"news_score": number from -1 to 1, "news_reason": string, "summary": string, "watch": [string, string]}',
  "news_score: how good this week's headlines are for the company's next 12 months. Use 0 when headlines are mixed, minor, generic market news or not about the company. Most weeks are between -0.3 and 0.3.",
  "news_reason: one sentence naming the one or two headlines that drove the score.",
  "summary: 2 or 3 plain-English sentences explaining the outlook range using only numbers given to you. Mention the biggest driver and the biggest uncertainty.",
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
    outlook: Object.fromEntries(Object.entries(f.outlook || {}).slice(0, 10).map(([k, v]) => [clip(k, 40), typeof v === "number" ? v : clip(v, 120)])),
    headlines: (Array.isArray(f.headlines) ? f.headlines : []).slice(0, 8).map((h) => clip(h, 200)),
  };
  const day = new Date().toISOString().slice(0, 10);
  const key = `ai:${day}:${sym}:${hash(JSON.stringify(facts))}`;

  const st = await store();
  try {
    const hit = st ? await st.get(key, { type: "json" }) : memory.get(key);
    if (hit) return json({ ...hit, cached: true });
  } catch {}

  const ip = (context && context.ip) || req.headers.get("x-nf-client-connection-ip") || "unknown";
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

export const config = { path: "/api/insight" };
