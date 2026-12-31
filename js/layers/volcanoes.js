/**
 * Volcanoes — Smithsonian GVP reference list (static snapshot) + NASA EONET open volcanic events.
 * EONET marks volcanoes with ongoing activity reported by the Smithsonian/USGS Weekly Volcanic
 * Activity Report. It is observational and is NOT a PHIVOLCS alert level.
 */
import { CONFIG, SEVERITY } from "../config.js";
import { fetchData, every } from "../core/net.js";
import { registerFeed, updateFeed, reportResult, emitEvent } from "../core/store.js";
import { map, flyTo } from "../map.js";
import { datePHT, ago, coord, escapeHTML, num } from "../core/format.js";
import { openDossier, h, externalLink, badge, section } from "../ui/panels.js";
import { addSearchEntries } from "../data/places.js";
import { normalize } from "../core/format.js";
import { isSaved, toggleSaved } from "../data/saved.js";
import { rd } from "./earthquakes.js";

const V = CONFIG.volcanoes;
registerFeed("volcanoes", {
  label: "Volcanoes", source: "Smithsonian GVP + NASA EONET", kind: "reference",
  description: "The 23 Holocene volcanoes of the Philippines from the Smithsonian Global Volcanism Program (reference snapshot), marked when NASA EONET lists an open volcanic event. EONET reflects weekly international activity reports; it is not a PHIVOLCS alert level.",
  url: "https://eonet.gsfc.nasa.gov/",
});

export const volcanoLayer = L.featureGroup();
const zoneLayer = L.layerGroup();
export let volcanoes = [];
export let gvpMeta = null;
const openEvents = new Map(); // GVP number → { date, title, link }
let eonetAt = null, eonetState = "loading";
let enabled = false, stopTimer = null, refLoaded = null, selected = null;

function loadReference() {
  refLoaded ||= fetchData(CONFIG.data.volcanoes, { ttl: Infinity }).then(({ data }) => {
    gvpMeta = data;
    volcanoes = data.volcanoes.map((v) => ({ ...v, id: "vo:" + v.number }));
    addSearchEntries(volcanoes.map((v) => ({ kind: "volcano", item: v, keys: [normalize(v.name), normalize(v.name + " volcano")], label: v.name, weight: 2 })));
    return volcanoes;
  });
  return refLoaded;
}
export const ensureVolcanoes = loadReference;
export const getVolcanoes = loadReference;

async function loadEonet() {
  try {
    const res = await fetchData(V.eonetUrl, { key: "eonet-volcano", ttl: V.cacheTtl, persist: true });
    openEvents.clear();
    (res.data?.events || []).forEach((e) => {
      const src = (e.sources || []).find((s) => /vn=(\d+)/.test(s.url || ""));
      const num = src ? Number(src.url.match(/vn=(\d+)/)[1]) : null;
      const g = e.geometry?.[e.geometry.length - 1];
      if (num) openEvents.set(num, { date: g?.date, title: e.title, link: e.link, sources: e.sources });
    });
    eonetAt = res.fetchedAt;
    eonetState = res.stale ? "stale" : "ok";
    return res;
  } catch (err) {
    eonetState = "error";
    throw err;
  }
}

/** Checks which volcanoes have an open activity report; read them with activity() */
export const refreshActivity = loadEonet;

const SOURCE_NAMES = { SIVolcano: "Smithsonian GVP report", EO: "NASA Earth Observatory", GDACS: "GDACS", ReliefWeb: "ReliefWeb", CEMS: "Copernicus EMS" };
export const activity = (v) => openEvents.get(v.number) || null;
export const openPhilippineEvents = () => volcanoes.filter((v) => openEvents.has(v.number));

function glyphSVG(active, size = 26) {
  const sev = SEVERITY.moderate;
  return active
    ? `<svg width="${size}" height="${size}" viewBox="0 0 26 26"><path d="M13 4 23.5 22h-21z" fill="none" stroke="#f3efe5" stroke-width="4" stroke-linejoin="round"/><path d="M13 4 23.5 22h-21z" fill="${sev.color}" stroke="#13201b" stroke-width="1.4" stroke-linejoin="round"/><circle cx="13" cy="15.5" r="2.4" fill="#13201b"/></svg>`
    : `<svg width="${size}" height="${size}" viewBox="0 0 26 26"><path d="M13 5.5 22.5 22h-19z" fill="none" stroke="#f3efe5" stroke-width="4" stroke-linejoin="round"/><path d="M13 5.5 22.5 22h-19z" fill="#6b5e4e" stroke="#13201b" stroke-width="1.3" stroke-linejoin="round"/><path d="M10.2 11.5h5.6" stroke="#f3efe5" stroke-width="1.2" stroke-linecap="round" opacity=".7"/></svg>`;
}

