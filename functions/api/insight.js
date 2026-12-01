// Cloudflare Pages adapter: environment variables from the project settings; counters and caches live in memory.
import handler from "../../lib/insight.mjs";

export async function onRequest(context) {
  globalThis.__ENV = context.env;
  return handler(context.request, { ip: context.request.headers.get("cf-connecting-ip") || "unknown" });
}
