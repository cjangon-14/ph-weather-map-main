// Archive panel: browses the hazard history collected by tools/collect-history.mjs
// (data/history/*.json). Everything here is a past record, never current activity.
import { fetchData } from "../core/net.js";
import { datePHT, dateTimePHT, num, escapeHTML } from "../core/format.js";
import { registerPanel, activePanel, refreshPanel, h, section, stateBox, skeleton, badge } from "./panels.js";
import { map, flyTo } from "../map.js";
import { magSeverity } from "../layers/earthquakes.js";

const BASE = "data/history/";
const TTL = 30 * 60e3;
const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const EONET_CATS = { volcanoes: "Volcano", landslides: "Landslide", wildfires: "Wildfire", severeStorms: "Severe storm", floods: "Flood", earthquakes: "Earthquake", seaLakeIce: "Sea ice", dustHaze: "Dust & haze", tempExtremes: "Temperature extreme", drought: "Drought", manmade: "Manmade", snow: "Snow", waterColor: "Water colour" };
const GDACS_TYPES = { EQ: "Earthquake", TC: "Tropical cyclone", FL: "Flood", VO: "Volcano", DR: "Drought", WF: "Wildfire" };
const KINDS = [
  { id: "quakes", label: "Earthquakes" },
  { id: "eonet", label: "NASA events" },
  { id: "gdacs", label: "GDACS alerts" },
];

const state = { kind: "quakes", year: null, minMag: 5, showOnMap: true, limit: 60 };
const layer = L.layerGroup();
let index = null;
const loaded = new Map(); // "quakes-2026" -> rows

async function loadIndex() {
  if (index) return index;
  const r = await fetchData(BASE + "index.json", { ttl: TTL });
  if (!r.data) throw new Error(r.error?.message || "Archive index unavailable");
  index = r.data;
  return index;
}

async function loadYear(kind, year) {
  const key = `${kind}-${year}`;
  if (loaded.has(key)) return loaded.get(key);
  const r = await fetchData(`${BASE}${key}.json`, { ttl: TTL });
  if (!r.data) throw new Error(r.error?.message || "File unavailable");
  loaded.set(key, r.data);
  return r.data;
}

// ---- normalising the three record shapes --------------------------------

function rowsFor(kind, rows) {
  if (kind === "quakes") {
    return rows.filter((q) => q.m >= state.minMag).map((q) => ({
      id: q.id, t: q.t, la: q.la, lo: q.lo, title: q.place || "Earthquake",
      sub: `${num(q.d)} km deep${q.tsunami ? " · USGS tsunami flag" : ""}`,
      val: `M${num(q.m, 1)}`, sev: magSeverity(q.m), url: q.url, raw: q,
    }));
  }
  if (kind === "eonet") {
    return rows.map((e) => ({
      id: e.id, t: e.t, la: e.la, lo: e.lo, title: e.title,
      sub: e.cat.split(",").map((c) => EONET_CATS[c] || c).join(", ") + (e.closed ? ` · closed ${datePHT(e.closed)}` : " · open"),
      val: "", url: e.sources?.[0], raw: e,
    }));
  }
  return rows.map((g) => ({
    id: g.id, t: g.from, la: g.la, lo: g.lo, title: g.name || GDACS_TYPES[g.type] || g.type,
    sub: `${GDACS_TYPES[g.type] || g.type} · ${g.alert || "?"} alert${g.severity ? " · " + g.severity : ""}`,
    val: g.alert || "", url: g.url, raw: g,
  }));
}

// ---- map --------------------------------------------------------------

function drawMap(items) {
  layer.clearLayers();
  if (!state.showOnMap) { layer.remove(); return; }
  for (const it of items) {
    if (it.la == null || it.lo == null) continue;
    const color = it.sev?.color || "#6F7F86";
    const r = it.raw?.m ? 2 + it.raw.m * it.raw.m * 0.18 : 5;
    L.circleMarker([it.la, it.lo], { radius: r, color, weight: 1.5, dashArray: "3 3", fillColor: color, fillOpacity: 0.12 })
      .bindTooltip(`${escapeHTML(it.title)}<br>${escapeHTML(datePHT(it.t))}${it.val ? " · " + escapeHTML(it.val) : ""}<br><i>Archive record</i>`)
      .on("click", () => openItem(it))
      .addTo(layer);
  }
  layer.addTo(map);
}

function openItem(it) {
  if (it.la == null) return;
  requestAnimationFrame(() => flyTo([it.la, it.lo], Math.max(map.getZoom(), 7)));
  L.popup({ maxWidth: 260 })
    .setLatLng([it.la, it.lo])
    .setContent(`<b>${escapeHTML(it.title)}</b><br>${escapeHTML(dateTimePHT(it.t))}${it.val ? `<br>${escapeHTML(it.val)} · ${escapeHTML(it.sub)}` : `<br>${escapeHTML(it.sub)}`}<br><small>Historical record, not current activity.</small>${it.url ? `<br><a href="${escapeHTML(it.url)}" target="_blank" rel="noopener">Source record ↗</a>` : ""}`)
    .openOn(map);
}

// ---- panel ------------------------------------------------------------

function seg(options, current, onPick, cls = "seg") {
  return h("div", { class: cls, role: "group" }, ...options.map(([value, label]) =>
    h("button", { type: "button", "aria-pressed": String(value === current), onclick: () => onPick(value) }, label)));
}

