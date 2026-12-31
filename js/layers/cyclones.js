/**
 * Tropical cyclones — GDACS (EC Joint Research Centre / UN OCHA) current events, whose tracks come
 * from the Joint Typhoon Warning Center. PAGASA, the official Philippine authority, publishes
 * bulletins and local storm names but no browser-accessible feed, so the app links to PAGASA
 * and never presents GDACS/JTWC data as PAGASA warnings.
 */
import { CONFIG, SEVERITY } from "../config.js";
import { fetchData, every } from "../core/net.js";
import { registerFeed, updateFeed, reportResult, emitEvent } from "../core/store.js";
import { map, fitBounds } from "../map.js";
import { dateTimePHT, ago, coord, escapeHTML, insidePolygon, num } from "../core/format.js";
import { openDossier, h, externalLink, badge, section } from "../ui/panels.js";
import { rd } from "./earthquakes.js";

const T = CONFIG.cyclones;
const showAllBasins = new URLSearchParams(location.search).get("tc") === "all";

registerFeed("cyclones", {
  label: "Cyclones", source: "GDACS", kind: "live",
  description: "Current tropical cyclones from GDACS, with observed and forecast track positions from the warning centre GDACS uses for that basin (the Joint Typhoon Warning Center for the western Pacific). Wind speeds and categories follow JTWC/GDACS conventions, not PAGASA's. PAGASA is the official source for Philippine tropical cyclone bulletins, local names and wind signals.",
  url: "https://www.gdacs.org/",
});

export const cycloneLayer = L.featureGroup();
const parLayer = L.layerGroup();
export let storms = [];
let enabled = false, stopTimer = null;

/* PAR outline */
L.polyline(CONFIG.par, { pane: "tracks", color: "#3d5a73", weight: 1.4, dashArray: "8 5 2 5", opacity: 0.75, interactive: false })
  .bindTooltip("Philippine Area of Responsibility", { permanent: true, direction: "center", className: "par-label", offset: [0, 0] })
  .addTo(parLayer);
// anchor the permanent label on the eastern edge rather than the centre of the line
parLayer.eachLayer((l) => l.on("add", () => { l.closeTooltip(); l.openTooltip(L.latLng(16.5, 135)); }));

const ALERT = { Green: SEVERITY.minor, Orange: SEVERITY.moderate, Red: SEVERITY.serious };

function parseLabelDate(label, refYear, refMonth) {
  const m = /(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/.exec(label || "");
  if (!m) return null;
  const [, dd, mm, HH, MM] = m.map(Number);
  let year = refYear;
  if (mm < refMonth - 6) year += 1; else if (mm > refMonth + 6) year -= 1;
  return new Date(Date.UTC(year, mm - 1, dd, HH, MM));
}
const centerOf = (geom) => {
  if (geom.type === "Point") return [geom.coordinates[1], geom.coordinates[0]];
  const ring = geom.type === "Polygon" ? geom.coordinates[0] : geom.coordinates[0][0];
  let [w, s, e, n] = [180, 90, -180, -90];
  ring.forEach(([x, y]) => { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); });
  return [(s + n) / 2, (w + e) / 2];
};
const asUTC = (s) => (s ? new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z") : null);

function parse(fc) {
  const byEvent = new Map();
  (fc?.features || []).forEach((f) => {
    const p = f.properties;
    if (!byEvent.has(p.eventid)) byEvent.set(p.eventid, { props: null, points: [], lines: [], cones: [] });
    const ev = byEvent.get(p.eventid);
    const cls = p.Class || "";
    if (cls === "Point_Centroid") ev.props = p;
    else if (cls.startsWith("Point_Polygon_Point")) ev.points.push({ idx: Number(cls.split("_").pop()), label: p.polygonlabel, advisory: p.polygondate, at: centerOf(f.geometry) });
    else if (cls.startsWith("Line_Line")) ev.lines.push({ idx: Number(cls.split("_").pop()), cat: p.polygonlabel, coords: f.geometry.coordinates.map(([x, y]) => [y, x]) });
    else if (cls === "Poly_Cones") ev.cones.push(f.geometry);
    if (!ev.props) ev.props = p;
  });

  return [...byEvent.values()].map((ev) => {
    const p = ev.props;
    const from = asUTC(p.fromdate) || new Date();
    const advisory = asUTC(ev.points[0]?.advisory || p.datemodified);
    const points = ev.points.sort((a, b) => a.idx - b.idx).map((pt) => {
      const t = parseLabelDate(pt.label, from.getUTCFullYear(), from.getUTCMonth() + 1);
      return { ...pt, time: t, forecast: !!(t && advisory && t > advisory) };
    });
    const lines = ev.lines.sort((a, b) => a.idx - b.idx).map((ln) => ({ ...ln, forecast: !!points[ln.idx + 1]?.forecast }));
    const observed = points.filter((pt) => !pt.forecast);
    const current = observed[observed.length - 1] || points[0];
    const lastCat = [...lines].reverse().find((l) => !l.forecast)?.cat || lines[lines.length - 1]?.cat || "";
    const inRegion = points.some(({ at: [la, lo] }) => la >= T.region.south && la <= T.region.north && lo >= T.region.west && lo <= T.region.east);
    return {
      id: p.eventid, name: (p.eventname || p.name || "").replace(/-\d+$/, ""), fullName: p.name, alert: p.alertlevel, episode: p.episodeid,
      severityText: p.severitydata?.severitytext, maxWind: p.severitydata?.severity, source: p.source, country: p.country,
      from: from, to: asUTC(p.todate), modified: asUTC(p.datemodified), advisory, report: p.url?.report, current, category: lastCat,
      points, lines, cones: ev.cones, inRegion, iscurrent: p.iscurrent === "true",
      // GDACS can keep an event "current" for days after the final advisory
      dormant: advisory ? Date.now() - advisory.getTime() > 36 * 3600e3 : false,
      inPAR: current ? insidePolygon(current.at[0], current.at[1], CONFIG.par) : false,
      enteredPAR: points.some((pt) => !pt.forecast && insidePolygon(pt.at[0], pt.at[1], CONFIG.par)),
      forecastPAR: points.some((pt) => pt.forecast && insidePolygon(pt.at[0], pt.at[1], CONFIG.par)),
    };
  }).filter((s) => s.iscurrent && s.current && (showAllBasins || s.inRegion));
}

function stormGlyph(color, size = 30) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 30 30"><circle cx="15" cy="15" r="11" fill="#f3efe5" stroke="${color}" stroke-width="1.5"/><g fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round"><circle cx="15" cy="15" r="3.2"/><path d="M15 11.8C15 7 18.5 5 23 5M15 18.2c0 4.8-3.5 6.8-8 6.8"/></g></svg>`;
}

