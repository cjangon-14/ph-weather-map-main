import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bearing, closestApproach, findBySlug, nearbyQuakes, nearbyStorms, nearbyVolcanoes, placeSlug } from "../js/core/nearby.js";

const read = (file) => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), "utf8"));
const places = read("places.json").places.map((p) => ({ name: p.n, provinceId: p.p, lat: p.la, lon: p.lo }));
const town = { lat: 14, lon: 121 };
// One degree of latitude is about 111 km
const quake = (mag, degreesNorth) => ({ mag, lat: town.lat + degreesNorth, lon: town.lon });

test("directions point from the town to the hazard", () => {
  assert.equal(Math.round(bearing(14, 121, 15, 121)), 0);
  assert.equal(Math.round(bearing(14, 121, 13, 121)), 180);
  assert.ok(Math.abs(bearing(14, 121, 14, 122) - 90) < 1);
});

test("earthquakes: strongest first, and big ones count from further away", () => {
  const found = nearbyQuakes(town, [quake(3, 0.2), quake(5.5, 4), quake(6.4, 4), quake(4.8, 1), quake(7, 7)]);
  assert.deepEqual(found.map((x) => x.quake.mag), [6.4, 4.8, 3]);
});

test("volcanoes: in range, and the nearest one when none are", () => {
  const { volcanoes } = read("volcanoes.json");
  const find = (name, province) => places.find((p) => p.name === name && p.provinceId === province);
  assert.equal(nearbyVolcanoes(find("Legazpi City", "Albay"), volcanoes).near[0].volcano.name, "Mayon");
  const palawan = nearbyVolcanoes(find("Puerto Princesa City", "Palawan"), volcanoes);
  assert.equal(palawan.near.length, 0);
  assert.ok(palawan.nearest.km > 100);
});

const at = (lat, lon, hours, forecast = true) => ({ at: [lat, lon], time: new Date(Date.UTC(2026, 0, 1, hours)), forecast });
const storm = (current, ...points) => ({ name: "TEST", current, points: [current, ...points] });

test("storms: the track between two forecast points counts", () => {
  const passing = storm(at(14, 130, 0, false), at(14, 124, 24), at(14, 118, 48));
  const best = closestApproach(town, passing);
  assert.ok(best.km < 5, "it passes over the town, between the forecast positions");
  assert.equal(best.time.toISOString(), "2026-01-02T12:00:00.000Z");
  assert.equal(closestApproach(town, storm(at(14, 130, 0, false))), null);
});

test("storms: far ones are listed only if they are coming, and old ones never", () => {
  const coming = storm(at(14, 140, 0, false), at(14, 122, 72));
  const leaving = storm(at(14, 140, 0, false), at(20, 150, 72));
  assert.equal(nearbyStorms(town, [coming]).length, 1);
  assert.equal(nearbyStorms(town, [leaving]).length, 0);
  assert.equal(nearbyStorms(town, [{ ...coming, dormant: true }]).length, 0);
});

test("every town has its own link that leads back to it", () => {
  assert.equal(new Set(places.map(placeSlug)).size, places.length);
  for (const p of places) {
    assert.match(placeSlug(p), /^[a-z0-9-]+,[a-z0-9-]+$/);
    assert.equal(findBySlug(places, placeSlug(p)), p);
  }
  assert.equal(findBySlug(places, "nowhere,atlantis"), null);
});
