/* Map setup: basemaps, panes, graticule, coordinate readout and view helpers. */
import { CONFIG } from "./config.js";
import { coord } from "./core/format.js";
import { prefs } from "./core/net.js";

export const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const isMobile = () => window.matchMedia("(max-width: 760px)").matches;

export const map = L.map("map", {
  center: CONFIG.map.center,
  zoom: CONFIG.map.zoom,
  minZoom: new URLSearchParams(location.search).get("tc") === "all" ? 2 : CONFIG.map.minZoom,
  maxZoom: CONFIG.map.maxZoom,
  // ?tc=all (debug: show cyclones in every basin) lifts the panning limits
  maxBounds: new URLSearchParams(location.search).get("tc") === "all" ? null : CONFIG.map.maxBounds,
  maxBoundsViscosity: 0.8,
  zoomControl: false,
  worldCopyJump: false,
  preferCanvas: false,
  zoomSnap: 0.5,
  wheelPxPerZoomLevel: 90,
});
export const ARCHIPELAGO = L.latLngBounds([4.6, 116.9], [21.1, 126.6]);
map.fitBounds(ARCHIPELAGO, { padding: [10, 10] });
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');

/* Panes: order matters for legibility (areas under lines under markers) */
const panes = [
  ["boundaries", 350], ["graticule", 360], ["radar", 370], ["areas", 380], ["tracks", 420],
];
panes.forEach(([name, z]) => { map.createPane(name).style.zIndex = z; });
map.getPane("graticule").style.pointerEvents = "none";
map.getPane("radar").style.pointerEvents = "none";

export const canvas = L.canvas({ pane: "boundaries", padding: 0.3 });

/* ---------- Basemaps ---------- */
let baseLayer = null;
let baseId = null;
export function setBasemap(id) {
  const def = CONFIG.basemaps[id] || CONFIG.basemaps.field;
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = L.tileLayer(def.url, {
    attribution: def.attribution, subdomains: def.subdomains || "abc", maxZoom: def.maxZoom, maxNativeZoom: def.maxZoom,
    detectRetina: false, crossOrigin: true,
  }).addTo(map);
  baseLayer.on("tileerror", onTileError);
  const el = map.getContainer();
  Object.keys(CONFIG.basemaps).forEach((k) => el.classList.toggle(`basemap-${k}`, k === id));
  baseId = id;
  prefs.set("basemap", id);
  map.fire("basemapchange", { id });
}
export const getBasemap = () => baseId;

let tileErrors = 0;
function onTileError() {
  tileErrors++;
  if (tileErrors === 6) map.fire("tileproblem");
}
map.on("zoomend moveend", () => { tileErrors = 0; });

/* ---------- Controls ---------- */
L.control.zoom({ position: "bottomright", zoomInTitle: "Zoom in", zoomOutTitle: "Zoom out" }).addTo(map);
L.control.scale({ position: "bottomright", imperial: false, maxWidth: 110 }).addTo(map);

function iconControl({ icon, title, onClick, position = "bottomright" }) {
  const C = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create("button", "map-ctrl leaflet-bar");
      b.type = "button"; b.title = title; b.setAttribute("aria-label", title);
      b.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${icon}"/></svg>`;
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, "click", (e) => { L.DomEvent.preventDefault(e); onClick(b); });
      return b;
    },
  });
  return new C({ position }).addTo(map);
}

iconControl({ icon: "i-grid", title: "Show the whole archipelago", onClick: () => resetView() });
iconControl({
  icon: "i-target", title: "Show my location",
  onClick: (btn) => {
    if (!navigator.geolocation) return map.fire("notice", { text: "Location isn't available in this browser." });
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        const ll = [pos.coords.latitude, pos.coords.longitude];
        showYouAreHere(ll, pos.coords.accuracy);
        flyTo(ll, 11);
      },
      (err) => {
        btn.disabled = false;
        map.fire("notice", { text: err.code === 1 ? "Location permission was declined." : "Couldn't determine your location." });
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  },
});

