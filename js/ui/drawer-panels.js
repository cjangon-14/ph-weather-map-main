/* Drawer panels: Layers, Weather, Hazards, Saved, Sources. */
import { CONFIG, SEVERITY } from "../config.js";
import { allFeeds, getFeed, onFeeds, onEvent, emitEvent } from "../core/store.js";
import { ago, dateTimePHT, timePHT, num, temp, compass, escapeHTML } from "../core/format.js";
import { registerPanel, refreshPanel, activePanel, h, icon, section, stateBox, externalLink, badge, KIND_LABEL, toast } from "./panels.js";
import { LAYERS, GROUPS, isOn, setLayer } from "../layers/registry.js";
import { setBasemap, getBasemap } from "../map.js";
import { filters, setQuakeFilters, quakes, showQuake, magSeverity } from "../layers/earthquakes.js";
import { storms, showStorm } from "../layers/cyclones.js";
import { openPhilippineEvents, activity, showVolcano, ensureVolcanoes } from "../layers/volcanoes.js";
import { flagged } from "../layers/tsunami.js";
import { floods, showFlood } from "../layers/floods.js";
import { readings } from "../layers/weather.js";
import { provinces, referencePlaces, placeById, loadPlaces } from "../data/places.js";
import { describe, getCurrentBulk, owmKey, setOwmKey } from "../data/weather-api.js";
import { savedItems, removeSaved } from "../data/saved.js";
import { municipalMinZoom } from "../layers/boundaries.js";

/* ---------- shared: feed status line ---------- */
function feedLine(feedId) {
  const el = h("div", { class: "feed-line", dataset: { feed: feedId } });
  fillFeedLine(el, getFeed(feedId));
  return el;
}
function fillFeedLine(el, f) {
  if (!f) return;
  if (f.state === "off") { el.replaceChildren(); el.hidden = true; return; }
  el.hidden = false;
  const kind = f.state === "error" ? "error" : f.state === "stale" || f.state === "cached" ? "cached" : f.kind;
  const when = f.updatedAt && f.kind !== "static" ? `${f.state === "stale" || f.state === "cached" ? "saved" : "updated"} ${ago(f.updatedAt)}` : "";
  el.replaceChildren(...[
    badge(kind, f.state === "loading" ? "Loading" : KIND_LABEL[kind]),
    h("span", {}, f.source),
    when ? h("span", { title: dateTimePHT(f.updatedAt) }, "· " + when) : null,
    f.message ? h("span", { class: "feed-msg" }, f.message) : null,
  ].filter(Boolean));
}
// keep any visible feed lines current
onFeeds((feeds) => {
  document.querySelectorAll(".feed-line[data-feed]").forEach((el) => fillFeedLine(el, feeds.find((f) => f.id === el.dataset.feed)));
});
setInterval(() => document.querySelectorAll(".feed-line[data-feed]").forEach((el) => fillFeedLine(el, getFeed(el.dataset.feed))), 30000);

/* =========================== LAYERS =========================== */
registerPanel("layers", {
  kicker: "Map instruments",
  title: "Layers",
  render(body) {
    const seg = h("div", { class: "seg", role: "group", "aria-label": "Basemap" });
    Object.entries(CONFIG.basemaps).forEach(([id, b]) => seg.append(h("button", {
      type: "button", "aria-pressed": String(getBasemap() === id),
      onclick: (e) => { setBasemap(id); press(e); },
    }, b.label)));
    body.append(section("Basemap", null, seg, h("p", { class: "fine" }, "Field and Night: OpenStreetMap, toned for legibility · Terrain: OpenTopoMap with contour lines.")));

    GROUPS.forEach((g) => {
      const rows = LAYERS.filter((l) => l.group === g.id).map(layerRow);
      body.append(section(g.label, null, ...rows));
    });
  },
});

