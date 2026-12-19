#!/usr/bin/env node
// Collects Philippine hazard events into append-only yearly JSON files under data/history/.
// Run by .github/workflows/collect-history.yml; also runnable locally:
//   node tools/collect-history.mjs            (last 7 days)
//   node tools/collect-history.mjs --days 365 (backfill)
//   node tools/collect-history.mjs --from 2000 (backfill year by year, to stay under API limits)
// Each source is independent: one failing does not stop the others.
// Files are only rewritten when their content changes, so quiet runs make no commit.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "history");
const argDays = process.argv.indexOf("--days");
const DAYS = argDays > 0 ? Math.max(1, Number(process.argv[argDays + 1]) || 7) : 7;
const argFrom = process.argv.indexOf("--from");
const FROM = argFrom > 0 ? Number(process.argv[argFrom + 1]) : null;
const now = new Date();
const since = FROM ? new Date(Date.UTC(FROM, 0, 1)) : new Date(Date.now() - DAYS * 86400e3);
// Time windows to query: one per calendar year with --from, otherwise a single window.
const WINDOWS = FROM
  ? Array.from({ length: now.getUTCFullYear() - FROM + 1 }, (_, i) => [new Date(Date.UTC(FROM + i, 0, 1)), new Date(Math.min(Date.UTC(FROM + i + 1, 0, 1), now))])
  : [[since, now]];
const isoDay = (d) => d.toISOString().slice(0, 10);

// Same box the app uses for earthquakes (3–23N, 114–130E)
const BOX = { minLat: 3, maxLat: 23, minLon: 114, maxLon: 130 };
const inBox = (la, lo) => la >= BOX.minLat && la <= BOX.maxLat && lo >= BOX.minLon && lo <= BOX.maxLon;
const r4 = (n) => (n == null ? null : Math.round(n * 1e4) / 1e4);

async function getJSON(url) {
  const res = await fetch(url, { headers: { "User-Agent": "RescuePH-history-collector", Accept: "application/json" } });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
  const text = await res.text();
  return text.trim() ? JSON.parse(text) : null;
}

// ---- sources ---------------------------------------------------------------

async function usgsQuakes() {
  const features = [];
  for (const [start, end] of WINDOWS) {
    const q = new URLSearchParams({
      format: "geojson", starttime: start.toISOString(), endtime: end.toISOString(), minmagnitude: "2.5", orderby: "time",
      minlatitude: BOX.minLat, maxlatitude: BOX.maxLat, minlongitude: BOX.minLon, maxlongitude: BOX.maxLon,
    });
    const data = await getJSON(`https://earthquake.usgs.gov/fdsnws/event/1/query?${q}`);
    features.push(...(data?.features ?? []));
  }
  return features.map((f) => {
    const p = f.properties, [lo, la, d] = f.geometry.coordinates;
    return {
      id: f.id, t: new Date(p.time).toISOString(), m: p.mag, mt: p.magType, d: r4(d),
      la: r4(la), lo: r4(lo), place: p.place, tsunami: p.tsunami === 1 ? 1 : 0,
      status: p.status, sig: p.sig, url: p.url,
    };
  });
}

async function eonetEvents() {
  // EONET bbox order: minLon,maxLat,maxLon,minLat
  const q = new URLSearchParams({
    bbox: `${BOX.minLon},${BOX.maxLat},${BOX.maxLon},${BOX.minLat}`, status: "all", days: String(Math.ceil((now - since) / 86400e3)),
  });
  const data = await getJSON(`https://eonet.gsfc.nasa.gov/api/v3/events?${q}`);
  return (data?.events ?? []).map((e) => {
    const g = e.geometry?.[0];
    const [lo, la] = g?.type === "Point" ? g.coordinates : [null, null];
    return {
      id: e.id, title: e.title, cat: e.categories?.map((c) => c.id).join(",") ?? "",
      t: g?.date ?? null, closed: e.closed ?? null, la: r4(la), lo: r4(lo),
      sources: (e.sources ?? []).map((s) => s.url),
    };
  });
}