let hereLayer = null;
function showYouAreHere(ll, accuracy) {
  if (hereLayer) map.removeLayer(hereLayer);
  hereLayer = L.layerGroup([
    L.circle(ll, { radius: Math.min(accuracy, 5000), color: "#2f6d9c", weight: 1, fillOpacity: 0.08, interactive: false }),
    L.circleMarker(ll, { radius: 6, color: "#f3efe5", weight: 2, fillColor: "#2f6d9c", fillOpacity: 1 })
      .bindTooltip("You are here (approximate)", { className: "annot", direction: "top", offset: [0, -6] }),
  ]).addTo(map);
}

/* ---------- Graticule (1° grid) ---------- */
export const graticule = L.layerGroup();
(function buildGraticule() {
  const style = { pane: "graticule", color: "#4d5d57", weight: 0.6, opacity: 0.28, dashArray: "1 5", interactive: false };
  for (let lat = 0; lat <= 26; lat += 1) graticule.addLayer(L.polyline([[lat, 108], [lat, 142]], { ...style, opacity: lat % 5 === 0 ? 0.42 : 0.22, dashArray: lat % 5 === 0 ? null : style.dashArray }));
  for (let lon = 108; lon <= 142; lon += 1) graticule.addLayer(L.polyline([[0, lon], [26, lon]], { ...style, opacity: lon % 5 === 0 ? 0.42 : 0.22, dashArray: lon % 5 === 0 ? null : style.dashArray }));
})();

/* ---------- Coordinate readout ---------- */
const readout = document.getElementById("readout");
const centerText = () => { const c = map.getCenter(); return `${coord(c.lat, c.lng)}  ·  z${map.getZoom()}`; };
readout.textContent = centerText();
let raf = 0;
map.on("mousemove", (e) => {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => { readout.textContent = `${coord(e.latlng.lat, e.latlng.lng)}  ·  z${map.getZoom()}`; });
});
map.on("mouseout moveend", () => { readout.textContent = centerText(); });

/* ---------- View helpers ---------- */
/** Padding so content isn't hidden under open sheets */
export function viewPadding() {
  if (isMobile()) {
    const sheet = document.querySelector(".sheet:not([hidden])");
    return { paddingTopLeft: [20, 20], paddingBottomRight: [20, sheet ? sheet.offsetHeight + 10 : 20] };
  }
  const left = document.body.classList.contains("drawer-open") ? 370 : 20;
  const right = document.body.classList.contains("dossier-open") ? 410 : 20;
  return { paddingTopLeft: [left, 20], paddingBottomRight: [right, 20] };
}

export function flyTo(latlng, zoom = map.getZoom()) {
  const target = L.latLng(latlng);
  const z = Math.max(zoom, map.getZoom() > zoom + 2 ? map.getZoom() : zoom);
  // Offset the centre so the point sits in the visible part of the map
  const pad = viewPadding();
  const size = map.getSize();
  const visibleCenter = L.point(
    (pad.paddingTopLeft[0] + size.x - pad.paddingBottomRight[0]) / 2,
    (pad.paddingTopLeft[1] + size.y - pad.paddingBottomRight[1]) / 2,
  );
  const offset = size.divideBy(2).subtract(visibleCenter);
  const projected = map.project(target, z).add(offset);
  const center = map.unproject(projected, z);
  if (reducedMotion) map.setView(center, z);
  else map.flyTo(center, z, { duration: 0.8 });
}

export function fitBounds(bounds, maxZoom = 11) {
  const opts = { ...viewPadding(), maxZoom };
  if (reducedMotion) map.fitBounds(bounds, opts);
  else map.flyToBounds(bounds, { ...opts, duration: 0.8 });
}

export function resetView() {
  fitBounds(ARCHIPELAGO, 7);
}
