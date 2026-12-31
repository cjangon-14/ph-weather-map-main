/* Dossiers for a city/municipality and for a province. */
import { getDetail, getHistory, getOwm, owmKey, describe } from "../data/weather-api.js";
import { placesInProvince, provinceById, provinceBounds } from "../data/places.js";
import { isSaved, toggleSaved } from "../data/saved.js";
import { loadProvinceReadings, setSelectedPlace, readings } from "../layers/weather.js";
import { highlightProvince, clearHighlight } from "../layers/boundaries.js";
import { flyTo, fitBounds, map } from "../map.js";
import { openDossier, h, icon, section, stateBox, skeleton, externalLink, badge, currentDossier, toast } from "./panels.js";
import { renderChart, renderTable } from "./chart.js";
import { rd } from "../layers/earthquakes.js";
import { timePHT, dateTimePHT, dayShort, datePHT, ago, coord, compass, num, temp } from "../core/format.js";
import { emitEvent } from "../core/store.js";
import { placeSlug } from "../core/nearby.js";
import { renderNearby } from "./nearby-hazards.js";

function saveButton(item) {
  const b = h("button", { class: "btn btn-quiet", type: "button" });
  const sync = () => {
    const s = isSaved(item.id);
    b.setAttribute("aria-pressed", String(s));
    b.replaceChildren(icon(s ? "i-bookmark-fill" : "i-bookmark"), s ? "Saved" : "Save");
  };
  sync();
  b.addEventListener("click", () => { toggleSaved(item); sync(); });
  return b;
}

/* The address bar follows the open town, so it can be bookmarked or shared */
const setPlaceLink = (place) => history.replaceState(history.state, "", place ? `#place=${placeSlug(place)}` : location.pathname + location.search);

function shareButton(place) {
  const b = h("button", { class: "btn btn-quiet", type: "button" }, icon("i-external"), "Share");
  b.addEventListener("click", async () => {
    const url = `${location.origin}${location.pathname}#place=${placeSlug(place)}`;
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try { return await navigator.share({ title: `${place.name}, ${place.province} · RescuePH`, url }); }
      catch (err) { if (err.name === "AbortError") return; } // otherwise fall back to copying
    }
    try { await navigator.clipboard.writeText(url); toast(`Link to ${place.name} copied.`); }
    catch { toast("Couldn't copy. The link is in the address bar."); }
  });
  return b;
}

