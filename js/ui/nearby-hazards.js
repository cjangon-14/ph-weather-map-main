/**
 * "What's near <town>": earthquakes, volcanoes and storms around one place.
 * It asks each source itself, so the map's layers and filters never hide anything here.
 * A source that can't be reached is reported as unknown, never as "nothing nearby".
 */
import { CONFIG } from "../config.js";
import { ago, compass, dateTimePHT, num } from "../core/format.js";
import { NEARBY, nearbyQuakes, nearbyStorms, nearbyVolcanoes } from "../core/nearby.js";
import { emitEvent } from "../core/store.js";
import { getQuakesNear, showQuake } from "../layers/earthquakes.js";
import { activity, getVolcanoes, refreshActivity } from "../layers/volcanoes.js";
import { getStorms, showStorm } from "../layers/cyclones.js";
import { externalLink, h, icon, section } from "./panels.js";

const km = (v) => `${Math.round(v).toLocaleString("en")} km`;
const away = (x) => `${km(x.km)} ${compass(x.deg)}`;
const savedCopy = (res) => (res.stale ? `Source unreachable. Saved copy from ${ago(res.fetchedAt)}.` : null);

const row = ({ glyph, title, sub, value, small, onclick }) => h("li", {}, h("button", { class: "list-item", type: "button", onclick },
  icon(glyph), h("span", { class: "li-main" }, h("span", { class: "li-title" }, title), h("span", { class: "li-sub" }, sub)),
  h("span", { class: "li-val" }, value, small ? h("small", {}, small) : null)));
const line = (glyph, title, sub) => h("li", {}, h("div", { class: "list-item near-quiet" },
  icon(glyph), h("span", { class: "li-main" }, h("span", { class: "li-title" }, title), sub ? h("span", { class: "li-sub" }, sub) : null)));
const unknown = (glyph, what, source) => line(glyph, `Couldn’t check ${what}`, `${source} didn’t respond. There may still be some nearby.`);

export function renderNearby(el, place, isAlive) {
  const group = (label, glyph) => {
    const list = h("ul", { class: "list", "aria-label": label, "aria-busy": "true" }, line(glyph, `Checking ${label.toLowerCase()}…`));
    return { list, show: (...items) => { if (!isAlive()) return; list.replaceChildren(...items.filter(Boolean)); list.removeAttribute("aria-busy"); } };
  };
  const quakes = group("Earthquakes", "i-quake"), volcanoes = group("Volcanoes", "i-volcano"), storms = group("Storms", "i-cyclone");

  el.replaceChildren(section(`What’s near ${place.name}`, `Past ${NEARBY.quakeDays} days`,
    quakes.list, volcanoes.list, storms.list,
    h("p", { class: "fine" }, "Distances are from the middle of the town. This lists reported events and is not a safety check: small or very recent ones may be missing. For warnings, follow the official sources."),
    h("div", { class: "link-row" },
      externalLink(CONFIG.official.phivolcsQuakes, "PHIVOLCS"), externalLink(CONFIG.official.pagasaHome, "PAGASA"), externalLink(CONFIG.official.ndrrmc, "NDRRMC"))));

  getQuakesNear(place.lat, place.lon, NEARBY.quakeDays, NEARBY.bigQuakeKm).then((res) => {
    const found = nearbyQuakes(place, res.quakes);
    const more = found.length - 3;
    quakes.show(
      ...found.slice(0, 3).map((x) => row({
        glyph: "i-quake", title: `M${num(x.quake.mag, 1)} earthquake`,
        sub: `${ago(x.quake.time)} · ${num(x.quake.depth)} km deep`, value: away(x), onclick: () => showQuake(x.quake, { fly: true }),
      })),
      found.length ? null : line("i-quake", `No earthquakes listed within ${km(NEARBY.quakeKm)}`, "M2.5 and up, from USGS"),
      more > 0 ? line("i-quake", `${more} more nearby`, "The three strongest are listed above") : null,
      savedCopy(res) && line("i-offline", savedCopy(res)),
    );
  }).catch(() => quakes.show(unknown("i-quake", "earthquakes", "USGS")));

  // Distances are ready at once; the activity feed can take several seconds, so it fills in after.
  const showVolcanoes = (all, status) => {
    const { near, nearest } = nearbyVolcanoes(place, all);
    const report = (v) => (activity(v) ? "Open activity report" : status === "checking" ? "Checking for activity…" : status === "error" ? "Activity unknown, source unreachable" : "No open activity report");
    // Active volcanoes first, so one is never pushed off the list by a nearer quiet one
    const listed = [...near].sort((a, b) => !!activity(b.volcano) - !!activity(a.volcano) || a.km - b.km).slice(0, 3);
    const zone = (v) => CONFIG.volcanoes.permanentDangerZoneKm[v.number];
    volcanoes.show(
      ...listed.map((x) => row({
        glyph: "i-volcano", title: `${x.volcano.name} volcano`, sub: report(x.volcano), value: away(x),
        small: zone(x.volcano) && x.km <= 30 ? `${zone(x.volcano)} km danger zone` : null,
        onclick: () => emitEvent("select-volcano", { volcano: x.volcano }),
      })),
      near.length ? null : line("i-volcano", `No volcano within ${km(NEARBY.volcanoKm)}`, nearest ? `Nearest is ${nearest.volcano.name}, ${away(nearest)}` : null),
      near.length && status?.stale ? line("i-offline", savedCopy(status)) : null,
    );
  };
  getVolcanoes().then((all) => {
    showVolcanoes(all, "checking");
    return refreshActivity().then((res) => showVolcanoes(all, res), () => showVolcanoes(all, "error"));
  }).catch(() => volcanoes.show(unknown("i-volcano", "volcanoes", "The volcano list")));

  getStorms().then((res) => {
    const found = nearbyStorms(place, res.storms);
    storms.show(
      ...found.map((x) => row({
        glyph: "i-cyclone", title: x.storm.name || x.storm.fullName || "Tropical cyclone",
        sub: !x.approach ? "No forecast track available" : x.approach.km < x.km - 25
          ? `Forecast to pass about ${km(x.approach.km)} away${x.approach.time ? `, ${dateTimePHT(x.approach.time)}` : ""}`
          : "Not forecast to come closer",
        value: away(x), small: "latest", onclick: () => showStorm(x.storm, { fly: true }),
      })),
      found.length ? null : line("i-cyclone", `No active storm listed within ${km(NEARBY.stormKm)}`, "Tropical cyclones, from GDACS"),
      savedCopy(res) && line("i-offline", savedCopy(res)),
    );
  }).catch(() => storms.show(unknown("i-cyclone", "storms", "GDACS")));
}
