/* Earthquakes — USGS FDSN event service, Philippine region, filterable by magnitude and time window. */
import { CONFIG, SEVERITY } from "../config.js";
import { fetchData, prefs, every } from "../core/net.js";
import { registerFeed, updateFeed, reportResult, emitEvent } from "../core/store.js";
import { map, flyTo } from "../map.js";
import { dateTimePHT, utc, ago, coord, num, escapeHTML, decimal } from "../core/format.js";
import { openDossier, h, section, externalLink, badge } from "../ui/panels.js";

const C = CONFIG.earthquakes;
registerFeed("earthquakes", {
  label: "Earthquakes", source: "USGS", kind: "live",
  description: "Earthquakes located by the U.S. Geological Survey's global network within 3–23°N, 114–130°E. PHIVOLCS is the official Philippine source; its magnitudes and locations can differ, and small local events may appear only in PHIVOLCS bulletins.",
  url: "https://earthquake.usgs.gov/earthquakes/search/",
});

export const quakeLayer = L.featureGroup();
export const filters = { minMagnitude: prefs.get("eq.min", C.defaults.minMagnitude), days: prefs.get("eq.days", C.defaults.days) };
export let quakes = []; // normalised events, newest first
let enabled = false;
let stopTimer = null;
let selected = null;

export function magSeverity(m) {
  if (m >= 7) return SEVERITY.severe;
  if (m >= 6) return SEVERITY.serious;
  if (m >= 5) return SEVERITY.moderate;
  if (m >= 4) return SEVERITY.minor;
  return SEVERITY.info;
}
export const magRadius = (m) => 3 + Math.pow(Math.max(m, 0), 2) * 0.42;
export function depthClass(km) {
  if (km < 70) return "Shallow";
  if (km < 300) return "Intermediate";
  return "Deep";
}

function buildUrl() {
  const start = new Date(Date.now() - filters.days * 864e5).toISOString().slice(0, 19);
  const p = new URLSearchParams({ format: "geojson", starttime: start, minmagnitude: filters.minMagnitude, orderby: "time", limit: 2000, ...C.bbox });
  return `${C.url}?${p}`;
}

export function normalise(f) {
  const p = f.properties, [lon, lat, depth] = f.geometry.coordinates;
  return {
    id: f.id, mag: p.mag ?? 0, magType: p.magType || "", place: p.place || "Unnamed location", time: p.time, updated: p.updated,
    lat, lon, depth, url: p.url, status: p.status, tsunami: p.tsunami === 1, felt: p.felt, mmi: p.mmi, alert: p.alert,
    sig: p.sig, net: (p.net || "").toUpperCase(), title: p.title,
  };
}

/** Every M2.5+ event around a point, whatever the map's filters are set to */
export async function getQuakesNear(lat, lon, days, radiusKm) {
  const p = new URLSearchParams({
    format: "geojson", starttime: new Date(Date.now() - days * 864e5).toISOString().slice(0, 19), minmagnitude: 2.5,
    latitude: lat.toFixed(3), longitude: lon.toFixed(3), maxradiuskm: radiusKm, orderby: "time", limit: 2000,
  });
  const res = await fetchData(`${C.url}?${p}`, { key: `usgs-near:${lat.toFixed(2)},${lon.toFixed(2)}`, ttl: C.cacheTtl, persist: true });
  return { ...res, quakes: (res.data?.features || []).map(normalise) };
}

async function load({ force = false } = {}) {
  if (!enabled) return;
  updateFeed("earthquakes", { state: "loading" });
  try {
    const url = buildUrl();
    const res = await fetchData(url, { key: `usgs:${filters.minMagnitude}:${filters.days}`, ttl: force ? 0 : C.cacheTtl, persist: true, force });
    quakes = (res.data?.features || []).map(normalise).sort((a, b) => b.time - a.time);
    draw();
    reportResult("earthquakes", res, { count: quakes.length, message: `${quakes.length} event${quakes.length === 1 ? "" : "s"} · M${filters.minMagnitude}+ · ${filters.days === 1 ? "24 h" : filters.days + " days"}` });
    emitEvent("hazards-updated", { id: "earthquakes" });
  } catch (err) {
    updateFeed("earthquakes", { state: "error", message: `USGS feed unavailable — ${err.message}` });
    emitEvent("hazards-updated", { id: "earthquakes" });
  }
}