function layerRow(l) {
  const on = isOn(l.id);
  const id = `lyr-${l.id}`;
  const input = h("input", { type: "checkbox", id, role: "switch", "aria-describedby": `${id}-d` });
  input.checked = on;
  const row = h("div", { class: "layer" + (on ? " is-on" : "") },
    icon(l.icon),
    h("div", {},
      h("label", { class: "layer-name", for: id }, l.name),
      h("div", { class: "layer-desc", id: `${id}-d` }, l.desc),
      l.feed ? feedLine(l.feed) : null),
    h("span", { class: "switch" }, input, h("span", { "aria-hidden": "true" })),
  );
  if (l.id === "municipal") row.querySelector(".layer-desc").textContent = `City and municipality outlines, drawn from zoom ${municipalMinZoom}.`;
  const extra = h("div", { class: "layer-extra" });
  if (l.filters) {
    const magSeg = h("div", { class: "seg seg-mono", role: "group", "aria-label": "Minimum magnitude" },
      ...CONFIG.earthquakes.magnitudeOptions.map((m) => h("button", { type: "button", "aria-pressed": String(filters.minMagnitude === m), onclick: (e) => { setQuakeFilters({ minMagnitude: m }); press(e); } }, `M${m}+`)));
    const daySeg = h("div", { class: "seg seg-mono", role: "group", "aria-label": "Time window" },
      ...CONFIG.earthquakes.windowOptions.map((d) => h("button", { type: "button", "aria-pressed": String(filters.days === d), onclick: (e) => { setQuakeFilters({ days: d }); press(e); } }, d === 1 ? "24 h" : `${d} d`)));
    extra.append(magSeg, daySeg);
    if (!on) extra.hidden = true;
  }
  row.append(extra);
  input.addEventListener("change", () => {
    setLayer(l.id, input.checked);
    row.classList.toggle("is-on", input.checked);
    if (l.filters) extra.hidden = !input.checked;
  });
  return row;
}
function press(e) { const b = e.currentTarget; [...b.parentElement.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b))); }

/* =========================== WEATHER =========================== */
registerPanel("weather", {
  kicker: "Atmosphere",
  title: "Weather",
  render(body) {
    body.append(
      h("p", { class: "lede" }, "Modelled current conditions across the archipelago. Choose a province to sample every city and municipality in it."),
      feedLine("weather"),
    );
    const overview = h("div");
    body.append(overview);
    const renderOverview = () => {
      const refs = referencePlaces().map((p) => ({ p, r: readings.get(p.id) })).filter((x) => x.r);
      if (!refs.length) {
        const f = getFeed("weather");
        overview.replaceChildren(f?.state === "error" ? stateBox("Weather unavailable", f.message, { error: true }) :
          isOn("weather") ? section("National overview", null, h("div", { class: "skeleton lg" }), h("div", { class: "skeleton" })) :
          stateBox("Weather layer is off", "Turn on “Weather plots” in Layers to load the national overview."));
        return;
      }
      const pick = (fn, dir = 1) => refs.slice().sort((a, b) => dir * (fn(b.r) - fn(a.r)))[0];
      const rows = [
        ["Warmest", pick((r) => r.temp), (r) => `${temp(r.temp)}C`],
        ["Coolest", pick((r) => r.temp, -1), (r) => `${temp(r.temp)}C`],
        ["Windiest", pick((r) => r.wind), (r) => `${num(r.wind)} km/h ${compass(r.windDir)}`],
        ["Wettest now", pick((r) => r.precip ?? 0), (r) => `${num(r.precip, 1)} mm/h`],
      ];
      const raining = refs.filter((x) => ["rain", "heavy-rain", "showers", "thunder", "drizzle"].includes(describe(x.r.code).group)).length;
      overview.replaceChildren(section("National overview", `${refs.length} reference points`,
        h("ul", { class: "list" }, ...rows.map(([label, x, fmt]) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => emitEvent("select-place", { place: x.p }) },
          h("span", { class: "li-sub", style: "min-width:78px" }, label),
          h("span", { class: "li-main" }, h("span", { class: "li-title" }, x.p.name), h("span", { class: "li-sub" }, x.p.province)),
          h("span", { class: "li-val" }, fmt(x.r)))))),
        h("p", { class: "note" }, `${raining} of ${refs.length} reference points report rain, drizzle, showers or thunder in the model analysis.`)));
    };
    renderOverview();
    const off = onEvent("weather-updated", () => { if (activePanel() === "weather") renderOverview(); });

    const byRegion = new Map();
    provinces.forEach((p) => { const r = p.region || "Other"; if (!byRegion.has(r)) byRegion.set(r, []); byRegion.get(r).push(p); });
    const regionOrder = [...byRegion.keys()].sort((a, b) => regionRank(a) - regionRank(b));
    body.append(section("Provinces", `${provinces.length} · by region`,
      ...regionOrder.map((r) => h("details", { class: "region", dataset: { key: r } },
        h("summary", {}, r || "Unassigned", h("span", { class: "count" }, byRegion.get(r).length), icon("i-chevron")),
        h("ul", { class: "list" }, ...byRegion.get(r).map((p) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => emitEvent("select-province", { province: p, loadReadings: true }) },
          icon("i-boundary"), h("span", { class: "li-main" }, h("span", { class: "li-title" }, p.name), h("span", { class: "li-sub" }, `${p.count} places`)), icon("i-chevron")))))))));
    return off;
  },
});
const REGION_ORDER = ["NCR", "CAR", "Region I", "Region II", "Region III", "Region IV-A", "MIMAROPA", "Region V", "Region VI", "NIR", "Region VII", "Region VIII", "Region IX", "Region X", "Region XI", "Region XII", "Region XIII", "BARMM"];
function regionRank(r) {
  const i = REGION_ORDER.indexOf(r.split(" ·")[0]);
  return i < 0 ? 99 : i;
}