function monthStrip(items) {
  const counts = Array(12).fill(0);
  for (const it of items) counts[Number(String(it.t).slice(5, 7)) - 1]++;
  const max = Math.max(1, ...counts);
  return [
    h("div", { class: "months", role: "img", "aria-label": "Events per month: " + counts.map((c, i) => `${MONTHS[i]} ${c}`).join(", ") },
      ...counts.map((c, i) => h("i", { style: `height:${(c / max) * 100}%`, title: `${c} in month ${i + 1}` }))),
    h("div", { class: "months-axis", "aria-hidden": "true" }, ...MONTHS.map((m) => h("span", {}, m))),
  ];
}

async function render(body) {
  body.replaceChildren(skeleton(4));
  let idx;
  try { idx = await loadIndex(); } catch (err) {
    body.replaceChildren(stateBox("Archive not available", `${err.message}. The archive is built by the scheduled GitHub Action; it may not have run yet.`, { error: true }));
    return;
  }
  const years = idx[state.kind] || [];
  if (!years.includes(state.year)) state.year = years[years.length - 1] ?? null;

  const controls = h("div", { class: "archive-controls" },
    seg(KINDS.map((k) => [k.id, k.label]), state.kind, (v) => { state.kind = v; state.limit = 60; refreshPanel("archive"); }),
    years.length > 1 ? seg(years.map((y) => [y, String(y)]), state.year, (v) => { state.year = v; state.limit = 60; refreshPanel("archive"); }, "seg seg-mono") : null,
    state.kind === "quakes" ? seg([[2.5, "M2.5+"], [4, "M4+"], [5, "M5+"], [6, "M6+"]], state.minMag, (v) => { state.minMag = v; state.limit = 60; refreshPanel("archive"); }, "seg seg-mono") : null,
    h("label", { class: "note" }, h("input", { type: "checkbox", checked: state.showOnMap, onchange: (e) => { state.showOnMap = e.target.checked; refreshPanel("archive"); } }), " Show on map"),
  );

  const intro = h("div", { class: "callout" },
    h("b", {}, "Historical record. "),
    "Past events from USGS, NASA EONET and GDACS, backfilled from 2000 and updated every 3 hours. This is not current activity. Older years are less complete for small quakes, and GDACS coverage starts around 2003.");

  if (state.year == null) {
    body.replaceChildren(intro, controls, stateBox("Nothing collected yet", "No records of this type have been archived so far."));
    layer.clearLayers();
    return;
  }

  let rows;
  try { rows = await loadYear(state.kind, state.year); } catch (err) {
    body.replaceChildren(intro, controls, stateBox("Could not load this year", err.message, { error: true }));
    return;
  }
  if (activePanel() !== "archive") return;

  const items = rowsFor(state.kind, rows).sort((a, b) => String(b.t).localeCompare(String(a.t)));
  const first = rows.length ? rows.reduce((a, r) => (String(r.t ?? r.from) < a ? String(r.t ?? r.from) : a), "9999") : null;
  const strongest = state.kind === "quakes" ? items.reduce((a, it) => (!a || it.raw.m > a.raw.m ? it : a), null) : null;
  const third = state.kind === "quakes"
    ? [items.filter((it) => it.raw.tsunami).length, "Tsunami-flagged"]
    : state.kind === "eonet" ? [items.filter((it) => !it.raw.closed).length, "Still open"]
    : [items.filter((it) => /red|orange/i.test(it.raw.alert || "")).length, "Orange / red"];

  const stats = h("div", { class: "archive-stats" },
    h("div", {}, h("b", {}, items.length), h("span", {}, "Records")),
    h("div", {}, h("b", {}, strongest ? `M${num(strongest.raw.m, 1)}` : "—"), h("span", {}, strongest ? "Strongest" : "—")),
    h("div", {}, h("b", {}, third[0]), h("span", {}, third[1])),
  );

  const list = items.length
    ? h("ul", { class: "list" }, ...items.slice(0, state.limit).map((it) =>
        h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => openItem(it) },
          it.sev ? h("span", { class: "sev", style: `--sev:${it.sev.color}`, title: it.sev.label }, h("i", {}, it.sev.glyph)) : h("span", { class: "sev" }, h("i", {}, "○")),
          h("span", { class: "li-main" }, h("span", { class: "li-title" }, it.title), h("span", { class: "li-sub" }, `${datePHT(it.t)} · ${it.sub}`)),
          h("span", { class: "li-val" }, it.val)))))
    : stateBox("No records", "Nothing in the archive matches these filters for this year.");

  const more = items.length > state.limit
    ? h("button", { class: "btn btn-quiet", type: "button", onclick: () => { state.limit += 100; refreshPanel("archive"); } }, `Show more (${items.length - state.limit} left)`)
    : null;

  body.replaceChildren(
    intro, controls,
    section(`${KINDS.find((k) => k.id === state.kind).label} · ${state.year}`, first ? `since ${datePHT(first)}` : null,
      h("div", {}, badge("historical")), stats, ...monthStrip(items), list, more),
  );
  drawMap(items);
}

registerPanel("archive", {
  kicker: "Hazard history",
  title: "Archive",
  render(body) {
    render(body);
    return () => { layer.clearLayers(); layer.remove(); map.closePopup(); };
  },
});
