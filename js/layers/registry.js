/* Single list of map layers: drives the Layers panel, legend, feed bar and persisted state. */
import { prefs } from "../core/net.js";
import { emitEvent } from "../core/store.js";
import { map, graticule } from "../map.js";
import { setWeather, weatherLegend } from "./weather.js";
import { setRadar, radarLegend } from "./radar.js";
import { setEarthquakes, quakeLegend } from "./earthquakes.js";
import { setVolcanoes, volcanoLegend } from "./volcanoes.js";
import { setTsunami, tsunamiLegend } from "./tsunami.js";
import { setCyclones, cycloneLegend } from "./cyclones.js";
import { setFloods, floodLegend } from "./floods.js";
import { setBoundaries, setMunicipalBoundaries } from "./boundaries.js";

export const GROUPS = [
  { id: "atmosphere", label: "Atmosphere" },
  { id: "earth", label: "Earth" },
  { id: "water", label: "Storms & water" },
  { id: "geography", label: "Geography" },
];

export const LAYERS = [
  { id: "weather", group: "atmosphere", name: "Weather plots", icon: "i-weather", feed: "weather", defaultOn: true, set: setWeather, legend: weatherLegend,
    desc: "Modelled current conditions — one reference point per province; load any province for all its towns." },
  { id: "radar", group: "atmosphere", name: "Precipitation radar", icon: "i-radar", feed: "radar", defaultOn: false, set: setRadar, legend: radarLegend,
    desc: "Latest radar composite. Partial coverage over the Philippines." },
  { id: "earthquakes", group: "earth", name: "Earthquakes", icon: "i-quake", feed: "earthquakes", defaultOn: true, set: setEarthquakes, legend: quakeLegend,
    desc: "USGS-located events in the Philippine region.", filters: true },
  { id: "volcanoes", group: "earth", name: "Volcanoes", icon: "i-volcano", feed: "volcanoes", defaultOn: true, set: setVolcanoes, legend: volcanoLegend,
    desc: "23 Holocene volcanoes; marked when activity reports are open." },
  { id: "tsunami", group: "earth", name: "Tsunami flags", icon: "i-wave", feed: "tsunami", defaultOn: false, set: setTsunami, legend: tsunamiLegend,
    desc: "Large quakes USGS flags as oceanic — information, not warnings." },
  { id: "cyclones", group: "water", name: "Tropical cyclones", icon: "i-cyclone", feed: "cyclones", defaultOn: true, set: setCyclones, legend: cycloneLegend,
    desc: "Active storms with observed and forecast tracks, and the PAR boundary." },
  { id: "floods", group: "water", name: "Flood events", icon: "i-flood", feed: "floods", defaultOn: false, set: setFloods, legend: floodLegend,
    desc: "Significant current flood events (GDACS). Not local advisories." },
  { id: "boundaries", group: "geography", name: "Province boundaries", icon: "i-boundary", feed: "boundaries", defaultOn: true, set: setBoundaries,
    desc: "81 provinces. Click a province for its details and readings." },
  { id: "municipal", group: "geography", name: "Municipal boundaries", icon: "i-boundary", defaultOn: false, set: setMunicipalBoundaries,
    desc: "City and municipality outlines, shown from zoom 9." },
  { id: "graticule", group: "geography", name: "Coordinate grid", icon: "i-grid", defaultOn: true,
    set: (on) => (on ? graticule.addTo(map) : map.removeLayer(graticule)), desc: "1° latitude/longitude grid." },
];

const state = prefs.get("layers.v1", {});
export const isOn = (id) => state[id] ?? LAYERS.find((l) => l.id === id)?.defaultOn ?? false;

export function setLayer(id, on) {
  const layer = LAYERS.find((l) => l.id === id);
  if (!layer) return;
  state[id] = on;
  prefs.set("layers.v1", state);
  layer.set(on);
  emitEvent("layers-changed", { id, on });
}

export function initLayers() {
  LAYERS.forEach((l) => { if (isOn(l.id)) l.set(true); });
}