function draw() {
  volcanoLayer.clearLayers();
  volcanoes.forEach((v) => {
    const act = activity(v);
    const marker = L.marker([v.lat, v.lon], {
      icon: L.divIcon({ className: "glyph-wrap", html: `<div class="glyph">${glyphSVG(!!act, selected === v.id ? 32 : 26)}</div>`, iconSize: [26, 26], iconAnchor: [13, 18] }),
      title: `${v.name} volcano${act ? " — open activity report (EONET)" : ""}`, keyboard: true, zIndexOffset: act ? 400 : 200,
    });
    marker.bindTooltip(`<b>${escapeHTML(v.name)}</b> <span class="mono">${num(v.elevation)} m</span><br>${act ? `Open EONET event · ${datePHT(act.date)}` : "No open EONET event"}`, { className: "annot", direction: "top", offset: [0, -16] });
    marker.on("click", () => showVolcano(v));
    volcanoLayer.addLayer(marker);
  });
}

async function load() {
  if (!enabled) return;
  updateFeed("volcanoes", { state: "loading" });
  try {
    await loadReference();
    let res = null;
    try { res = await loadEonet(); } catch { /* handled below */ }
    draw();
    const n = openPhilippineEvents().length;
    if (res) reportResult("volcanoes", res, { count: volcanoes.length, message: `${volcanoes.length} volcanoes · ${n} with open EONET event` });
    else updateFeed("volcanoes", { state: "error", updatedAt: null, message: "EONET activity feed unavailable — showing reference list only" });
  } catch (err) {
    updateFeed("volcanoes", { state: "error", message: `Volcano data unavailable — ${err.message}` });
  }
  emitEvent("hazards-updated", { id: "volcanoes" });
}

export function setVolcanoes(on) {
  enabled = on;
  if (on) { volcanoLayer.addTo(map); zoneLayer.addTo(map); load(); stopTimer ||= every(V.refresh, load); }
  else { map.removeLayer(volcanoLayer); map.removeLayer(zoneLayer); stopTimer?.(); stopTimer = null; updateFeed("volcanoes", { state: "off" }); }
}

function showZone(v) {
  zoneLayer.clearLayers();
  const km = V.permanentDangerZoneKm[v.number];
  if (!km) return;
  if (!map.hasLayer(zoneLayer)) zoneLayer.addTo(map);
  L.circle([v.lat, v.lon], { pane: "areas", radius: km * 1000, color: SEVERITY.serious.color, weight: 1.5, dashArray: "6 4", fillColor: SEVERITY.serious.color, fillOpacity: 0.06, interactive: false })
    .bindTooltip(`${km} km Permanent Danger Zone · PHIVOLCS reference`, { permanent: true, direction: "bottom", className: "annot", offset: [0, 8] })
    .addTo(zoneLayer);
}

