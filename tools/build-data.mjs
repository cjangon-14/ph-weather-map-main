#!/usr/bin/env node
/**
 * RescuePH — derived data builder.
 *
 * Produces the static files in /data from primary sources so they can be
 * regenerated and audited instead of hand-typed:
 *
 *   data/provinces.geojson      GADM 4.1 level-2, dissolved to provinces, simplified
 *   data/municipalities.geojson GADM 4.1 level-2 (cities + municipalities), simplified
 *   data/places.json            search index + interior points for every city/municipality
 *   data/volcanoes.json         Smithsonian GVP "Volcanoes of the World" snapshot (Philippines)
 *
 * Usage:  node tools/build-data.mjs            (needs network for npx mapshaper + GVP)
 *         node tools/build-data.mjs --no-gvp   (skip the volcano snapshot)
 */
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "gadm41_PHL_2.json");
const OUT = join(ROOT, "data");
const TMP = mkdtempSync(join(tmpdir(), "rescueph-"));
mkdirSync(OUT, { recursive: true });

// mapshaper is a build-time tool only (fetched by npx); the app has no npm dependencies.
function mapshaper(args) {
  execSync(["npx -y mapshaper@0.6", ...args].join(" "), { stdio: ["ignore", "inherit", "inherit"] });
}
const q = (p) => `"${p}"`;

/* ---------- 1. Geometry via mapshaper ---------- */
const LAND = ["-filter", `"ENGTYPE_2 != 'Waterbody'"`];
mapshaper(["-i", q(SRC), "snap", ...LAND, "-dissolve", "NAME_1", "-simplify", "25%", "keep-shapes",
  "-o", q(join(TMP, "prov.json")), "format=geojson", "precision=0.0001"]);
mapshaper(["-i", q(SRC), "snap", ...LAND, "-filter-fields", "NAME_1,NAME_2,ENGTYPE_2,CC_2", "-simplify", "35%", "keep-shapes",
  "-o", q(join(TMP, "muni.json")), "format=geojson", "precision=0.0001"]);
mapshaper(["-i", q(SRC), "snap", ...LAND, "-filter-fields", "NAME_1,NAME_2,ENGTYPE_2,CC_2", "-points", "inner",
  "-o", q(join(TMP, "pts.json")), "format=geojson", "precision=0.0001"]);

/* ---------- 2. Names ---------- */
// GADM 4.1 stores names CamelCased without spaces ("SanJosedelMonteCity").
function humanize(s) {
  return String(s)
    .replace(/([a-zñ.)])([A-ZÑ(])/g, "$1 $2")
    .replace(/([a-zñ])(del|de)(?= [A-Z])/g, "$1 $2")
    .trim();
}

// Current official names where GADM 4.1 uses an older one.
const PROVINCE_DISPLAY = {
  "Compostela Valley": "Davao de Oro",
  "North Cotabato": "Cotabato",
  "Metropolitan Manila": "Metro Manila",
};
const PLACE_ALIASES = {
  "Kalookan City": ["Caloocan"],
  "Ozamis City": ["Ozamiz"],
  "Sergio Osmena Sr.": ["Sergio Osmeña Sr."],
};

const REGIONS = {
  "NCR": ["Metropolitan Manila"],
  "CAR": ["Abra", "Apayao", "Benguet", "Ifugao", "Kalinga", "Mountain Province"],
  "Region I · Ilocos": ["Ilocos Norte", "Ilocos Sur", "La Union", "Pangasinan"],
  "Region II · Cagayan Valley": ["Batanes", "Cagayan", "Isabela", "Nueva Vizcaya", "Quirino"],
  "Region III · Central Luzon": ["Aurora", "Bataan", "Bulacan", "Nueva Ecija", "Pampanga", "Tarlac", "Zambales"],
  "Region IV-A · CALABARZON": ["Batangas", "Cavite", "Laguna", "Quezon", "Rizal"],
  "MIMAROPA": ["Marinduque", "Occidental Mindoro", "Oriental Mindoro", "Palawan", "Romblon"],
  "Region V · Bicol": ["Albay", "Camarines Norte", "Camarines Sur", "Catanduanes", "Masbate", "Sorsogon"],
  "Region VI · Western Visayas": ["Aklan", "Antique", "Capiz", "Guimaras", "Iloilo"],
  "NIR · Negros Island": ["Negros Occidental", "Negros Oriental", "Siquijor"],
  "Region VII · Central Visayas": ["Bohol", "Cebu"],
  "Region VIII · Eastern Visayas": ["Biliran", "Eastern Samar", "Leyte", "Northern Samar", "Samar", "Southern Leyte"],
  "Region IX · Zamboanga Peninsula": ["Zamboanga del Norte", "Zamboanga del Sur", "Zamboanga Sibugay"],
  "Region X · Northern Mindanao": ["Bukidnon", "Camiguin", "Lanao del Norte", "Misamis Occidental", "Misamis Oriental"],
  "Region XI · Davao": ["Compostela Valley", "Davao del Norte", "Davao del Sur", "Davao Oriental"],
  "Region XII · SOCCSKSARGEN": ["North Cotabato", "Sarangani", "South Cotabato", "Sultan Kudarat"],
  "Region XIII · Caraga": ["Agusan del Norte", "Agusan del Sur", "Dinagat Islands", "Surigao del Norte", "Surigao del Sur"],
  "BARMM": ["Basilan", "Lanao del Sur", "Maguindanao", "Tawi-Tawi"],
  // Sulu: excluded from BARMM by the 2024 Supreme Court ruling; regional assignment left blank.
  "": ["Sulu"],
};
const REGION_OF = {};
for (const [r, list] of Object.entries(REGIONS)) list.forEach((p) => (REGION_OF[p] = r));

