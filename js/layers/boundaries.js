/* Province outlines (always light) + municipal outlines (from zoom 9) — GADM 4.1 derived. */
import { CONFIG } from "../config.js";
import { fetchData } from "../core/net.js";
import { registerFeed, updateFeed, emitEvent } from "../core/store.js";
import { map, canvas, getBasemap } from "../map.js";
import { provinceById } from "../data/places.js";

registerFeed("boundaries", {
  label: "Boundaries", source: "GADM 4.1", kind: "static",
  description: "Province and municipal outlines (GADM 4.1, simplified). Administrative changes after the GADM release — e.g. Davao de Oro's renaming or Maguindanao's 2022 split — are not reflected in the geometry.",
  url: "https://gadm.org/",
});

const MUNI_MIN_ZOOM = 9;
let provinceLayer = null;
let muniLayer = null;
let muniWanted = false;
let enabled = false;
let highlighted = null;

const night = () => getBasemap() === "night";
const provStyle = () => ({ renderer: canvas, color: night() ? "#c9d3c9" : "#2b3a33", weight: 1, opacity: night() ? 0.45 : 0.55, fill: true, fillOpacity: 0, interactive: true });
const muniStyle = () => ({ renderer: canvas, color: night() ? "#c9d3c9" : "#2b3a33", weight: 0.6, opacity: 0.3, dashArray: "2 3", fill: false, interactive: false });
const highlightStyle = { color: "#4f6b2c", weight: 2.5, opacity: 0.95, fillColor: "#a9c97c", fillOpacity: 0.1 };

async function ensureProvinces() {
  if (provinceLayer) return provinceLayer;
  updateFeed("boundaries", { state: "loading" });
  const res = await fetchData(CONFIG.data.provinces, { ttl: Infinity });
  provinceLayer = L.geoJSON(res.data, {
    style: provStyle,
    onEachFeature(f, layer) {
      layer.on("mouseover", () => { if (layer !== highlighted) layer.setStyle({ weight: 2, opacity: 0.8 }); });
      layer.on("mouseout", () => { if (layer !== highlighted) layer.setStyle(provStyle()); });
      layer.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        const prov = provinceById.get(f.properties.id);
        if (prov) emitEvent("select-province", { province: prov, latlng: e.latlng });
      });
    },
  });
  updateFeed("boundaries", { state: "ok", updatedAt: Date.now(), count: res.data.features.length, message: "81 provinces" });
  return provinceLayer;
}

async function ensureMunicipalities() {
  if (muniLayer) return muniLayer;
  const res = await fetchData(CONFIG.data.municipalities, { ttl: Infinity });
  muniLayer = L.geoJSON(res.data, { style: muniStyle });
  return muniLayer;
}

function syncMunicipal() {
  const show = enabled && muniWanted && map.getZoom() >= MUNI_MIN_ZOOM;
  if (show) ensureMunicipalities().then((l) => { if (enabled && muniWanted && map.getZoom() >= MUNI_MIN_ZOOM && !map.hasLayer(l)) l.addTo(map); }).catch(() => {});
  else if (muniLayer && map.hasLayer(muniLayer)) map.removeLayer(muniLayer);
}
map.on("zoomend", syncMunicipal);
map.on("basemapchange", () => {
  provinceLayer?.eachLayer((l) => { if (l !== highlighted) l.setStyle(provStyle()); });
  muniLayer?.setStyle(muniStyle());
});

export async function setBoundaries(on) {
  enabled = on;
  if (on) {
    try {
      const l = await ensureProvinces();
      if (enabled && !map.hasLayer(l)) l.addTo(map);
    } catch (e) {
      updateFeed("boundaries", { state: "error", message: "Boundary file failed to load" });
    }
  } else {
    if (provinceLayer) map.removeLayer(provinceLayer);
    updateFeed("boundaries", { state: "off" });
  }
  syncMunicipal();
}

export function setMunicipalBoundaries(on) { muniWanted = on; syncMunicipal(); }
export const municipalMinZoom = MUNI_MIN_ZOOM;

/** Highlight a province outline (loads geometry even when the layer is off). */
export async function highlightProvince(provinceId) {
  clearHighlight();
  if (!provinceId) return;
  try {
    const l = await ensureProvinces();
    l.eachLayer((layer) => {
      if (layer.feature.properties.id === provinceId) {
        highlighted = layer;
        layer.setStyle(highlightStyle);
        if (!map.hasLayer(l)) { highlighted._standalone = L.geoJSON(layer.feature, { style: { ...highlightStyle, renderer: canvas }, interactive: false }).addTo(map); }
        else layer.bringToFront();
      }
    });
  } catch { /* geometry unavailable — selection still works without the outline */ }
}
export function clearHighlight() {
  if (!highlighted) return;
  highlighted._standalone && map.removeLayer(highlighted._standalone);
  highlighted._standalone = null;
  highlighted.setStyle(provStyle());
  highlighted = null;
}