/* ---------- Dossier ---------- */
export async function showVolcano(v, { fly = false } = {}) {
  await loadReference();
  if (!eonetAt && eonetState !== "error") { try { await loadEonet(); } catch { /* shown as unavailable */ } }
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => flyTo([v.lat, v.lon], Math.max(map.getZoom(), 10)));
  const act = activity(v);
  const pdz = V.permanentDangerZoneKm[v.number];
  const saveBtn = h("button", { class: "btn btn-quiet", type: "button", "aria-pressed": String(isSaved(v.id)) });
  const syncSave = () => { const s = isSaved(v.id); saveBtn.setAttribute("aria-pressed", String(s)); saveBtn.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${s ? "i-bookmark-fill" : "i-bookmark"}"/></svg>${s ? "Saved" : "Save"}`; };
  syncSave();
  saveBtn.addEventListener("click", () => { toggleSaved({ id: v.id, kind: "volcano", name: v.name, sub: `Volcano · ${v.subregion || ""}`, lat: v.lat, lon: v.lon }); syncSave(); });

  openDossier({
    key: v.id,
    kicker: `${badge("reference").outerHTML} Volcano · GVP ${v.number}`,
    title: v.name,
    actions: [saveBtn],
    onClose: () => { zoneLayer.clearLayers(); selected = null; if (enabled) draw(); },
    render(body) {
      body.append(
        section("Activity status", eonetAt ? `EONET checked ${ago(eonetAt)}` : null,
          eonetState === "error"
            ? h("div", { class: "state state-error" }, h("strong", {}, "Activity feed unavailable"), h("span", {}, "NASA EONET could not be reached, so current activity reports are unknown. This is not an indication of calm."))
            : act
              ? h("div", { class: "bulletin" },
                  h("div", { class: "bulletin-head" }, h("span", { class: "sev", style: `--sev:${SEVERITY.moderate.color}` }, h("i", {}, "▲"), "Open activity report")),
                  h("p", { class: "note" }, `NASA EONET lists an open volcanic event for ${v.name} (event date ${datePHT(act.date)}). EONET tracks activity reported in the Smithsonian/USGS Weekly Volcanic Activity Report — it shows that activity is being reported, not how hazardous it is.`),
                  h("div", { class: "link-row" }, ...(act.sources || []).slice(0, 2).map((s) => externalLink(s.url, SOURCE_NAMES[s.id] || s.id))))
              : h("p", { class: "note" }, `No open EONET event for ${v.name}. That only means no ongoing activity is currently listed by EONET — it is not an alert level and not an assurance of safety.`),
          h("div", { class: "callout callout-official" },
            h("b", {}, "Official alert level: not shown here. "),
            "PHIVOLCS sets Philippine volcano alert levels (0–5) and publishes them in volcano bulletins. It offers no machine-readable feed this app can use, so RescuePH does not display or estimate alert levels.",
            h("div", { class: "link-row" }, externalLink(CONFIG.official.phivolcsVolcano, "PHIVOLCS volcano bulletins"))),
          pdz ? h("p", { class: "note" }, h("strong", {}, `Permanent Danger Zone: ${pdz} km radius. `), "Shown on the map for reference. PHIVOLCS may extend danger zones when alert levels rise — follow the latest bulletin and local authorities.") : null,
        ),
        section("Volcano profile", "GVP reference",
          h("dl", { class: "readouts" },
            rd("Summit elevation", num(v.elevation), "m"),
            rd("Type", v.type || "—"),
            rd("Last known eruption", v.lastEruption == null ? "Unknown" : v.lastEruption < 0 ? `${Math.abs(v.lastEruption)} BCE` : `${v.lastEruption} CE`),
            rd("Evidence", v.evidence || "—"),
            rd("Position", coord(v.lat, v.lon)),
            rd("Subregion", (v.subregion || "—").replace(" Volcanic Province", "")),
          ),
          h("p", { class: "fine" }, `Tectonic setting: ${v.tectonic || "—"}`),
        ),
        v.summary ? section("Geological summary", "Smithsonian GVP", h("p", { class: "lede" }, v.summary)) : null,
        h("div", { class: "link-row" },
          externalLink(`https://volcano.si.edu/volcano.cfm?vn=${v.number}`, "Smithsonian GVP profile"),
        ),
        h("p", { class: "fine" }, `Reference data: ${gvpMeta?.source}, retrieved ${gvpMeta?.retrieved}. "Last known eruption" is GVP's record at that date.`),
      );
    },
  });
  selected = v.id;
  showZone(v);
  if (enabled) draw();
}

export const volcanoLegend = () => `
  <div class="lg"><div class="lg-title">Volcanoes · GVP / EONET</div>
    <div class="lg-row">${glyphSVG(true, 22)}<span class="mono">▲</span><span>Open EONET activity report</span></div>
    <div class="lg-row">${glyphSVG(false, 22)}<span>Holocene volcano (reference)</span></div>
    <div class="lg-row"><svg width="22" height="22"><circle cx="11" cy="11" r="9" fill="none" stroke="${SEVERITY.serious.color}" stroke-width="1.5" stroke-dasharray="4 3"/></svg><span>Permanent Danger Zone (when selected)</span></div>
    <div class="lg-row fine">Not PHIVOLCS alert levels.</div>
  </div>`;
