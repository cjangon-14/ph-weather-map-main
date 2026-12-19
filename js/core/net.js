/**
 * Network layer: timeouts, de-duplication of in-flight requests, TTL caching and
 * offline fallback. Every result says whether it came from the network or a cache,
 * so the UI can label cached data honestly.
 */
import { CONFIG } from "../config.js";

const memory = new Map();   // key -> { data, at }
const inflight = new Map(); // key -> Promise
const LS = CONFIG.storagePrefix + "cache.";

function readPersisted(key) {
  try {
    const raw = localStorage.getItem(LS + key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function writePersisted(key, entry) {
  try { localStorage.setItem(LS + key, JSON.stringify(entry)); }
  catch {
    // Quota: drop our oldest cache entries and try once more
    try {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(LS));
      keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(LS + key, JSON.stringify(entry));
    } catch { /* give up silently: caching is an optimisation */ }
  }
}

export class FetchError extends Error {
  constructor(message, { status, offline } = {}) { super(message); this.status = status; this.offline = offline; }
}

async function request(url, { timeout, type }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (res.status === 204) return type === "json" ? null : "";
    if (!res.ok) throw new FetchError(`HTTP ${res.status}`, { status: res.status });
    return type === "json" ? await res.json() : await res.text();
  } catch (err) {
    if (err instanceof FetchError) throw err;
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    throw new FetchError(err.name === "AbortError" ? "Request timed out" : offline ? "You are offline" : "Network error", { offline });
  } finally { clearTimeout(timer); }
}

/**
 * fetchData(url, { key, ttl, persist, timeout, type })
 * → { data, fetchedAt, cached: boolean, stale: boolean }
 *   cached = served from cache without a network round-trip (still fresh)
 *   stale  = network failed; this is older saved data
 */
export async function fetchData(url, { key = url, ttl = 0, persist = false, timeout = 15000, type = "json", force = false } = {}) {
  const now = Date.now();
  const mem = memory.get(key) || (persist ? readPersisted(key) : null);
  if (!force && mem && now - mem.at < ttl) {
    memory.set(key, mem);
    return { data: mem.data, fetchedAt: mem.at, cached: true, stale: false };
  }
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    try {
      const data = await request(url, { timeout, type });
      const entry = { data, at: Date.now() };
      memory.set(key, entry);
      if (persist) writePersisted(key, entry);
      return { data, fetchedAt: entry.at, cached: false, stale: false };
    } catch (err) {
      if (mem) return { data: mem.data, fetchedAt: mem.at, cached: true, stale: true, error: err };
      throw err;
    } finally { inflight.delete(key); }
  })();
  inflight.set(key, p);
  return p;
}

/** Persistent user preferences (layers, filters, saved places) */
export const prefs = {
  get(name, fallback) {
    try { const v = localStorage.getItem(CONFIG.storagePrefix + name); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(name, value) {
    try { localStorage.setItem(CONFIG.storagePrefix + name, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
  remove(name) { try { localStorage.removeItem(CONFIG.storagePrefix + name); } catch { /* ignore */ } },
};

/** Run `fn` every `ms` while the tab is visible; run immediately on becoming visible if overdue. */
export function every(ms, fn) {
  let last = Date.now();
  const tick = () => { if (document.visibilityState === "visible") { last = Date.now(); fn(); } };
  const id = setInterval(tick, ms);
  const onVis = () => { if (document.visibilityState === "visible" && Date.now() - last > ms) tick(); };
  document.addEventListener("visibilitychange", onVis);
  return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
}