const windArrow = (deg) => `<svg class="wind-arrow" viewBox="0 0 14 14" aria-hidden="true"><g transform="rotate(${deg ?? 0} 7 7)"><path d="M7 1v11M3.5 8.5 7 12l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;

/* =================== Place =================== */
export function showPlace(place, { fly = true } = {}) {
  const prov = provinceById.get(place.provinceId);
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => flyTo([place.lat, place.lon], Math.max(map.getZoom(), 10)));
  highlightProvince(place.provinceId);
  const provBtn = h("button", { class: "btn btn-quiet", type: "button" }, icon("i-station"), `All of ${place.province}`);
  provBtn.addEventListener("click", () => showProvince(prov, { loadReadings: true }));

  openDossier({
    key: place.id,
    kicker: `${place.type} · ${place.province}${place.region ? " · " + place.region : ""}`,
    title: place.name,
    actions: [saveButton({ id: place.id, kind: "place", name: place.name, sub: `${place.type} · ${place.province}`, lat: place.lat, lon: place.lon }), shareButton(place), provBtn],
    onClose: () => { setSelectedPlace(null); clearHighlight(); setPlaceLink(null); },
    render(body) {
      setPlaceLink(place);
      const now = h("div", {}, skeleton(4));
      const near = h("div");
      const readouts = h("div");
      const outlook = h("div");
      const hist = h("div");
      const cross = h("div");
      body.append(
        h("p", { class: "feed-line" }, badge("model", "Model"), h("span", {}, coord(place.lat, place.lon)), h("span", {}, "Open-Meteo")),
        now, near, readouts, outlook, hist, cross,
      );
      let alive = true;
      renderNearby(near, place, () => alive);

      getDetail(place.lat, place.lon).then((d) => {
        if (!alive) return;
        setSelectedPlace(place, d.current);
        renderNow(now, readouts, d, place);
        renderOutlook(outlook, d);
        renderHistory(hist, place);
        if (owmKey()) renderOwm(cross, place);
      }).catch((err) => {
        if (!alive) return;
        now.replaceChildren(stateBox("Weather unavailable", `Open-Meteo could not be reached (${err.message}). No current conditions are shown rather than guessing. Try again shortly.`, { error: true }));
        renderHistory(hist, place);
      });
      return () => { alive = false; };
    },
  });
}

function renderNow(el, readouts, d, place) {
  const c = d.current, wx = describe(c.code, c.isDay), today = d.today;
  el.replaceChildren(
    h("div", { class: "hero" },
      (() => { const s = icon(wx.glyph, "hero-glyph"); s.setAttribute("viewBox", "0 0 32 32"); return s; })(),
      h("div", { class: "hero-temp" }, `${Math.round(c.temp)}`, h("sup", {}, "°C")),
      h("div", { class: "hero-cond" }, wx.label, h("span", { class: "lo" }, ` · feels like ${Math.round(c.feels)}°`)),
      h("div", { class: "hero-sub" },
        h("span", {}, `Valid ${c.time ? timePHT(c.time) : "—"}`),
        h("span", {}, `Fetched ${ago(d.fetchedAt)}`),
        d.stale ? h("span", { style: "color:#9a5a12" }, "Saved copy — source unreachable") : null),
    ),
  );
  readouts.replaceChildren(section("Conditions", "Now · model",
    h("dl", { class: "readouts" },
      rd("Humidity", num(c.humidity), "%"),
      h("div", {}, h("dt", {}, "Wind"), h("dd", { html: `${windArrow(c.windDir)}${num(c.wind)}<small>km/h ${compass(c.windDir)}</small>` })),
      rd("Gusts", num(c.gust), "km/h"),
      rd("Pressure (MSL)", num(c.pressure), "hPa"),
      rd("Visibility", d.visibility != null ? num(d.visibility / 1000, d.visibility < 10000 ? 1 : 0) : "—", "km"),
      rd("Cloud cover", num(c.cloud), "%"),
      rd("Rain, past 24 h", num(d.precipPast24, 1), "mm"),
      rd("Rain, next 24 h", num(d.precipNext24, 1), "mm"),
      rd("Sunrise", today?.sunrise ? timePHT(today.sunrise).replace(" PHT", "") : "—"),
      rd("Sunset", today?.sunset ? timePHT(today.sunset).replace(" PHT", "") : "—"),
    ),
    h("p", { class: "fine" }, `Model grid point ${num(d.gridLat, 2)}°, ${num(d.gridLon, 2)}° — values describe the area around ${place.name}, not a weather station. Forecast rain amounts are modelled estimates.`),
  ));
}

function renderOutlook(el, d) {
  if (!d.outlook?.length) return;
  el.replaceChildren(section("Outlook", "Daily · model forecast",
    h("table", { class: "outlook" },
      h("thead", {}, h("tr", {}, h("th", {}, "Day"), h("th", {}, ""), h("th", { class: "n" }, "High / low"), h("th", { class: "n" }, "Rain"), h("th", { class: "n" }, "Wind"))),
      h("tbody", {}, ...d.outlook.map((day, i) => {
        const wx = describe(day.code, true);
        const s = icon(wx.glyph); s.setAttribute("viewBox", "0 0 32 32");
        return h("tr", {},
          h("td", {}, i === 0 ? "Today" : dayShort(day.date)),
          h("td", { title: wx.label }, s, h("span", { class: "visually-hidden" }, wx.label)),
          h("td", { class: "n" }, `${temp(day.max)} `, h("span", { class: "lo" }, `/ ${temp(day.min)}`)),
          h("td", { class: "n" }, `${num(day.precip, 1)} mm`, h("br"), h("span", { class: "lo" }, `${num(day.pop)}%`)),
          h("td", { class: "n" }, `${num(day.wind)}`, h("span", { class: "lo" }, " km/h")),
        );
      }))),
  ));
}

const METRICS = {
  temp: { label: "Temperature", unit: "°C", y: (r) => r.tmean, band: (r) => (r.tmin != null && r.tmax != null ? [r.tmin, r.tmax] : null), format: (v) => v.toFixed(1), note: "Daily mean, with the band showing daily low–high." },
  rh: { label: "Humidity", unit: "%", y: (r) => r.rh, format: (v) => v.toFixed(0), note: "Daily mean relative humidity." },
  precip: { label: "Rainfall", unit: "mm", y: (r) => r.precip, type: "bar", format: (v) => v.toFixed(1), note: "Daily total precipitation." },
  wind: { label: "Wind", unit: "km/h", y: (r) => r.wind, zeroBased: true, format: (v) => v.toFixed(0), note: "Daily maximum 10 m wind speed." },
};

function renderHistory(el, place) {
  const state = { metric: "temp", days: 30, table: false, data: null };
  const metricSeg = h("div", { class: "seg", role: "group", "aria-label": "Measure" });
  const rangeSeg = h("div", { class: "seg seg-mono", role: "group", "aria-label": "Time range" });
  const tableBtn = h("button", { class: "btn btn-quiet", type: "button", "aria-pressed": "false" }, "Table");
  const out = h("div");
  const meta = h("p", { class: "fine" });
  Object.entries(METRICS).forEach(([k, m]) => metricSeg.append(h("button", { type: "button", "aria-pressed": String(k === state.metric), onclick: () => { state.metric = k; sync(); } }, m.label)));
  [30, 90, 365].forEach((d) => rangeSeg.append(h("button", { type: "button", "aria-pressed": String(d === state.days), onclick: () => { state.days = d; load(); } }, d === 365 ? "1 y" : `${d} d`)));
  tableBtn.addEventListener("click", () => { state.table = !state.table; sync(); });

  el.replaceChildren(section("History", "ERA5 reanalysis",
    h("div", { class: "chart-controls" }, metricSeg), h("div", { class: "chart-controls", style: "margin-top:8px" }, rangeSeg, tableBtn), out, meta));

  function sync() {
    [...metricSeg.children].forEach((b, i) => b.setAttribute("aria-pressed", String(Object.keys(METRICS)[i] === state.metric)));
    [...rangeSeg.children].forEach((b, i) => b.setAttribute("aria-pressed", String([30, 90, 365][i] === state.days)));
    tableBtn.setAttribute("aria-pressed", String(state.table));
    if (!state.data) return;
    const m = METRICS[state.metric];
    if (state.table) {
      renderTable(out, state.data.rows.slice().reverse(), [
        { label: "Date", value: (r) => datePHT(r.date) },
        { label: `${m.label} (${m.unit})`, value: (r) => (m.y(r) == null ? "—" : m.format(m.y(r))) },
        ...(m.band ? [{ label: "Low–high", value: (r) => (r.tmin == null ? "—" : `${r.tmin.toFixed(1)}–${r.tmax.toFixed(1)}`) }] : []),
      ]);
    } else {
      renderChart(out, { rows: state.data.rows, x: (r) => r.date, y: m.y, band: m.band, type: m.type, unit: m.unit, label: `${m.label} at ${place.name}`, zeroBased: m.zeroBased, format: m.format });
    }
    meta.textContent = `${m.note} ${datePHT(state.data.rows[0]?.date)} – ${datePHT(state.data.rows.at(-1)?.date)}. Source: Open-Meteo historical API (ECMWF ERA5 reanalysis, ~9–25 km grid) — modelled, not station records; the most recent ~6 days are not yet available.`;
  }
  function load() {
    sync();
    out.replaceChildren(h("div", { class: "skeleton lg", style: "height:150px" }));
    getHistory(place.lat, place.lon, state.days).then((data) => { state.data = data; sync(); })
      .catch((err) => { state.data = null; out.replaceChildren(stateBox("History unavailable", `The archive service didn't respond (${err.message}).`, { error: true })); meta.textContent = ""; });
  }
  load();
}

