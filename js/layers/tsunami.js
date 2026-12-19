/**
 * Tsunami information — large earthquakes near the Philippines that USGS has flagged as
 * oceanic events for which tsunami messages may have been issued. This is NOT a warning feed:
 * PHIVOLCS (national) and PTWC (regional) issue tsunami information; neither offers a
 * browser-accessible feed, so the app links to them instead of inventing warnings.
 */
import { CONFIG } from "../config.js";
import { fetchData, every } from "../core/net.js";
import { registerFeed, updateFeed, reportResult, emitEvent } from "../core/store.js";
import { map } from "../map.js";
import { ago, num, escapeHTML } from "../core/format.js";
import { normalise, showQuake } from "./earthquakes.js";

const T = CONFIG.tsunami;
registerFeed("tsunami", {
  label: "Tsunami flags", source: "USGS", kind: "live",
  description: `M${T.minMagnitude}+ earthquakes in the last ${T.days} days (0–26°N, 110–140°E) that USGS marks with its "tsunami" flag. The flag means tsunami messages may have been issued — it does not confirm a tsunami, and it is not a warning. Official tsunami information comes from PHIVOLCS and the Pacific Tsunami Warning Center.`,
  url: "https://earthquake.usgs.gov/data/comcat/data-eventterms.php#tsunami",
});

export const tsunamiLayer = L.featureGroup();
export let flagged = [];
let enabled = false, stopTimer = null;

const icon = L.divIcon({
  className: "glyph-wrap",
  html: `<div class="glyph"><svg width="30" height="30" viewBox="0 0 30 30"><rect x="4" y="4" width="22" height="22" transform="rotate(45 15 15)" fill="#f3efe5" stroke="#8e1b32" stroke-width="2"/><g transform="translate(6.5 6.5) scale(.71)" color="#8e1b32"><use href="#i-wave" width="24" height="24"/></g></svg></div>`,
  iconSize: [30, 30], iconAnchor: [15, 15],
});

async function load() {
  if (!enabled) return;
  updateFeed("tsunami", { state: "loading" });
  const start = new Date(Date.now() - T.days * 864e5).toISOString().slice(0, 19);
  const p = new URLSearchParams({ format: "geojson", starttime: start, minmagnitude: T.minMagnitude, orderby: "time", ...T.bbox });
  try {
    const res = await fetchData(`${CONFIG.earthquakes.url}?${p}`, { key: "usgs-tsunami", ttl: T.cacheTtl, persist: true });
    const all = (res.data?.features || []).map(normalise);
    flagged = all.filter((q) => q.tsunami);
    tsunamiLayer.clearLayers();
    flagged.forEach((q) => {
      L.marker([q.lat, q.lon], { icon, title: `Tsunami-flagged M${num(q.mag, 1)} earthquake: ${q.place}`, keyboard: true, zIndexOffset: 500 })
        .bindTooltip(`<b>USGS tsunami flag</b> · M${num(q.mag, 1)}<br>${escapeHTML(q.place)}<br><span class="mono">${ago(q.time)}</span>`, { className: "annot", direction: "top", offset: [0, -14] })
        .on("click", () => showQuake(q))
        .addTo(tsunamiLayer);
    });
    reportResult("tsunami", res, { count: flagged.length, message: flagged.length ? `${flagged.length} flagged event(s), ${T.days} days` : `No flagged events in ${T.days} days` });
  } catch (err) {
    updateFeed("tsunami", { state: "error", message: `USGS unavailable — ${err.message}` });
  }
  emitEvent("hazards-updated", { id: "tsunami" });
}

export function setTsunami(on) {
  enabled = on;
  if (on) { tsunamiLayer.addTo(map); load(); stopTimer ||= every(T.refresh, load); }
  else { map.removeLayer(tsunamiLayer); stopTimer?.(); stopTimer = null; updateFeed("tsunami", { state: "off" }); }
}

export const tsunamiLegend = () => `
  <div class="lg"><div class="lg-title">Tsunami flags · USGS</div>
    <div class="lg-row"><svg width="26" height="26" viewBox="0 0 30 30"><rect x="4" y="4" width="22" height="22" transform="rotate(45 15 15)" fill="#f3efe5" stroke="#8e1b32" stroke-width="2"/><g transform="translate(6.5 6.5) scale(.71)" color="#8e1b32"><use href="#i-wave" width="24" height="24"/></g></svg><span>Earthquake with USGS tsunami flag — not a warning</span></div>
  </div>`;