/* =========================== HAZARDS =========================== */
registerPanel("hazards", {
  kicker: "Situation board",
  title: "Hazards",
  render(body) {
    const draw = () => {
      body.replaceChildren(
        h("div", { class: "callout callout-official" },
          h("b", {}, "RescuePH is an information map, not a warning service. "),
          "No markers does not mean an area is safe. Follow PAGASA, PHIVOLCS, NDRRMC and your local government. In an emergency call ", h("b", {}, "911"), "."),
        quakeBulletin(), cycloneBulletin(), volcanoBulletin(), tsunamiBulletin(), floodBulletin(),
        section("Official sources", null, h("div", { class: "link-row" },
          externalLink(CONFIG.official.pagasaHome, "PAGASA"), externalLink(CONFIG.official.phivolcsQuakes, "PHIVOLCS earthquakes"),
          externalLink(CONFIG.official.phivolcsVolcano, "PHIVOLCS volcanoes"), externalLink(CONFIG.official.phivolcsTsunami, "PHIVOLCS tsunami"),
          externalLink(CONFIG.official.ndrrmc, "NDRRMC"))),
      );
    };
    draw();
    return onEvent("hazards-updated", () => { if (activePanel() === "hazards") { const t = body.scrollTop; draw(); body.scrollTop = t; } });
  },
});

function bulletin({ iconId, title, feedId, layerId, value, children = [] }) {
  const off = layerId && !isOn(layerId);
  return h("div", { class: "bulletin" },
    h("div", { class: "bulletin-head" }, icon(iconId), h("span", { class: "bulletin-title" }, title),
      off ? h("button", { class: "btn btn-quiet", type: "button", onclick: () => { setLayer(layerId, true); toast(`${title} layer on`); } }, "Turn on") : null),
    off ? h("p", { class: "note" }, "Layer is off — turn it on to load this feed.") : [
      feedLine(feedId),
      getFeed(feedId)?.state === "error" ? stateBox("Feed unavailable", getFeed(feedId).message + ". Nothing is shown rather than guessing.", { error: true }) : null,
      value ? h("div", { class: "bulletin-value" }, value) : null,
      ...children,
    ],
  );
}

function quakeBulletin() {
  const day = quakes.filter((q) => Date.now() - q.time < 864e5);
  const strongest = quakes.reduce((a, q) => (!a || q.mag > a.mag ? q : a), null);
  const win = filters.days === 1 ? "24 h" : `${filters.days} days`;
  return bulletin({
    iconId: "i-quake", title: "Earthquakes", feedId: "earthquakes", layerId: "earthquakes",
    value: getFeed("earthquakes")?.state === "loading" && !quakes.length ? null : h("span", {}, h("span", { class: "mono" }, quakes.length), ` events M${filters.minMagnitude}+ in ${win} · `, h("span", { class: "mono" }, day.length), " in 24 h"),
    children: [
      strongest ? h("p", { class: "note" }, "Strongest in window: ", h("strong", {}, `M${num(strongest.mag, 1)}`), ` — ${strongest.place}, ${ago(strongest.time)}`) : null,
      quakes.length ? h("ul", { class: "list" }, ...quakes.slice(0, 8).map((q) => {
        const s = magSeverity(q.mag);
        return h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => showQuake(q, { fly: true }) },
          h("span", { class: "sev", style: `--sev:${s.color}`, title: s.label }, h("i", {}, s.glyph)),
          h("span", { class: "li-main" }, h("span", { class: "li-title" }, q.place), h("span", { class: "li-sub" }, `${ago(q.time)} · ${num(q.depth)} km deep`)),
          h("span", { class: "li-val" }, `M${num(q.mag, 1)}`)));
      })) : getFeed("earthquakes")?.state === "empty" ? h("p", { class: "note" }, `USGS lists no M${filters.minMagnitude}+ events in this window. PHIVOLCS records many smaller local events.`) : null,
    ],
  });
}