// One reference point per province for the national weather overview
// (principal city or capital — used only as a sampling location).
const REFERENCE = {
  "Abra": "Bangued", "Agusan del Norte": "Butuan City", "Agusan del Sur": "Prosperidad", "Aklan": "Kalibo",
  "Albay": "Legazpi City", "Antique": "San Jose", "Apayao": "Kabugao", "Aurora": "Baler", "Basilan": "Lamitan City",
  "Bataan": "Balanga City", "Batanes": "Basco", "Batangas": "Batangas City", "Benguet": "Baguio City", "Biliran": "Naval",
  "Bohol": "Tagbilaran City", "Bukidnon": "Malaybalay City", "Bulacan": "Malolos City", "Cagayan": "Tuguegarao City",
  "Camarines Norte": "Daet", "Camarines Sur": "Naga City", "Camiguin": "Mambajao", "Capiz": "Roxas City",
  "Catanduanes": "Virac", "Cavite": "Trece Martires City", "Cebu": "Cebu City", "Compostela Valley": "Nabunturan",
  "Davao Oriental": "Mati City", "Davao del Norte": "Tagum City", "Davao del Sur": "Davao City", "Dinagat Islands": "San Jose",
  "Eastern Samar": "Borongan City", "Guimaras": "Jordan", "Ifugao": "Lagawe", "Ilocos Norte": "Laoag City",
  "Ilocos Sur": "Vigan City", "Iloilo": "Iloilo City", "Isabela": "Ilagan", "Kalinga": "Tabuk City", "La Union": "San Fernando City",
  "Laguna": "Calamba City", "Lanao del Norte": "Iligan City", "Lanao del Sur": "Marawi City", "Leyte": "Tacloban City",
  "Maguindanao": "Cotabato City", "Marinduque": "Boac", "Masbate": "Masbate City", "Metropolitan Manila": "Manila",
  "Misamis Occidental": "Oroquieta City", "Misamis Oriental": "Cagayan de Oro City", "Mountain Province": "Bontoc",
  "Negros Occidental": "Bacolod City", "Negros Oriental": "Dumaguete City", "North Cotabato": "Kidapawan City",
  "Northern Samar": "Catarman", "Nueva Ecija": "Cabanatuan City", "Nueva Vizcaya": "Bayombong",
  "Occidental Mindoro": "San Jose", "Oriental Mindoro": "Calapan City", "Palawan": "Puerto Princesa City",
  "Pampanga": "San Fernando City", "Pangasinan": "Dagupan City", "Quezon": "Lucena City", "Quirino": "Cabarroguis",
  "Rizal": "Antipolo City", "Romblon": "Odiongan", "Samar": "Catbalogan City", "Sarangani": "Alabel", "Siquijor": "Siquijor",
  "Sorsogon": "Sorsogon City", "South Cotabato": "General Santos City", "Southern Leyte": "Maasin City",
  "Sultan Kudarat": "Isulan", "Sulu": "Jolo", "Surigao del Norte": "Surigao City", "Surigao del Sur": "Tandag City",
  "Tarlac": "Tarlac City", "Tawi-Tawi": "Bongao", "Zambales": "Olongapo City", "Zamboanga Sibugay": "Ipil",
  "Zamboanga del Norte": "Dipolog City", "Zamboanga del Sur": "Zamboanga City",
};

