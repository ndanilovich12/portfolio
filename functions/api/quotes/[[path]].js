// Cloudflare Pages: Yahoo Finance daily prices for Bull Run (the same proxy Netlify did with a redirect).
export async function onRequest({ request, params }) {
  const sym = Array.isArray(params.path) ? params.path.join("/") : String(params.path || "");
  if (!/^[A-Za-z0-9.^=\-]{1,20}$/.test(sym)) return new Response(JSON.stringify({ error: "Bad symbol." }), { status: 400, headers: { "content-type": "application/json" } });
  const path = encodeURIComponent(sym);
  const search = new URL(request.url).search;
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${path}${search}`, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; BullRun/1.0)", accept: "application/json" },
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    return new Response(r.body, { status: r.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" } });
  } catch {
    return new Response(JSON.stringify({ error: "Price source unavailable." }), { status: 502, headers: { "content-type": "application/json" } });
  }
}