function draw() {
  quakeLayer.clearLayers();
  const now = Date.now();
  // big first so small events stay clickable on top
  [...quakes].sort((a, b) => b.mag - a.mag).forEach((q) => {
    const sev = magSeverity(q.mag);
    const age = now - q.time;
    const fillOpacity = age < 864e5 ? 0.82 : age < 7 * 864e5 ? 0.5 : 0.28;
    const isSel = selected === q.id;
    const marker = L.circleMarker([q.lat, q.lon], {
      radius: magRadius(q.mag), color: isSel ? "#13201b" : "#f3efe5", weight: isSel ? 2.5 : 1.2,
      fillColor: sev.color, fillOpacity, bubblingMouseEvents: false,
    });
    marker.bindTooltip(`<b>M${num(q.mag, 1)}</b> <span class="mono">${ago(q.time)}</span><br>${escapeHTML(q.place)}<br><span class="mono">${num(q.depth)} km deep</span>`, { className: "annot", direction: "top", offset: [0, -magRadius(q.mag)] });
    marker.on("click", () => showQuake(q));
    quakeLayer.addLayer(marker);
    // recent (< 1 h): one expanding ring to draw the eye — skipped with reduced motion via CSS
    if (age < 3600e3) {
      const ring = L.circleMarker([q.lat, q.lon], { radius: magRadius(q.mag), color: sev.color, weight: 2, fill: false, interactive: false, className: "quake-new" });
      quakeLayer.addLayer(ring);
    }
  });
}

export function setEarthquakes(on) {
  enabled = on;
  if (on) {
    quakeLayer.addTo(map);
    load();
    stopTimer ||= every(C.refresh, () => load());
  } else {
    map.removeLayer(quakeLayer);
    stopTimer?.(); stopTimer = null;
    updateFeed("earthquakes", { state: "off" });
  }
}

export function setQuakeFilters(patch) {
  Object.assign(filters, patch);
  prefs.set("eq.min", filters.minMagnitude);
  prefs.set("eq.days", filters.days);
  load();
}
export const reloadQuakes = () => load({ force: true });

/* ---------- Dossier ---------- */
export function showQuake(q, { fly = false } = {}) {
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => flyTo([q.lat, q.lon], Math.max(map.getZoom(), 7)));
  const sev = magSeverity(q.mag);
  openDossier({
    key: "quake:" + q.id,
    kicker: `${badge("live").outerHTML} Earthquake · USGS`,
    title: q.place,
    onClose: () => { selected = null; draw(); },
    render(body) {
      body.append(
        h("div", { class: "hero hero-quake" },
          h("div", { class: "mag-block", style: `--sev:${sev.color}` }, h("div", {}, num(q.mag, 1), h("small", {}, `${q.magType || "mag"}`))),
          h("div", { class: "hero-cond" }, dateTimePHT(q.time)),
          h("div", { class: "sev", style: `--sev:${sev.color}` }, h("i", {}, sev.glyph), `${sev.label} magnitude class`),
          h("div", { class: "hero-sub" }, h("span", {}, utc(q.time)), h("span", {}, ago(q.time))),
        ),
        h("dl", { class: "readouts" },
          rd("Depth", `${num(q.depth, 1)}`, "km"),
          rd("Depth class", depthClass(q.depth)),
          rd("Latitude / longitude", decimal(q.lat, q.lon)),
          rd("Position", coord(q.lat, q.lon)),
          rd("Review status", q.status === "reviewed" ? "Reviewed" : "Automatic"),
          rd("Network", q.net || "—"),
          q.felt ? rd("Felt reports", q.felt) : null,
          q.mmi ? rd("Max. intensity (MMI)", num(q.mmi, 1)) : null,
        ),
        q.tsunami ? h("div", { class: "callout callout-warn" }, h("b", {}, "USGS tsunami flag is set. "),
          "USGS sets this flag for large events in oceanic regions. It means tsunami messages may have been issued by a warning centre — it does not confirm that a tsunami occurred. Check PHIVOLCS and PTWC.") : null,
        h("div", { class: "callout callout-official" },
          h("b", {}, "Official Philippine information: "), "PHIVOLCS issues earthquake bulletins and intensity reports for the Philippines. USGS magnitude and location may differ from PHIVOLCS values."),
        h("div", { class: "link-row" },
          q.url ? externalLink(q.url, "USGS event page") : null,
          externalLink(CONFIG.official.phivolcsQuakes, "PHIVOLCS earthquake information"),
        ),
        h("p", { class: "fine" }, `Event updated ${dateTimePHT(q.updated)}. Event ID ${q.id}.`),
      );
    },
  });
  // after openDossier: the previous dossier's onClose has already run
  selected = q.id;
  draw();
}

function rd(label, value, unit) {
  return h("div", {}, h("dt", {}, label), h("dd", {}, String(value ?? "—"), unit ? h("small", {}, unit) : null));
}
export { rd };

export const quakeLegend = () => `
  <div class="lg"><div class="lg-title">Earthquakes · USGS</div>
    ${[["severe", 7], ["serious", 6], ["moderate", 5], ["minor", 4], ["info", 3]].map(([id, m]) => {
      const s = SEVERITY[id];
      const r = Math.min(magRadius(m), 14);
      return `<div class="lg-row"><svg width="30" height="30" viewBox="0 0 30 30"><circle cx="15" cy="15" r="${r}" fill="${s.color}" fill-opacity=".8" stroke="#f3efe5"/></svg><span class="mono">${s.glyph} M${m === 3 ? "<4" : m + "+"}</span><span>${s.label}</span></div>`;
    }).join("")}
    <div class="lg-row fine">Size = magnitude. Solid = last 24 h, faded = older.</div>
  </div>`;