const r4 = (n) => Math.round(n * 1e4) / 1e4;

/* ---------- 3. Provinces ---------- */
const prov = JSON.parse(readFileSync(join(TMP, "prov.json"), "utf8"));
const provinceMeta = [];
prov.features.forEach((f) => {
  const raw = humanize(f.properties.NAME_1);
  if (!(raw in REGION_OF)) throw new Error(`No region for province "${raw}"`);
  const name = PROVINCE_DISPLAY[raw] || raw;
  // bbox
  let [w, s, e, n] = [180, 90, -180, -90];
  JSON.stringify(f.geometry.coordinates).match(/-?\d+\.?\d*,-?\d+\.?\d*/g).forEach((pair) => {
    const [x, y] = pair.split(",").map(Number);
    if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
  });
  f.properties = { id: raw, name, region: REGION_OF[raw] };
  provinceMeta.push({ id: raw, name, region: REGION_OF[raw], bbox: [r4(w), r4(s), r4(e), r4(n)], gadmName: raw !== name ? raw : undefined });
});
writeFileSync(join(OUT, "provinces.geojson"), JSON.stringify(prov));

/* ---------- 4. Municipalities ---------- */
const muni = JSON.parse(readFileSync(join(TMP, "muni.json"), "utf8"));
muni.features.forEach((f) => {
  const p = f.properties;
  f.properties = { name: humanize(p.NAME_2), province: humanize(p.NAME_1), type: p.ENGTYPE_2, code: p.CC_2 };
});
writeFileSync(join(OUT, "municipalities.geojson"), JSON.stringify(muni));

/* ---------- 5. Places index ---------- */
const pts = JSON.parse(readFileSync(join(TMP, "pts.json"), "utf8"));
const places = pts.features.map((f) => {
  const p = f.properties;
  const provinceId = humanize(p.NAME_1);
  const name = humanize(p.NAME_2);
  const [lon, lat] = f.geometry.coordinates;
  const row = { n: name, p: provinceId, t: p.ENGTYPE_2 === "City" ? "C" : "M", la: r4(lat), lo: r4(lon), c: p.CC_2 };
  if (PLACE_ALIASES[name]) row.a = PLACE_ALIASES[name];
  return row;
});
// reference stations
const missing = [];
provinceMeta.forEach((pm) => {
  const target = REFERENCE[pm.id];
  const hit = places.find((pl) => pl.p === pm.id && pl.n === target);
  if (!hit) missing.push(`${pm.id} → ${target}`);
  else { hit.r = 1; pm.ref = hit.n; }
});
if (missing.length) throw new Error("Reference stations not found:\n" + missing.join("\n"));

provinceMeta.sort((a, b) => a.name.localeCompare(b.name));
places.sort((a, b) => a.n.localeCompare(b.n) || a.p.localeCompare(b.p));
writeFileSync(join(OUT, "places.json"), JSON.stringify({
  source: "GADM 4.1 level-2 (gadm.org), interior points computed with mapshaper",
  generated: new Date().toISOString().slice(0, 10),
  provinces: provinceMeta,
  places,
}));
console.log(`provinces: ${provinceMeta.length}, places: ${places.length}`);

/* ---------- 6. Volcano reference snapshot (Smithsonian GVP) ---------- */
if (!process.argv.includes("--no-gvp")) {
  const url = "https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature" +
    "&typeName=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes&outputFormat=application/json&cql_filter=Country=%27Philippines%27";
  const res = await fetch(url);
  if (!res.ok) throw new Error("GVP request failed: " + res.status);
  const gvp = await res.json();
  const volcanoes = gvp.features.map((f) => {
    const p = f.properties;
    return {
      number: p.Volcano_Number,
      name: p.Volcano_Name,
      lat: p.Latitude, lon: p.Longitude,
      elevation: p.Elevation,
      type: p.Primary_Volcano_Type,
      landform: p.Volcanic_Landform,
      lastEruption: p.Last_Eruption_Year,
      tectonic: p.Tectonic_Setting,
      evidence: p.Evidence_Category,
      subregion: p.Subregion,
      summary: p.Geological_Summary,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(join(OUT, "volcanoes.json"), JSON.stringify({
    source: "Global Volcanism Program, Smithsonian Institution — Volcanoes of the World (Holocene list)",
    sourceUrl: "https://volcano.si.edu/",
    retrieved: new Date().toISOString().slice(0, 10),
    volcanoes,
  }, null, 1));
  console.log(`volcanoes: ${volcanoes.length}`);
}
