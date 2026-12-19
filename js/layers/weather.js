/**
 * Weather layer — modelled current conditions (Open-Meteo) drawn as meteorological station plots:
 * cloud-cover circle, wind barb (knots) and a present-weather mark, with temperature beside it.
 */
import { registerFeed, updateFeed, emitEvent } from "../core/store.js";
import { map, getBasemap } from "../map.js";
import { getCurrentBulk, describe } from "../data/weather-api.js";
import { referencePlaces, placesInProvince } from "../data/places.js";
import { temp, num, compass, escapeHTML } from "../core/format.js";

registerFeed("weather", {
  label: "Weather", source: "Open-Meteo", kind: "model",
  description: "Current conditions from Open-Meteo's weather-model analysis (updated every 15 minutes), sampled at one reference point per province and, on request, every city and municipality of a province. These are model values for the location, not readings from a physical station.",
  url: "https://open-meteo.com/",
});

export const weatherLayer = L.layerGroup();
const markers = new Map(); // place.id → { marker, place, reading, priority }
export const readings = new Map(); // place.id → reading (shared with panels)
let selectedId = null;
let provinceSet = new Set();
let enabled = false;

/* ---------- Station plot ---------- */
const kt = (kmh) => kmh / 1.852;

function windBarb(kmh) {
  // Shaft points up (north) from the station circle; rotated to the direction the wind blows FROM.
  const k = Math.round(kt(kmh) / 5) * 5;
  if (k < 3) return `<circle cx="24" cy="24" r="8.5" fill="none" stroke="currentColor" stroke-width="1"/>`; // calm
  let d = `M24 18.5V2.5`;
  let y = 2.5, rem = k;
  const flags = [];
  while (rem >= 50) { flags.push(`M24 ${y}l8 2.2-8 2.2z`); y += 5; rem -= 50; }
  while (rem >= 10) { d += `M24 ${y}l8.5-2.8`; y += 3.2; rem -= 10; }
  if (rem >= 5) { if (y === 2.5) y += 3.2; d += `M24 ${y}l4.5-1.5`; }
  return `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>` +
    (flags.length ? `<path d="${flags.join("")}" fill="currentColor"/>` : "");
}

function cloudCircle(cover) {
  const r = 5.5, c = 24;
  const okta = cover == null ? null : Math.round((cover / 100) * 4); // quarters
  let fill = "";
  if (okta === 4) fill = `<circle cx="${c}" cy="${c}" r="${r}" fill="currentColor"/>`;
  else if (okta > 0) {
    const a = (okta / 4) * 2 * Math.PI;
    const x = c + r * Math.sin(a), y = c - r * Math.cos(a);
    fill = `<path d="M${c} ${c}V${c - r}A${r} ${r} 0 ${okta > 2 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}z" fill="currentColor"/>`;
  }
  const missing = cover == null ? `<path d="M${c - 3} ${c - 3}l6 6M${c + 3} ${c - 3}l-6 6" stroke="currentColor" stroke-width="1"/>` : "";
  return `<circle cx="${c}" cy="${c}" r="${r}" fill="var(--stn-bg, #f3efe5)" stroke="currentColor" stroke-width="1.4"/>${fill}${missing}`;
}

