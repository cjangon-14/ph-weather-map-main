/* What is near a town: distances, directions and which events are worth listing. No DOM, no network. */
import { distanceKm, normalize } from "./format.js";

export const NEARBY = {
  quakeKm: 300,        // any M2.5+ earthquake this close
  bigQuakeKm: 600,     // M6+ is listed from further away
  bigQuakeMag: 6,
  quakeDays: 7,
  volcanoKm: 100,
  stormKm: 1500,       // where the storm is now
  stormTrackKm: 500,   // or how close its forecast track comes
};

/** Compass bearing in degrees from one point to another */
export function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, dLon = (lon2 - lon1) * r;
  const y = Math.sin(dLon) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos(dLon);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const from = (place, lat, lon) => ({ km: distanceKm(place.lat, place.lon, lat, lon), deg: bearing(place.lat, place.lon, lat, lon) });

/** Earthquakes to list for a place, strongest first, then nearest */
export function nearbyQuakes(place, quakes) {
  return quakes
    .map((quake) => ({ quake, ...from(place, quake.lat, quake.lon) }))
    .filter(({ quake, km }) => km <= NEARBY.quakeKm || (quake.mag >= NEARBY.bigQuakeMag && km <= NEARBY.bigQuakeKm))
    .sort((a, b) => b.quake.mag - a.quake.mag || a.km - b.km);
}

/** { near: volcanoes in range, nearest: the closest one at any distance } */
export function nearbyVolcanoes(place, volcanoes) {
  const all = volcanoes.map((volcano) => ({ volcano, ...from(place, volcano.lat, volcano.lon) })).sort((a, b) => a.km - b.km);
  return { near: all.filter((v) => v.km <= NEARBY.volcanoKm), nearest: all[0] || null };
}

/** Closest the forecast track comes to a place, following the line between forecast positions */
export function closestApproach(place, storm) {
  const track = [storm.current, ...storm.points.filter((p) => p.forecast)];
  if (track.length < 2) return null;
  let best = null;
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1], b = track[i];
    for (let step = 0; step <= 20; step++) {
      const t = step / 20;
      const km = distanceKm(place.lat, place.lon, a.at[0] + (b.at[0] - a.at[0]) * t, a.at[1] + (b.at[1] - a.at[1]) * t);
      if (best && km >= best.km) continue;
      best = { km, time: a.time && b.time ? new Date(a.time.getTime() + (b.time - a.time) * t) : null };
    }
  }
  return best;
}

/** Storms to list for a place, nearest first. Storms without a recent advisory are left out. */
export function nearbyStorms(place, storms) {
  return storms
    .filter((s) => !s.dormant)
    .map((storm) => ({ storm, ...from(place, storm.current.at[0], storm.current.at[1]), approach: closestApproach(place, storm) }))
    .filter(({ km, approach }) => km <= NEARBY.stormKm || (approach && approach.km <= NEARBY.stormTrackKm))
    .sort((a, b) => a.km - b.km);
}

/* ---------- Links to a town: #place=baguio-city,benguet ---------- */
const slug = (s) => normalize(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const placeSlug = (place) => `${slug(place.name)},${slug(place.provinceId)}`;
export const findBySlug = (places, value) => places.find((p) => placeSlug(p) === String(value).toLowerCase()) || null;
