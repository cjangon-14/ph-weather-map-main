/*
 * RescuePH service worker — offline app shell and static data.
 * Only same-origin files, Leaflet and fonts are cached. Live API responses are cached by the
 * app itself (localStorage, with timestamps) so cached data is always labelled as such.
 * Map tiles are deliberately NOT cached here (provider usage policies); the browser's normal
 * HTTP cache still applies.
 */
const VERSION = "rescueph-v2.2.0";
const SHELL = [
  "./", "index.html", "styles.css", "favicon.svg", "manifest.webmanifest",
  "js/app.js", "js/config.js", "js/map.js",
  "js/core/format.js", "js/core/net.js", "js/core/store.js", "js/core/nearby.js",
  "js/data/places.js", "js/data/weather-api.js", "js/data/saved.js",
  "js/layers/registry.js", "js/layers/weather.js", "js/layers/earthquakes.js", "js/layers/volcanoes.js",
  "js/layers/tsunami.js", "js/layers/cyclones.js", "js/layers/floods.js", "js/layers/radar.js", "js/layers/boundaries.js",
  "js/ui/panels.js", "js/ui/search.js", "js/ui/drawer-panels.js", "js/ui/status.js", "js/ui/place-dossier.js", "js/ui/nearby-hazards.js", "js/ui/chart.js", "js/ui/archive-panel.js",
  "data/places.json", "data/provinces.geojson", "data/volcanoes.json",
];
const CDN = ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    await Promise.all(CDN.map((u) => cache.add(new Request(u, { mode: "cors" })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    self.clients.claim();
  })());
});

const isCacheable = (url) =>
  url.origin === self.location.origin ||
  url.href.startsWith("https://unpkg.com/leaflet@1.9.4/") ||
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!isCacheable(url)) return; // APIs and tiles go straight to the network

  // Stale-while-revalidate: instant from cache, refreshed in the background
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: url.origin === self.location.origin });
    const network = fetch(req).then((res) => {
      if (res.ok || res.type === "opaque") cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { e.waitUntil(network); return cached; }
    const res = await network;
    if (res) return res;
    if (req.mode === "navigate") return (await cache.match("index.html")) || Response.error();
    return Response.error();
  })());
});