function presentWeather(group) {
  const blue = "var(--stn-wx, #2f6d9c)";
  const at = (s) => `<g transform="translate(8 30)" fill="${blue}" stroke="${blue}" stroke-width="1.4" stroke-linecap="round">${s}</g>`;
  switch (group) {
    case "drizzle": return at(`<circle cx="2" cy="3" r="1.3" stroke="none"/><path d="M2 4.2c0 1.4-.6 2-1.2 2.4" fill="none"/><circle cx="7" cy="3" r="1.3" stroke="none"/><path d="M7 4.2c0 1.4-.6 2-1.2 2.4" fill="none"/>`);
    case "rain": return at(`<circle cx="2" cy="3" r="1.5" stroke="none"/><circle cx="7" cy="3" r="1.5" stroke="none"/>`);
    case "heavy-rain": return at(`<circle cx="2" cy="1" r="1.5" stroke="none"/><circle cx="7" cy="1" r="1.5" stroke="none"/><circle cx="4.5" cy="5.5" r="1.5" stroke="none"/>`);
    case "showers": return at(`<path d="M0 0h8l-4 6z" fill="none" stroke-linejoin="round"/><circle cx="4" cy="-3" r="1.4" stroke="none"/>`);
    case "thunder": return at(`<path d="M0 6V0h6l-2 3 4 3" fill="none" stroke-linejoin="round"/>`);
    case "fog": return at(`<path d="M0 0h9M0 3h9M0 6h9" fill="none"/>`);
    case "snow": return at(`<path d="M2 1v4M0 3h4M7 1v4M5 3h4" fill="none"/>`);
    default: return "";
  }
}

function stationIcon(place, reading, { priority }) {
  const wx = describe(reading.code, reading.isDay);
  const rot = reading.windDir ?? 0;
  const svg = `<svg viewBox="0 0 48 48" aria-hidden="true">
    <g transform="rotate(${rot} 24 24)">${reading.wind != null ? windBarb(reading.wind) : ""}</g>
    ${cloudCircle(reading.cloud)}${presentWeather(wx.group)}</svg>`;
  return L.divIcon({
    className: "stn-wrap",
    html: `<div class="stn${priority >= 3 ? " is-selected" : ""}${place.ref ? " stn-ref" : ""}"><span class="stn-hit"></span>${svg}<span class="stn-temp">${temp(reading.temp)}</span></div>`,
    iconSize: [0, 0], iconAnchor: [0, 0],
  });
}

function tooltipHTML(place, r) {
  const wx = describe(r.code, r.isDay);
  return `<b>${escapeHTML(place.name)}</b> <span class="mono">${escapeHTML(place.province)}</span><br>
    ${escapeHTML(wx.label)} · <span class="mono">${temp(r.temp)}C · ${num(r.wind)} km/h ${compass(r.windDir)}</span>`;
}

/** 3 = selected, 2 = in the loaded province, 1 = national reference point, 0 = not plotted */
const priorityOf = (place) => (place.id === selectedId ? 3 : provinceSet.has(place.id) ? 2 : place.ref ? 1 : 0);

function upsertMarker(place, reading) {
  const existing = markers.get(place.id);
  if (existing) { weatherLayer.removeLayer(existing.marker); markers.delete(place.id); }
  const p = priorityOf(place);
  if (!p || !enabled) return;
  const marker = L.marker([place.lat, place.lon], {
    icon: stationIcon(place, reading, { priority: p }),
    keyboard: true, title: `${place.name}, ${place.province}: ${temp(reading.temp)}C, ${describe(reading.code, reading.isDay).label}`,
    riseOnHover: true, zIndexOffset: p * 100,
  });
  marker.bindTooltip(tooltipHTML(place, reading), { className: "annot", direction: "top", offset: [0, -14], opacity: 1 });
  marker.on("click", () => emitEvent("select-place", { place }));
  marker.on("keypress", (e) => { if (e.originalEvent.key === "Enter") emitEvent("select-place", { place }); });
  marker.addTo(weatherLayer);
  markers.set(place.id, { marker, place, reading, priority: p });
}

/* ---------- Decluttering: hide lower-priority plots that would overlap ---------- */
let cullQueued = false;
export function declutter() {
  if (cullQueued) return;
  cullQueued = true;
  requestAnimationFrame(() => {
    cullQueued = false;
    if (!map.hasLayer(weatherLayer)) return;
    const size = map.getSize();
    const entries = [...markers.values()].sort((a, b) => b.priority - a.priority || (b.place.id === selectedId) - (a.place.id === selectedId) || b.place.ref - a.place.ref);
    const kept = [];
    const minX = 50, minY = 36;
    for (const e of entries) {
      const el = e.marker.getElement();
      if (!el) continue;
      const pt = map.latLngToContainerPoint(e.marker.getLatLng());
      const onScreen = pt.x > -50 && pt.y > -50 && pt.x < size.x + 50 && pt.y < size.y + 50;
      const clash = onScreen && e.place.id !== selectedId && kept.some((k) => Math.abs(k.x - pt.x) < minX && Math.abs(k.y - pt.y) < minY);
      el.classList.toggle("culled", clash);
      el.tabIndex = clash ? -1 : 0;
      if (onScreen && !clash) kept.push(pt);
    }
  });
}
map.on("zoomend moveend", declutter);