function cycloneBulletin() {
  return bulletin({
    iconId: "i-cyclone", title: "Tropical cyclones", feedId: "cyclones", layerId: "cyclones",
    children: [
      storms.length ? h("ul", { class: "list" }, ...storms.map((s) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => showStorm(s, { fly: true }) },
        icon("i-cyclone"), h("span", { class: "li-main" }, h("span", { class: "li-title" }, s.name), h("span", { class: "li-sub" }, s.dormant ? `Last advisory ${ago(s.advisory)} — may have dissipated` : `${s.inPAR ? "Inside PAR" : s.forecastPAR ? "Forecast to enter PAR" : "Outside PAR"} · ${s.severityText || ""}`)),
        h("span", { class: "li-val" }, s.category || "")))))
      : getFeed("cyclones")?.state === "empty" ? h("p", { class: "note" }, "GDACS lists no active tropical cyclone in the western Pacific. Low-pressure areas and monsoon rains can still bring severe weather — check PAGASA.") : null,
      h("div", { class: "link-row" }, externalLink(CONFIG.official.pagasaCyclone, "PAGASA bulletins & wind signals")),
    ],
  });
}

function volcanoBulletin() {
  const open = openPhilippineEvents();
  return bulletin({
    iconId: "i-volcano", title: "Volcanoes", feedId: "volcanoes", layerId: "volcanoes",
    children: [
      open.length ? h("ul", { class: "list" }, ...open.map((v) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => showVolcano(v, { fly: true }) },
        h("span", { class: "sev", style: `--sev:${SEVERITY.moderate.color}` }, h("i", {}, "▲")),
        h("span", { class: "li-main" }, h("span", { class: "li-title" }, v.name), h("span", { class: "li-sub" }, `Open EONET event · since ${dateTimePHT(activity(v).date).split(",")[0]}`)),
        icon("i-chevron"))))) : getFeed("volcanoes")?.state === "ok" ? h("p", { class: "note" }, "No Philippine volcano has an open EONET activity event.") : null,
      h("p", { class: "note" }, "Open EONET events are activity reports, not PHIVOLCS alert levels."),
      h("div", { class: "link-row" }, externalLink(CONFIG.official.phivolcsVolcano, "PHIVOLCS alert levels")),
    ],
  });
}

function tsunamiBulletin() {
  return bulletin({
    iconId: "i-wave", title: "Tsunami information", feedId: "tsunami", layerId: "tsunami",
    children: [
      flagged.length ? h("ul", { class: "list" }, ...flagged.map((q) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => showQuake(q, { fly: true }) },
        icon("i-wave"), h("span", { class: "li-main" }, h("span", { class: "li-title" }, q.place), h("span", { class: "li-sub" }, ago(q.time))), h("span", { class: "li-val" }, `M${num(q.mag, 1)}`)))))
      : getFeed("tsunami")?.state === "empty" ? h("p", { class: "note" }, `No USGS tsunami-flagged earthquakes near the Philippines in the last ${CONFIG.tsunami.days} days.`) : null,
      h("p", { class: "note" }, "No live tsunami warning feed is available to this app. Warnings come from PHIVOLCS and PTWC."),
      h("div", { class: "link-row" }, externalLink(CONFIG.official.phivolcsTsunami, "PHIVOLCS tsunami information"), externalLink(CONFIG.official.ptwc, "tsunami.gov (PTWC)")),
    ],
  });
}

function floodBulletin() {
  return bulletin({
    iconId: "i-flood", title: "Floods", feedId: "floods", layerId: "floods",
    children: [
      floods.length ? h("ul", { class: "list" }, ...floods.map((f) => h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => showFlood(f, { fly: true }) },
        icon("i-flood"), h("span", { class: "li-main" }, h("span", { class: "li-title" }, f.name), h("span", { class: "li-sub" }, `GDACS ${f.alert}`)), icon("i-chevron")))))
      : getFeed("floods")?.state === "empty" ? h("p", { class: "note" }, "GDACS lists no current flood event for the Philippines. Local flooding is often not listed — check PAGASA advisories.") : null,
      h("p", { class: "note" }, h("strong", {}, "Flood-prone areas: "), "static susceptibility maps (MGB, UP NOAH) are not integrated — no openly licensed web service was available. Use their portals."),
      h("div", { class: "link-row" }, externalLink(CONFIG.official.pagasaFlood, "PAGASA flood advisories"), externalLink(CONFIG.official.noah, "UP NOAH hazard maps"), externalLink(CONFIG.official.mgbGeohazard, "MGB geohazard portal")),
    ],
  });
}

