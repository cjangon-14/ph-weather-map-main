/* Weather data access: Open-Meteo (default, keyless) + optional OpenWeatherMap cross-check. */
import { CONFIG } from "../config.js";
import { fetchData, prefs } from "../core/net.js";

const W = CONFIG.weather;

/* WMO weather interpretation codes (used by Open-Meteo) */
const WMO = {
  0: ["Clear sky", "clear"], 1: ["Mainly clear", "clear"], 2: ["Partly cloudy", "partly"], 3: ["Overcast", "overcast"],
  45: ["Fog", "fog"], 48: ["Depositing rime fog", "fog"],
  51: ["Light drizzle", "drizzle"], 53: ["Drizzle", "drizzle"], 55: ["Dense drizzle", "drizzle"],
  56: ["Freezing drizzle", "drizzle"], 57: ["Dense freezing drizzle", "drizzle"],
  61: ["Light rain", "rain"], 63: ["Rain", "rain"], 65: ["Heavy rain", "heavy-rain"],
  66: ["Freezing rain", "rain"], 67: ["Heavy freezing rain", "heavy-rain"],
  71: ["Light snow", "snow"], 73: ["Snow", "snow"], 75: ["Heavy snow", "snow"], 77: ["Snow grains", "snow"],
  80: ["Light showers", "showers"], 81: ["Rain showers", "showers"], 82: ["Violent rain showers", "heavy-rain"],
  85: ["Snow showers", "snow"], 86: ["Heavy snow showers", "snow"],
  95: ["Thunderstorm", "thunder"], 96: ["Thunderstorm with hail", "thunder"], 99: ["Severe thunderstorm with hail", "thunder"],
};
export function describe(code, isDay = true) {
  const [label, group] = WMO[code] || ["Unknown", "cloudy"];
  let glyph = "w-" + group;
  if (group === "clear") glyph = isDay ? "w-clear-day" : "w-clear-night";
  if (group === "partly") glyph = isDay ? "w-partly-day" : "w-partly-night";
  if (group === "overcast") glyph = code === 3 ? "w-overcast" : "w-cloudy";
  return { label, group, glyph };
}

const CURRENT_VARS = "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,precipitation,is_day";

const round = (n) => Math.round(n * 1000) / 1000;

/**
 * Bulk current conditions for many points in as few requests as possible.
 * points: [{ id, lat, lon }] → { readings: Map(id → reading), fetchedAt, stale, cached }
 */
export async function getCurrentBulk(points) {
  const readings = new Map();
  let fetchedAt = Date.now(), stale = false, cached = true, error = null;
  for (let i = 0; i < points.length; i += W.maxLocationsPerRequest) {
    const chunk = points.slice(i, i + W.maxLocationsPerRequest);
    const lat = chunk.map((p) => round(p.lat)).join(",");
    const lon = chunk.map((p) => round(p.lon)).join(",");
    const url = `${W.forecastUrl}?latitude=${lat}&longitude=${lon}&current=${CURRENT_VARS}&timezone=${encodeURIComponent(CONFIG.timeZone)}&wind_speed_unit=kmh`;
    const key = "om-current:" + chunk.map((p) => p.id).join("|");
    const res = await fetchData(url, { key: hashKey(key), ttl: W.cacheTtl, persist: true });
    const list = Array.isArray(res.data) ? res.data : [res.data];
    list.forEach((d, j) => readings.set(chunk[j].id, toReading(d)));
    fetchedAt = Math.min(fetchedAt, res.fetchedAt);
    stale ||= res.stale; cached &&= res.cached; error ||= res.error;
  }
  return { readings, fetchedAt, stale, cached, error };
}

function toReading(d) {
  const c = d.current || {};
  return {
    time: c.time ? parseLocal(c.time) : null,
    temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m,
    code: c.weather_code, cloud: c.cloud_cover, wind: c.wind_speed_10m, windDir: c.wind_direction_10m,
    gust: c.wind_gusts_10m, pressure: c.pressure_msl, precip: c.precipitation, isDay: c.is_day === 1,
    elevation: d.elevation,
  };
}

/** Open-Meteo returns local ISO strings without offset when timezone is set; Manila is fixed UTC+8. */
export const parseLocal = (s) => new Date(s.length === 10 ? s + "T00:00:00+08:00" : s + ":00+08:00");