function renderOwm(el, place) {
  el.replaceChildren(section("Cross-check", "OpenWeatherMap", skeleton(1)));
  getOwm(place.lat, place.lon).then((o) => {
    if (!o) return el.replaceChildren();
    el.replaceChildren(section("Cross-check", "OpenWeatherMap · your key",
      h("dl", { class: "readouts" },
        rd("Temperature", num(o.temp, 1), "°C"), rd("Humidity", num(o.humidity), "%"),
        rd("Wind", `${num(o.wind)} ${compass(o.windDir)}`, "km/h"), rd("Visibility", o.visibility != null ? num(o.visibility / 1000, 1) : "—", "km")),
      h("p", { class: "fine" }, `${o.desc || ""} · OWM location "${o.station || "—"}" · observed ${o.time ? dateTimePHT(o.time) : "—"}`)));
  }).catch((err) => el.replaceChildren(section("Cross-check", "OpenWeatherMap", stateBox("OpenWeatherMap unavailable", err.status === 401 ? "The saved API key was rejected. Update it in Sources." : err.message, { error: true }))));
}

/* =================== Province =================== */
export function showProvince(prov, { loadReadings = false, fly = true } = {}) {
  if (!prov) return;
  // after the dossier opens, so the view accounts for it
  if (fly) requestAnimationFrame(() => fitBounds(provinceBounds(prov), 10));
  highlightProvince(prov.id);
  const list = placesInProvince(prov.id).sort((a, b) => a.name.localeCompare(b.name));
  const loadBtn = h("button", { class: "btn btn-solid", type: "button" }, icon("i-station"), `Load ${list.length} readings`);

  openDossier({
    key: "prov:" + prov.id,
    kicker: `Province${prov.region ? " · " + prov.region : ""}`,
    title: prov.name,
    actions: [saveButton({ id: "prov:" + prov.id, kind: "province", name: prov.name, sub: `Province · ${prov.region}`, lat: (prov.bbox[1] + prov.bbox[3]) / 2, lon: (prov.bbox[0] + prov.bbox[2]) / 2 }), loadBtn],
    onClose: () => clearHighlight(),
    render(body) {
      const table = h("div");
      const cities = list.filter((p) => p.type === "City").length;
      body.append(
        h("dl", { class: "readouts" },
          rd("Cities", cities), rd("Municipalities", list.length - cities),
          rd("Reference point", prov.ref || "—"), rd("Bounds", `${num(prov.bbox[1], 1)}–${num(prov.bbox[3], 1)}°N`)),
        prov.gadmName ? h("p", { class: "fine" }, `Listed as “${prov.gadmName}” in GADM 4.1.`) : null,
        section("Readings", "Open-Meteo model", table),
      );
      const renderRows = (stamp) => {
        const rows = list.map((p) => ({ p, r: readings.get(p.id) }));
        const have = rows.filter((x) => x.r);
        if (!have.length) {
          table.replaceChildren(h("p", { class: "note" }, `Load current conditions for all ${list.length} cities and municipalities in one request. Readings are cached for 20 minutes.`));
          return;
        }
        table.replaceChildren(...[
          stamp ? h("p", { class: "feed-line" }, badge("model", "Model"), h("span", {}, stamp)) : null,
          h("ul", { class: "list" }, ...rows.sort((a, b) => (b.r?.temp ?? -99) - (a.r?.temp ?? -99)).map(({ p, r }) => {
            const wx = r ? describe(r.code, r.isDay) : null;
            const g = wx ? icon(wx.glyph) : icon("i-station"); g.setAttribute("viewBox", wx ? "0 0 32 32" : "0 0 24 24");
            return h("li", {}, h("button", { class: "list-item", type: "button", onclick: () => emitEvent("select-place", { place: p }) },
              g, h("span", { class: "li-main" }, h("span", { class: "li-title" }, p.name), h("span", { class: "li-sub" }, wx ? wx.label : "Not loaded")),
              h("span", { class: "li-val" }, r ? temp(r.temp) : "—", r ? h("small", {}, `${num(r.wind)} km/h ${compass(r.windDir)}`) : null)));
          }))].filter(Boolean));
      };
      renderRows();
      const doLoad = () => {
        loadBtn.disabled = true; loadBtn.textContent = "Loading…";
        table.prepend(skeleton(2));
        loadProvinceReadings(prov.id).then((res) => {
          if (currentDossier() !== "prov:" + prov.id) return;
          loadBtn.replaceChildren(icon("i-refresh"), "Readings loaded");
          renderRows(`${res.stale ? "Saved copy · " : ""}fetched ${dateTimePHT(res.fetchedAt)}`);
        }).catch((err) => {
          loadBtn.disabled = false; loadBtn.replaceChildren(icon("i-refresh"), "Retry");
          table.replaceChildren(stateBox("Readings unavailable", `Open-Meteo could not be reached (${err.message}).`, { error: true }));
        });
      };
      loadBtn.addEventListener("click", doLoad);
      if (loadReadings) doLoad();
    },
  });
}

