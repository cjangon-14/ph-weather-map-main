/**
 * Flood events — GDACS current flood alerts intersecting the Philippines. These are international
 * humanitarian alerts for significant events, NOT local flood warnings or susceptibility maps.
 * Static flood-susceptibility maps (MGB, UP NOAH) are not integrated: no openly licensed,
 * browser-accessible service was available, so the app links to them instead.
 */
import { CONFIG, SEVERITY } from "../config.js";
import { fetchData, every } from "../core/net.js";
import { registerFeed, updateFeed, reportResult, emitEvent } from "../core/store.js";
import { map, flyTo } from "../map.js";
import { dateTimePHT, datePHT, ago, escapeHTML } from "../core/format.js";
import { openDossier, h, externalLink, badge } from "../ui/panels.js";
import { rd } from "./earthquakes.js";

const F = CONFIG.floods;
registerFeed("floods", {
  label: "Floods", source: "GDACS", kind: "live",
  description: "Current flood events in the Philippine region listed by GDACS — international alerts for significant floods, often published with a delay. They are not PAGASA flood advisories and do not show flood-prone areas.",
  url: "https://www.gdacs.org/",
});

export const floodLayer = L.featureGroup();
export let floods = [];
let enabled = false, stopTimer = null;
const ALERT = { Green: SEVERITY.minor, Orange: SEVERITY.moderate, Red: SEVERITY.serious };
const asUTC = (s) => (s ? new Date(/[zZ]$/.test(s) ? s : s + "Z") : null);

function inRegion(f) {
  const b = f.bbox || [];
  const [w, s, e, n] = b.length === 4 ? b : [f.geometry?.coordinates?.[0], f.geometry?.coordinates?.[1], f.geometry?.coordinates?.[0], f.geometry?.coordinates?.[1]];
  return e >= F.region.west && w <= F.region.east && n >= F.region.south && s <= F.region.north;
}

async function load() {
  if (!enabled) return;
  updateFeed("floods", { state: "loading" });
  try {
    const res = await fetchData(F.url, { key: "gdacs-fl", ttl: F.cacheTtl, persist: true, timeout: 25000 });
    const feats = (res.data?.features || []).filter((f) => (f.properties.iso3 === "PHL" || inRegion(f)) && f.properties.iscurrent !== "false");
    const byId = new Map();
    feats.forEach((f) => { const id = f.properties.eventid; if (!byId.has(id)) byId.set(id, []); byId.get(id).push(f); });
    floods = [...byId.entries()].map(([id, list]) => {
      const pt = list.find((f) => f.geometry.type === "Point") || list[0];
      const p = pt.properties;
      return { id, name: p.name, alert: p.alertlevel, country: p.country, from: asUTC(p.fromdate), to: asUTC(p.todate), modified: asUTC(p.datemodified),
        report: p.url?.report, text: p.htmldescription, severityText: p.severitydata?.severitytext,
        at: pt.geometry.type === "Point" ? [pt.geometry.coordinates[1], pt.geometry.coordinates[0]] : null, areas: list.filter((f) => f.geometry.type !== "Point") };
    }).filter((f) => f.at);
    floodLayer.clearLayers();
    floods.forEach((fl) => {
      const sev = ALERT[fl.alert] || SEVERITY.info;
      fl.areas.forEach((a) => L.geoJSON(a, { pane: "areas", style: { color: sev.color, weight: 1, fillColor: sev.color, fillOpacity: 0.12 }, interactive: false }).addTo(floodLayer));
      L.marker(fl.at, {
        icon: L.divIcon({ className: "glyph-wrap", html: `<div class="glyph"><svg width="28" height="28" viewBox="0 0 28 28"><rect x="2" y="2" width="24" height="24" fill="#f3efe5" stroke="${sev.color}" stroke-width="2"/><g transform="translate(4 4) scale(.83)" color="#2f6d9c"><use href="#i-flood" width="24" height="24"/></g></svg></div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
        title: fl.name, keyboard: true,
      }).bindTooltip(`<b>${escapeHTML(fl.name)}</b><br><span class="mono">GDACS ${escapeHTML(fl.alert)} · ${fl.from ? datePHT(fl.from) : ""}</span>`, { className: "annot", direction: "top", offset: [0, -14] })
        .on("click", () => showFlood(fl)).addTo(floodLayer);
    });
    reportResult("floods", res, { count: floods.length, message: floods.length ? `${floods.length} current flood event(s)` : "No current GDACS flood events for the Philippines" });
  } catch (err) {
    updateFeed("floods", { state: "error", message: `GDACS unavailable — ${err.message}` });
  }
  emitEvent("hazards-updated", { id: "floods" });
}

export function setFloods(on) {
  enabled = on;
  if (on) { floodLayer.addTo(map); load(); stopTimer ||= every(F.refresh, load); }
  else { map.removeLayer(floodLayer); stopTimer?.(); stopTimer = null; updateFeed("floods", { state: "off" }); }
}

export function showFlood(fl, { fly = false } = {}) {
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => flyTo(fl.at, 8));
  const sev = ALERT[fl.alert] || SEVERITY.info;
  openDossier({
    key: "fl:" + fl.id,
    kicker: `${badge("live").outerHTML} Flood event · GDACS`,
    title: fl.name,
    render(body) {
      body.append(
        h("p", { class: "lede" }, fl.severityText || ""),
        h("dl", { class: "readouts" },
          rd("GDACS alert", `${sev.glyph} ${fl.alert || "—"}`),
          rd("Country", fl.country || "—"),
          rd("Started", fl.from ? datePHT(fl.from) : "—"),
          rd("Last update", fl.modified ? ago(fl.modified) : "—"),
        ),
        h("div", { class: "callout callout-official" }, h("b", {}, "This is not a local flood warning. "),
          "GDACS lists significant flood events for international response, typically with delay. PAGASA issues flood advisories and river basin bulletins; LGUs and NDRRMC direct evacuations.",
          h("div", { class: "link-row" }, externalLink(CONFIG.official.pagasaFlood, "PAGASA flood information"), fl.report ? externalLink(fl.report, "GDACS event report") : null)),
        h("p", { class: "fine" }, `GDACS event ${fl.id}. Modified ${fl.modified ? dateTimePHT(fl.modified) : "—"}.`),
      );
    },
  });
}

export const floodLegend = () => `
  <div class="lg"><div class="lg-title">Floods · GDACS</div>
    <div class="lg-row"><svg width="22" height="22" viewBox="0 0 28 28"><rect x="2" y="2" width="24" height="24" fill="#f3efe5" stroke="${SEVERITY.moderate.color}" stroke-width="2"/><g transform="translate(4 4) scale(.83)" color="#2f6d9c"><use href="#i-flood" width="24" height="24"/></g></svg><span>Current flood event (border = GDACS alert)</span></div>
  </div>`;