/* =========================== SAVED =========================== */
registerPanel("saved", {
  kicker: "Your monitoring list",
  title: "Saved",
  render(body) {
    const items = savedItems();
    if (!items.length) {
      body.append(
        h("div", { class: "state" }, h("strong", {}, "Nothing saved yet"),
          h("span", {}, "Open any city, municipality, province or volcano and choose Save. Saved places stay on this device and show their latest readings here.")),
        h("p", { class: "fine" }, "Stored in this browser only — no account needed."),
      );
      return;
    }
    const list = h("ul", { class: "list" });
    const stamp = h("p", { class: "feed-line" });
    body.append(stamp, list, h("p", { class: "fine" }, `${items.length} saved · stored in this browser only.`));
    const draw = () => {
      list.replaceChildren(...savedItems().map((it) => {
        const r = readings.get(it.id);
        const wx = r ? describe(r.code, r.isDay) : null;
        const g = icon(it.kind === "volcano" ? "i-volcano" : it.kind === "province" ? "i-boundary" : wx?.glyph || "i-station");
        if (wx && it.kind === "place") g.setAttribute("viewBox", "0 0 32 32");
        const remove = h("button", { class: "icon-btn", type: "button", "aria-label": `Remove ${it.name} from saved`, onclick: () => { removeSaved(it.id); toast(`Removed ${it.name}`); refreshPanel("saved"); } }, icon("i-close"));
        return h("li", { style: "display:flex;align-items:center" },
          h("button", { class: "list-item", type: "button", style: "flex:1;border-bottom:0", onclick: () => openSaved(it) },
            g, h("span", { class: "li-main" }, h("span", { class: "li-title" }, it.name), h("span", { class: "li-sub" }, it.sub || "")),
            h("span", { class: "li-val" }, r ? temp(r.temp) : "", r ? h("small", {}, wx.label) : null)),
          remove);
      }));
      list.querySelectorAll("li").forEach((li) => (li.style.borderBottom = "1px solid var(--paper-line)"));
    };
    draw();
    // live readings for saved places, one bulk request (cached)
    const pts = items.filter((i) => i.kind === "place").map((i) => ({ id: i.id, lat: i.lat, lon: i.lon }));
    if (pts.length) {
      stamp.replaceChildren(badge("loading", "Loading"), h("span", {}, "readings…"));
      getCurrentBulk(pts).then((res) => {
        res.readings.forEach((r, id) => readings.set(id, { ...r, fetchedAt: res.fetchedAt }));
        stamp.replaceChildren(badge(res.stale ? "cached" : "model", res.stale ? "Cached" : "Model"), h("span", {}, `Open-Meteo · ${res.stale ? "saved" : "fetched"} ${timePHT(res.fetchedAt)}`));
        if (activePanel() === "saved") draw();
      }).catch((err) => stamp.replaceChildren(badge("error"), h("span", {}, `Readings unavailable — ${err.message}`)));
    }
  },
});

async function openSaved(it) {
  await loadPlaces();
  if (it.kind === "place") {
    const p = placeById.get(it.id);
    if (p) return emitEvent("select-place", { place: p, fly: true });
  }
  if (it.kind === "province") {
    const p = provinces.find((x) => "prov:" + x.id === it.id);
    if (p) return emitEvent("select-province", { province: p });
  }
  if (it.kind === "volcano") {
    const list = await ensureVolcanoes();
    const v = list.find((x) => x.id === it.id);
    if (v) return showVolcano(v, { fly: true });
  }
  toast("This saved item no longer matches the current data.");
}

