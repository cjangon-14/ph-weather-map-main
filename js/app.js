/* RescuePH — application bootstrap. */
import { prefs } from "./core/net.js";
import { onEvent, getFeed } from "./core/store.js";
import { map, setBasemap } from "./map.js";
import { loadPlaces, places } from "./data/places.js";
import { findBySlug } from "./core/nearby.js";
import { initLayers, setLayer, isOn } from "./layers/registry.js";
import { showPlace, showProvince } from "./ui/place-dossier.js";
import { showVolcano, ensureVolcanoes } from "./layers/volcanoes.js";
import { storms } from "./layers/cyclones.js";
import { quakes } from "./layers/earthquakes.js";
import { toast, openPanel, closeDossier } from "./ui/panels.js";
import "./ui/search.js";
import "./ui/drawer-panels.js";
import "./ui/archive-panel.js";
import "./ui/status.js";

setBasemap(prefs.get("basemap", "field"));

/* Selection events from markers, search, lists */
onEvent("select-place", ({ place, fly }) => showPlace(place, { fly: fly ?? true }));
onEvent("select-province", ({ province, loadReadings }) => showProvince(province, { loadReadings: !!loadReadings }));
onEvent("select-volcano", ({ volcano }) => {
  if (!isOn("volcanoes")) setLayer("volcanoes", true);
  showVolcano(volcano, { fly: true });
});

map.on("notice", (e) => toast(e.text));
map.on("tileproblem", () => toast(navigator.onLine ? "Some map tiles failed to load — the tile server may be busy." : "Offline — only previously viewed map tiles are available."));
// tapping empty map closes the dossier on small screens
map.on("click", () => { if (window.matchMedia("(max-width: 760px)").matches) closeDossier(); });

/* Hazard badge on the rail: active western-Pacific storms + M5+ earthquakes in the last 24 h */
const badgeEl = document.getElementById("hazard-badge");
function syncBadge() {
  const strong = quakes.filter((q) => q.mag >= 5 && Date.now() - q.time < 864e5).length;
  const n = storms.filter((s) => !s.dormant).length + strong;
  badgeEl.hidden = !n;
  badgeEl.textContent = n;
  badgeEl.parentElement.setAttribute("aria-label", n ? `Hazards, ${n} notable` : "Hazards");
}
onEvent("hazards-updated", syncBadge);

/* Links: #place=baguio-city,benguet or #panel=hazards */
function openLink() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("panel")) openPanel(hash.get("panel"));
  if (!hash.has("place")) return;
  const place = findBySlug(places, hash.get("place"));
  if (place) showPlace(place);
  else toast("That link doesn't match a town. Try searching for it.");
}

/* Start */
loadPlaces().then(() => {
  initLayers();
  ensureVolcanoes();
  openLink();
  window.addEventListener("hashchange", openLink);
}).catch((err) => {
  console.error(err);
  toast("The place index failed to load. Search is unavailable.");
  initLayers();
});

/* Service worker for offline shell + data files */
// (skipped on localhost during development unless ?sw=1, so edits aren't masked by the cache)
const devHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if ("serviceWorker" in navigator && location.protocol.startsWith("http") && (!devHost || new URLSearchParams(location.search).has("sw"))) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

// expose for debugging in the console only
window.RescuePH = { map, getFeed };
