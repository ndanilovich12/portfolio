// Netlify adapter: Netlify Blobs for storage, then the shared handler in lib/insight.mjs
import { getStore } from "@netlify/blobs";
import handler from "../../lib/insight.mjs";

globalThis.__STORE_FACTORY = (n) => getStore(n);
export default (req, context) => handler(req, context);
export const config = { path: "/api/insight" };