/* =========================== SOURCES =========================== */
registerPanel("sources", {
  kicker: "Methods & provenance",
  title: "Sources",
  render(body) {
    body.append(
      h("p", { class: "lede" }, "Every layer states what it is, where it comes from and how fresh it is. Where an official source has no usable feed, RescuePH links to it instead of approximating it."),
      h("div", { class: "fine", style: "display:flex;flex-wrap:wrap;gap:6px;margin-top:10px" },
        badge("live"), badge("model"), badge("reference"), badge("static"), badge("historical"), badge("cached"), badge("error")),
      section("Data feeds", null, ...allFeeds().map((f) => h("div", { class: "source" },
        h("div", { class: "source-head" }, h("span", { class: "source-name" }, f.label), badge(f.kind)),
        h("p", {}, f.description),
        feedLine(f.id),
        f.url ? h("div", { class: "link-row" }, externalLink(f.url, f.source)) : null))),
      h("div", { class: "source" },
        h("div", { class: "source-head" }, h("span", { class: "source-name" }, "Historical weather"), badge("historical")),
        h("p", {}, "Daily temperature, humidity, rainfall and wind from the Open-Meteo historical API (ECMWF ERA5 reanalysis). Model reconstruction on a ~9–25 km grid with a ~6-day delay — not station records."),
        h("div", { class: "link-row" }, externalLink("https://open-meteo.com/en/docs/historical-weather-api", "Open-Meteo historical API"))),
      section("Not integrated", "and why",
        notIntegrated("PHIVOLCS volcano alert levels", "Published in bulletins only; no machine-readable public feed.", CONFIG.official.phivolcsVolcano),
        notIntegrated("PHIVOLCS earthquake bulletins", "Web pages without a browser-accessible API. USGS data is shown instead and labelled as such.", CONFIG.official.phivolcsQuakes),
        notIntegrated("PAGASA cyclone bulletins & wind signals", "No public machine-readable feed; storm tracks come from JTWC via GDACS.", CONFIG.official.pagasaCyclone),
        notIntegrated("Tsunami warnings", "PHIVOLCS and PTWC products cannot be fetched by a browser app (no CORS).", CONFIG.official.phivolcsTsunami),
        notIntegrated("Flood susceptibility maps", "MGB and UP NOAH maps have no openly licensed tile/feature service suitable for embedding.", CONFIG.official.noah),
      ),
      section("Offline use", null,
        h("p", { class: "note" }, "The app shell, boundaries, place index and volcano reference work offline after one visit. The latest weather, earthquake, cyclone and other feed responses are saved on this device and shown with a “Cached” label and their original timestamp when the network is unavailable. Map tiles are only those your browser has already cached — RescuePH does not bulk-download tiles, in line with OpenStreetMap, CARTO and OpenTopoMap usage policies.")),
      section("OpenWeatherMap cross-check", "optional", owmField()),
      section("About", null,
        h("p", { class: "note" }, "RescuePH is an independent portfolio project. It is not affiliated with PAGASA, PHIVOLCS, NDRRMC or any data provider. Boundaries: GADM 4.1 (non-commercial use). Weather: Open-Meteo (CC BY 4.0). Earthquakes: USGS (public domain). Volcanoes: Smithsonian GVP, NASA EONET. Cyclones and floods: GDACS. Radar: RainViewer."),
        h("p", { class: "note" }, h("strong", {}, "In an emergency, call 911."), " Follow evacuation orders from your LGU.")),
    );
  },
});

function notIntegrated(title, why, href) {
  return h("div", { class: "source" },
    h("div", { class: "source-head" }, h("span", { class: "source-name" }, title), badge("planned")),
    h("p", {}, why), h("div", { class: "link-row" }, externalLink(href, "Official source")));
}

function owmField() {
  const has = !!owmKey();
  const input = h("input", { id: "owm-key", type: "password", autocomplete: "off", spellcheck: "false", placeholder: has ? "Key saved on this device" : "Your OpenWeatherMap API key" });
  const save = h("button", { class: "btn", type: "button", onclick: () => {
    if (!input.value.trim()) return toast("Enter a key first");
    setOwmKey(input.value); input.value = ""; toast("Key saved in this browser"); refreshPanel("sources");
  } }, "Save");
  const clear = has ? h("button", { class: "btn btn-quiet", type: "button", onclick: () => { setOwmKey(""); toast("Key removed"); refreshPanel("sources"); } }, "Remove") : null;
  return h("div", {},
    h("p", { class: "note" }, "Add your own free OpenWeatherMap key to show an OWM reading beside the Open-Meteo values in each location panel. The key stays in this browser's storage; it is never written into the code."),
    h("div", { class: "field" }, h("label", { for: "owm-key" }, "API key"), h("div", { class: "field-row" }, input, save, clear)));
}

