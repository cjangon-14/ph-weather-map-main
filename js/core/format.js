/* Consistent presentation of times, coordinates and measurements. */
import { CONFIG } from "../config.js";

const TZ = CONFIG.timeZone;

const fmtTime = new Intl.DateTimeFormat("en-PH", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDate = new Intl.DateTimeFormat("en-PH", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const fmtDayShort = new Intl.DateTimeFormat("en-PH", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const fmtUtc = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

const toDate = (t) => (t instanceof Date ? t : new Date(t));

/** "14:05 PHT" */
export const timePHT = (t) => `${fmtTime.format(toDate(t))} PHT`;
/** "20 Dec 2026, 14:05 PHT" */
export const dateTimePHT = (t) => `${fmtDate.format(toDate(t))}, ${timePHT(t)}`;
export const datePHT = (t) => fmtDate.format(toDate(t));
export const dayShort = (t) => fmtDayShort.format(toDate(t));
export const utc = (t) => `${fmtUtc.format(toDate(t))} UTC`;

/** "12 min ago", "3 h ago", "2 d ago" */
export function ago(t, now = Date.now()) {
  const s = Math.round((now - toDate(t).getTime()) / 1000);
  if (s < 0) return "in " + ago(now, now + (-s) * 1000).replace(" ago", "");
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Degrees + decimal minutes: 14°35.6′N 120°58.8′E */
export function coord(lat, lon, digits = 1) {
  const part = (v, pos, neg) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = ((a - d) * 60).toFixed(digits).padStart(digits + 3, "0");
    return `${d}°${m}′${v >= 0 ? pos : neg}`;
  };
  return `${part(lat, "N", "S")} ${part(lon, "E", "W")}`;
}
export const decimal = (lat, lon) => `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const compass = (deg) => (deg == null || isNaN(deg) ? "—" : COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16]);

export const num = (v, digits = 0) => (v == null || isNaN(v) ? "—" : Number(v).toFixed(digits));
export const temp = (v) => (v == null || isNaN(v) ? "—" : `${Math.round(v)}°`);

export function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Strip diacritics + lowercase for search */
export const normalize = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Haversine distance in km */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Ray-casting point-in-polygon, polygon as [[lat, lon], ...] */
export function insidePolygon(lat, lon, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