/* ---------- Loading ---------- */
async function loadSet(places, label) {
  updateFeed("weather", { state: "loading", message: `Loading ${label}…` });
  try {
    const res = await getCurrentBulk(places.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon })));
    places.forEach((p) => {
      const r = res.readings.get(p.id);
      if (!r || r.temp == null) return;
      readings.set(p.id, { ...r, fetchedAt: res.fetchedAt, stale: res.stale });
      upsertMarker(p, r);
    });
    updateFeed("weather", {
      state: res.stale ? "stale" : res.cached && !navigator.onLine ? "cached" : "ok",
      updatedAt: res.fetchedAt, count: readings.size,
      message: res.stale ? `Showing saved readings — ${res.error?.message || "source unreachable"}` : `${readings.size} locations sampled`,
    });
    declutter();
    emitEvent("weather-updated", { places });
    return res;
  } catch (err) {
    updateFeed("weather", { state: "error", message: `Weather unavailable — ${err.message}` });
    throw err;
  }
}

export function loadReference() { return loadSet(referencePlaces(), "national overview"); }

export async function loadProvinceReadings(provinceId) {
  const list = placesInProvince(provinceId);
  const previous = provinceSet;
  provinceSet = new Set(list.map((p) => p.id));
  // re-rank the previous province's plots (non-reference ones are removed)
  previous.forEach((id) => { const m = markers.get(id); if (m && !provinceSet.has(id)) upsertMarker(m.place, m.reading); });
  const res = await loadSet(list, "province readings");
  return { ...res, places: list };
}

export function setSelectedPlace(place, reading) {
  const prev = selectedId;
  selectedId = place?.id || null;
  if (prev && markers.has(prev)) { const m = markers.get(prev); upsertMarker(m.place, m.reading); }
  if (place && reading) { readings.set(place.id, { ...reading }); upsertMarker(place, reading); }
  declutter();
}

export function setWeather(on) {
  enabled = on;
  if (on) {
    weatherLayer.addTo(map);
    loadReference().catch(() => {});
  } else {
    map.removeLayer(weatherLayer);
    updateFeed("weather", { state: "off" });
  }
}

/** Refresh all currently plotted readings (cache TTL prevents excess requests) */
export async function refreshWeather() {
  if (!enabled) return;
  await loadReference().catch(() => {});
}

map.on("basemapchange", () => {
  const night = getBasemap() === "night";
  map.getContainer().style.setProperty("--stn-bg", night ? "#1b1d1f" : "#f3efe5");
  map.getContainer().style.setProperty("--stn-wx", night ? "#8fc0e6" : "#2f6d9c");
});

export const weatherLegend = () => `
  <div class="lg"><div class="lg-title">Weather plot (model)</div>
    <div class="lg-row"><svg width="48" height="34" viewBox="4 4 40 32" style="color:var(--on-paper)"><g transform="rotate(45 24 24)">${windBarb(28)}</g>${cloudCircle(50)}</svg><span>Barb points into the wind; each full line = 10 kt (≈19 km/h), half = 5 kt. Circle fill = cloud cover.</span></div>
    <div class="lg-row"><svg width="48" height="20" viewBox="4 26 20 14">${presentWeather("rain")}</svg><span>Rain · </span><svg width="20" height="20" viewBox="4 26 20 14">${presentWeather("showers")}</svg><span>Showers ·</span><svg width="20" height="20" viewBox="4 26 20 14">${presentWeather("thunder")}</svg><span>Thunder</span></div>
  </div>`;
