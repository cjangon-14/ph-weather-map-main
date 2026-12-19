/* Geographic reference data: 1,628 cities/municipalities and 81 provinces (GADM 4.1 derived). */
import { CONFIG } from "../config.js";
import { fetchData } from "../core/net.js";
import { normalize } from "../core/format.js";

let loaded = null;
export const places = [];          // { id, name, province (display), provinceId, region, type, lat, lon, ref, aliases }
export const provinces = [];       // { id, name, region, bbox, ref, count }
export const provinceById = new Map();
export const placeById = new Map();

export function loadPlaces() {
  if (loaded) return loaded;
  loaded = fetchData(CONFIG.data.places, { ttl: Infinity }).then(({ data }) => {
    data.provinces.forEach((p) => {
      const prov = { ...p, count: 0 };
      provinces.push(prov);
      provinceById.set(p.id, prov);
    });
    data.places.forEach((r) => {
      const prov = provinceById.get(r.p);
      const place = {
        id: `pl:${r.c || r.p + ":" + r.n}`,
        kind: "place",
        name: r.n,
        provinceId: r.p,
        province: prov?.name || r.p,
        region: prov?.region || "",
        type: r.t === "C" ? "City" : "Municipality",
        lat: r.la, lon: r.lo,
        ref: !!r.r,
        aliases: r.a || [],
      };
      prov && prov.count++;
      places.push(place);
      placeById.set(place.id, place);
    });
    return { places, provinces };
  });
  return loaded;
}

export const placesInProvince = (provinceId) => places.filter((p) => p.provinceId === provinceId);
export const referencePlaces = () => places.filter((p) => p.ref);

/** Province → bounds for Leaflet */
export const provinceBounds = (prov) => L.latLngBounds([prov.bbox[1], prov.bbox[0]], [prov.bbox[3], prov.bbox[2]]);

/* ---------- Search ---------- */
let index = null;
/** extra entries (e.g. volcanoes) registered by other modules */
const extra = [];
export function addSearchEntries(entries) { extra.push(...entries); index = null; }

function buildIndex() {
  const strip = (s) => normalize(s).replace(/\bcity of\b|\bcity\b/g, "").replace(/\s+/g, " ").trim();
  index = [
    ...provinces.map((p) => ({ kind: "province", item: p, keys: [normalize(p.name), normalize(p.id)], label: p.name, weight: 3 })),
    ...places.map((p) => ({ kind: "place", item: p, keys: [normalize(p.name), strip(p.name), ...p.aliases.map(normalize)], label: p.name, weight: p.type === "City" ? 1.5 : 1 })),
    ...extra,
  ];
}

/** Ranked search: exact > prefix > word-prefix > substring. Returns up to `limit` results. */
export function search(query, limit = 8) {
  if (!index) buildIndex();
  const q = normalize(query).replace(/\s+/g, " ");
  if (!q) return [];
  const scored = [];
  for (const e of index) {
    let best = 0;
    for (const k of e.keys) {
      if (!k) continue;
      let s = 0;
      if (k === q) s = 100;
      else if (k.startsWith(q)) s = 70;
      else if (k.split(/[\s\-(]/).some((w) => w.startsWith(q))) s = 50;
      else if (q.length >= 3 && k.includes(q)) s = 25;
      if (s > best) best = s;
    }
    if (best) scored.push({ ...e, score: best + e.weight });
  }
  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return scored.slice(0, limit);
}
