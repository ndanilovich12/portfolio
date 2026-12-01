// Netlify adapter: Netlify Blobs for storage, then the shared handler in lib/agent.mjs
import { getStore } from "@netlify/blobs";
import handler from "../../lib/agent.mjs";

globalThis.__STORE_FACTORY = (n) => getStore(n);
export default (req, context) => handler(req, context);
export const config = { path: "/api/agent" };
