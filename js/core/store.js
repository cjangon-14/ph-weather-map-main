/**
 * Feed registry: every data layer reports what it is, where it came from and how fresh it is.
 * The status bar, layer panel and sources panel all render from this single record.
 *
 * kind:  live | reference | static | historical
 * state: off | loading | ok | empty | cached | stale | error | unavailable
 */
const feeds = new Map();
const listeners = new Set();

export function registerFeed(id, info) {
  feeds.set(id, { id, state: "off", updatedAt: null, message: "", count: null, ...info });
  emit();
}

export function updateFeed(id, patch) {
  const f = feeds.get(id);
  if (!f) return;
  Object.assign(f, patch);
  emit();
}

export const getFeed = (id) => feeds.get(id);
export const allFeeds = () => [...feeds.values()];

export function onFeeds(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let queued = false;
function emit() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; listeners.forEach((fn) => fn(allFeeds())); });
}

/** Helper: report the outcome of a fetchData() result */
export function reportResult(id, result, { count = null, message = "" } = {}) {
  const state = result.stale ? "stale" : count === 0 ? "empty" : result.cached && !navigator.onLine ? "cached" : "ok";
  updateFeed(id, { state, updatedAt: result.fetchedAt, count, message: result.stale ? `Showing saved data — ${result.error?.message || "source unreachable"}` : message });
}

/* Tiny event bus for cross-module UI events (selection, panel requests) */
const bus = new EventTarget();
export const emitEvent = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const onEvent = (type, fn) => bus.addEventListener(type, (e) => fn(e.detail));