function draw() {
  cycloneLayer.clearLayers();
  storms.forEach((s) => {
    const sev = ALERT[s.alert] || SEVERITY.info;
    s.cones.forEach((g) => L.geoJSON(g, { pane: "areas", style: { color: "#3d5a73", weight: 1, dashArray: "3 4", fillColor: "#3d5a73", fillOpacity: 0.07 }, interactive: false }).addTo(cycloneLayer));
    s.lines.forEach((ln) => L.polyline(ln.coords, {
      pane: "tracks", color: "#13201b", weight: ln.forecast ? 1.8 : 2.6, opacity: ln.forecast ? 0.75 : 0.95, dashArray: ln.forecast ? "2 6" : null, lineCap: "round",
    }).addTo(cycloneLayer));
    s.points.forEach((pt) => {
      const m = L.circleMarker(pt.at, { pane: "tracks", radius: pt.forecast ? 3 : 3.5, color: "#13201b", weight: 1.2, fillColor: pt.forecast ? "#f3efe5" : "#13201b", fillOpacity: 1 });
      m.bindTooltip(`<b>${escapeHTML(s.name)}</b> · ${pt.forecast ? "Forecast" : "Observed"}<br><span class="mono">${pt.time ? dateTimePHT(pt.time) : escapeHTML(pt.label)}</span>`, { className: "annot", direction: "top" });
      m.on("click", () => showStorm(s));
      m.addTo(cycloneLayer);
    });
    L.marker(s.current.at, {
      icon: L.divIcon({ className: "glyph-wrap", html: `<div class="glyph">${stormGlyph(sev.color)}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
      title: `Tropical cyclone ${s.name}`, keyboard: true, zIndexOffset: 600,
    }).bindTooltip(`<b>${escapeHTML(s.name)}</b><br>${escapeHTML(s.severityText || "")}`, { className: "annot", direction: "top", offset: [0, -14] })
      .on("click", () => showStorm(s)).addTo(cycloneLayer);
  });
}

/** Current storms, whether or not the map layer is on */
export async function getStorms() {
  const res = await fetchData(T.url, { key: "gdacs-tc", ttl: T.cacheTtl, persist: true, timeout: 25000 });
  return { ...res, storms: parse(res.data) };
}

async function load() {
  if (!enabled) return;
  updateFeed("cyclones", { state: "loading" });
  try {
    const res = await getStorms();
    storms = res.storms;
    draw();
    reportResult("cyclones", res, {
      count: storms.length,
      message: storms.length ? `${storms.length} active storm(s) ${showAllBasins ? "worldwide (debug view)" : "in the western Pacific"}` : "No active tropical cyclones in the western Pacific listed by GDACS",
    });
  } catch (err) {
    updateFeed("cyclones", { state: "error", message: `GDACS unavailable — ${err.message}` });
  }
  emitEvent("hazards-updated", { id: "cyclones" });
}

export function setCyclones(on) {
  enabled = on;
  if (on) { cycloneLayer.addTo(map); parLayer.addTo(map); load(); stopTimer ||= every(T.refresh, load); }
  else { map.removeLayer(cycloneLayer); map.removeLayer(parLayer); stopTimer?.(); stopTimer = null; updateFeed("cyclones", { state: "off" }); }
}

export function showStorm(s, { fly = false } = {}) {
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => fitBounds(L.latLngBounds(s.points.map((p) => p.at)), 6));
  const sev = ALERT[s.alert] || SEVERITY.info;
  const obs = s.points.filter((p) => !p.forecast), fc = s.points.filter((p) => p.forecast);
  openDossier({
    key: "tc:" + s.id,
    kicker: `${badge("live").outerHTML} Tropical cyclone · GDACS`,
    title: s.name || s.fullName,
    render(body) {
      body.append(
        h("div", { class: "hero hero-quake" },
          h("div", { class: "mag-block", style: `--sev:${sev.color}` }, h("div", {}, s.category || "TC", h("small", {}, "category"))),
          h("div", { class: "hero-cond" }, s.severityText || "Tropical cyclone"),
          h("div", { class: "sev", style: `--sev:${sev.color}` }, h("i", {}, sev.glyph), `GDACS ${s.alert || "—"} alert`),
          h("div", { class: "hero-sub" }, h("span", {}, `Advisory ${s.advisory ? dateTimePHT(s.advisory) : "—"}`), h("span", {}, s.advisory ? ago(s.advisory) : "")),
        ),
        h("dl", { class: "readouts" },
          rd("Latest position", coord(s.current.at[0], s.current.at[1])),
          rd("Position time", s.current.time ? dateTimePHT(s.current.time) : "—"),
          rd("Peak wind (event)", s.maxWind ? num(s.maxWind) : "—", "km/h"),
          rd("Inside PAR now", s.inPAR ? "Yes" : "No"),
          rd("Forecast enters PAR", s.forecastPAR ? "Yes" : "No"),
          rd("Track source", s.source || "—"),
        ),
        s.dormant ? h("div", { class: "callout callout-warn" }, h("b", {}, "No recent advisory. "), `The latest track data is from ${ago(s.advisory)}. The storm may have weakened or dissipated; GDACS still lists the event as current.`) : null,
        h("p", { class: "note" }, `Track: ${obs.length} observed position${obs.length === 1 ? "" : "s"} (solid line), ${fc.length} forecast position${fc.length === 1 ? "" : "s"} (dotted line) with the forecast uncertainty cone. Forecast positions are a model of where the storm may go, not a certainty.`),
        h("div", { class: "callout callout-official" },
          h("b", {}, "Official Philippine warnings come from PAGASA. "),
          "PAGASA assigns local names once a storm enters PAR and issues Tropical Cyclone Wind Signals. GDACS alert colours describe estimated humanitarian impact and are not PAGASA signals.",
          h("div", { class: "link-row" }, externalLink(CONFIG.official.pagasaCyclone, "PAGASA severe weather bulletin"), s.report ? externalLink(s.report, "GDACS event report") : null)),
        h("p", { class: "fine" }, `GDACS event ${s.id}, episode ${s.episode}. Last modified ${s.modified ? dateTimePHT(s.modified) : "—"}.`),
      );
    },
  });
}

export const cycloneLegend = () => `
  <div class="lg"><div class="lg-title">Tropical cyclones · GDACS</div>
    <div class="lg-row">${stormGlyph(SEVERITY.moderate.color, 22)}<span>Latest position (ring colour = GDACS alert)</span></div>
    <div class="lg-row"><svg width="34" height="10"><path d="M2 5h30" stroke="#13201b" stroke-width="2.6"/></svg><span>Observed track</span></div>
    <div class="lg-row"><svg width="34" height="10"><path d="M2 5h30" stroke="#13201b" stroke-width="1.8" stroke-dasharray="2 6" stroke-linecap="round"/></svg><span>Forecast track</span></div>
    <div class="lg-row"><svg width="34" height="14"><rect x="2" y="2" width="30" height="10" fill="#3d5a73" fill-opacity=".1" stroke="#3d5a73" stroke-dasharray="3 4"/></svg><span>Forecast uncertainty cone</span></div>
    <div class="lg-row"><svg width="34" height="10"><path d="M2 5h30" stroke="#3d5a73" stroke-width="1.4" stroke-dasharray="8 5 2 5"/></svg><span>Philippine Area of Responsibility</span></div>
  </div>`;