async function gdacsEvents() {
  // SEARCH returns 100 events per page; read pages until a short one (capped at 30 pages per window).
  const features = [];
  for (const [start, end] of WINDOWS) {
    const q = new URLSearchParams({
      eventlist: "EQ;TC;FL;VO;DR;WF", alertlevel: "Green;Orange;Red", country: "Philippines", fromdate: isoDay(start), todate: isoDay(end),
    });
    for (let page = 1; page <= 30; page++) {
      q.set("pagenumber", String(page));
      const data = await getJSON(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?${q}`);
      const batch = data?.features ?? [];
      features.push(...batch);
      if (batch.length < 100) break;
      if (page === 30) console.warn(`GDACS: page cap reached for ${isoDay(start)}–${isoDay(end)}`);
    }
  }
  const seen = new Set();
  return features.filter((f) => { const k = f.properties.eventtype + f.properties.eventid; return !seen.has(k) && seen.add(k); }).map((f) => {
    const p = f.properties, [lo, la] = f.geometry?.coordinates ?? [null, null];
    return {
      id: `${p.eventtype}${p.eventid}`, type: p.eventtype, name: p.name || p.eventname || "",
      alert: p.alertlevel, from: p.fromdate, to: p.todate, la: r4(la), lo: r4(lo),
      severity: p.severitydata?.severitytext ?? "", url: p.url?.report ?? "",
    };
  });
}

// ---- storage ---------------------------------------------------------------

// One record per line keeps git diffs (and git's delta compression) small.
const serialize = (rows) => (rows.length ? `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n` : "[]\n");

async function merge(name, rows, timeKey) {
  const byYear = new Map();
  for (const r of rows) {
    const y = String(r[timeKey] ?? "").slice(0, 4);
    if (!/^\d{4}$/.test(y)) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  let added = 0, updated = 0;
  for (const [year, fresh] of byYear) {
    const file = join(OUT, `${name}-${year}.json`);
    let existing = [];
    try { existing = JSON.parse(await readFile(file, "utf8")); } catch {}
    const map = new Map(existing.map((r) => [r.id, r]));
    for (const r of fresh) {
      const old = map.get(r.id);
      if (!old) added++;
      else if (JSON.stringify(old) !== JSON.stringify(r)) updated++;
      map.set(r.id, r); // newer data (reviewed magnitude, closed date) replaces older
    }
    const rows2 = [...map.values()].sort((a, b) => String(a[timeKey]).localeCompare(String(b[timeKey])) || a.id.localeCompare(b.id));
    const text = serialize(rows2);
    const before = existing.length ? serialize(existing) : null;
    if (text !== before) await writeFile(file, text);
  }
  return { added, updated };
}

const SOURCES = [
  { name: "quakes", label: "USGS earthquakes", run: usgsQuakes, time: "t", keep: (r) => inBox(r.la, r.lo) },
  { name: "eonet", label: "NASA EONET events", run: eonetEvents, time: "t", keep: (r) => r.la == null || inBox(r.la, r.lo) },
  { name: "gdacs", label: "GDACS alerts (Philippines)", run: gdacsEvents, time: "from", keep: () => true },
];

await mkdir(OUT, { recursive: true });
let failures = 0;
for (const s of SOURCES) {
  try {
    const rows = (await s.run()).filter(s.keep);
    const { added, updated } = await merge(s.name, rows, s.time);
    console.log(`${s.label}: ${rows.length} fetched, ${added} new, ${updated} updated`);
  } catch (err) {
    failures++;
    console.error(`${s.label}: FAILED — ${err.message}`);
  }
}
// index.json lists which yearly files exist, so the app knows what to load.
const index = Object.fromEntries(SOURCES.map((s) => [s.name, []]));
for (const f of (await readdir(OUT)).sort()) {
  const m = f.match(/^([a-z]+)-(\d{4})\.json$/);
  if (m && index[m[1]]) index[m[1]].push(Number(m[2]));
}
const indexText = JSON.stringify(index) + "\n";
let oldIndex = "";
try { oldIndex = await readFile(join(OUT, "index.json"), "utf8"); } catch {}
if (indexText !== oldIndex) await writeFile(join(OUT, "index.json"), indexText);

// Fail the run only if every source failed, so one flaky API doesn't block the rest.
if (failures === SOURCES.length) process.exit(1);