/** Detailed view for one place: current + today's visibility + 3-day outlook + sun times. */
export async function getDetail(lat, lon) {
  const url = `${W.forecastUrl}?latitude=${round(lat)}&longitude=${round(lon)}&current=${CURRENT_VARS}` +
    `&hourly=visibility,precipitation_probability,precipitation&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset` +
    `&past_days=1&forecast_days=4&timezone=${encodeURIComponent(CONFIG.timeZone)}&wind_speed_unit=kmh`;
  const res = await fetchData(url, { key: `om-detail:${round(lat)},${round(lon)}`, ttl: W.cacheTtl, persist: true });
  const d = res.data;
  const current = toReading(d);
  // visibility for the current hour; rain in the past 24 h and next 24 h
  const hours = (d.hourly?.time || []).map(parseLocal);
  const nowIdx = hours.findIndex((t) => current.time && t > current.time) - 1;
  const idx = nowIdx >= 0 ? nowIdx : Math.max(0, hours.length - 1);
  const vis = d.hourly?.visibility?.[idx];
  const sum = (arr, a, b) => (arr || []).slice(Math.max(0, a), Math.max(0, b)).reduce((s, v) => s + (v || 0), 0);
  const precipPast24 = sum(d.hourly?.precipitation, idx - 23, idx + 1);
  const precipNext24 = sum(d.hourly?.precipitation, idx + 1, idx + 25);
  const daily = (d.daily?.time || []).map((t, i) => ({
    date: parseLocal(t), code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i],
    precip: d.daily.precipitation_sum[i], pop: d.daily.precipitation_probability_max[i], wind: d.daily.wind_speed_10m_max[i],
    sunrise: d.daily.sunrise[i] ? parseLocal(d.daily.sunrise[i]) : null, sunset: d.daily.sunset[i] ? parseLocal(d.daily.sunset[i]) : null,
  }));
  const todayKey = current.time ? current.time.toDateString() : new Date().toDateString();
  const today = daily.find((x) => x.date.toDateString() === todayKey) || daily[1] || daily[0];
  const outlook = daily.filter((x) => x.date >= (today?.date || 0)).slice(0, 4);
  return { current, visibility: vis, precipPast24, precipNext24, today, outlook, fetchedAt: res.fetchedAt, stale: res.stale, cached: res.cached, error: res.error, gridLat: d.latitude, gridLon: d.longitude };
}

/** Daily history from the ERA5 archive. days: 30 | 90 | 365 */
export async function getHistory(lat, lon, days) {
  const end = new Date(Date.now() - W.archiveLagDays * 864e5);
  const start = new Date(end.getTime() - (days - 1) * 864e5);
  const iso = (d) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  const url = `${W.archiveUrl}?latitude=${round(lat)}&longitude=${round(lon)}&start_date=${iso(start)}&end_date=${iso(end)}` +
    `&daily=temperature_2m_max,temperature_2m_min,temperature_2m_mean,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max&timezone=${encodeURIComponent(CONFIG.timeZone)}&wind_speed_unit=kmh`;
  const res = await fetchData(url, { key: `om-hist:${round(lat)},${round(lon)}:${days}:${iso(end)}`, ttl: W.historyTtl, persist: days <= 90, timeout: 20000 });
  const d = res.data.daily;
  return {
    start: iso(start), end: iso(end), fetchedAt: res.fetchedAt, stale: res.stale,
    rows: d.time.map((t, i) => ({
      date: parseLocal(t), tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], tmean: d.temperature_2m_mean[i],
      rh: d.relative_humidity_2m_mean[i], precip: d.precipitation_sum[i], wind: d.wind_speed_10m_max[i],
    })),
  };
}

/* ---------- Optional OpenWeatherMap cross-check (user-supplied key, stored only in this browser) ---------- */
export const owmKey = () => prefs.get(W.openWeatherMapKeyStorage, "");
export const setOwmKey = (k) => (k ? prefs.set(W.openWeatherMapKeyStorage, k.trim()) : prefs.remove(W.openWeatherMapKeyStorage));

export async function getOwm(lat, lon) {
  const key = owmKey();
  if (!key) return null;
  const url = `${W.openWeatherMapUrl}?lat=${round(lat)}&lon=${round(lon)}&units=metric&appid=${encodeURIComponent(key)}`;
  const res = await fetchData(url, { key: `owm:${round(lat)},${round(lon)}`, ttl: W.cacheTtl });
  const d = res.data;
  return {
    station: d.name, temp: d.main?.temp, feels: d.main?.feels_like, humidity: d.main?.humidity, pressure: d.main?.pressure,
    wind: d.wind?.speed != null ? d.wind.speed * 3.6 : null, windDir: d.wind?.deg, visibility: d.visibility,
    desc: d.weather?.[0]?.description, time: d.dt ? new Date(d.dt * 1000) : null, fetchedAt: res.fetchedAt,
  };
}

function hashKey(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return "k" + (h >>> 0).toString(36) + ":" + s.length;
}
