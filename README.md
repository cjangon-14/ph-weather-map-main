# RescuePH — Philippine weather & hazard field station

A map-first monitoring page for the Philippines. It shows modelled weather for every city and municipality, plus earthquakes, volcanoes, tropical cyclones, possible tsunami events, floods and rain radar. Every layer says what it is, where it comes from, how fresh it is, and whether it is live, model, reference, static or cached.

Live site: https://cjangon-14.github.io/ph-weather-map-main/

> **RescuePH is not an official warning service.** For warnings and advisories, follow
> [PAGASA](https://www.pagasa.dost.gov.ph/) (weather and cyclones), [PHIVOLCS](https://www.phivolcs.dost.gov.ph/) (earthquakes, volcanoes, tsunamis) and [NDRRMC](https://ndrrmc.gov.ph/).
> In an emergency, call **911**. If a hazard is missing from the map, that does not mean the area is safe.

## What it does

| Area | What you get | Source | Kind |
|---|---|---|---|
| Weather plots | Station-model markers (cloud cover, wind barb, present weather, temperature) at one reference point per province. You can load every town in a province with one request. | [Open-Meteo](https://open-meteo.com/) forecast API | model |
| Place dossier | Current conditions, rain in the past and next 24 h, sunrise and sunset, and a 4-day outlook | Open-Meteo | model |
| What's near a town | Earthquakes from the past 7 days (M2.5+ within 300 km, M6+ within 600 km), volcanoes within 100 km, and active storms, each with distance and direction. Storms show how close the forecast track comes. It ignores the map's filters, and a source that can't be reached is shown as unknown, not as "nothing nearby". | USGS, Smithsonian GVP + NASA EONET, GDACS | live + reference |
| Links to a town | The address bar follows the open town, for example `#place=baguio-city,benguet`. **Share** copies the link or opens the phone's share menu. | local data | static |
| Weather history | 30-day, 90-day and 1-year charts of temperature, humidity, rainfall and wind, each with a table view | Open-Meteo archive (ERA5 reanalysis, about 6 days behind) | historical |
| Radar | Latest past precipitation frame. Philippine coverage is partial. | [RainViewer](https://www.rainviewer.com/api.html) | live |
| Earthquakes | Events in a Philippine bounding box. Filters: M2.5, M4 or M5 and up, over 1, 7 or 30 days. Includes depth class, review status and age shading. | [USGS FDSN](https://earthquake.usgs.gov/fdsnws/event/1/) | live |
| Possible tsunami events | M6+ events from the last 30 days that USGS has flagged `tsunami=1`. The flag means "check the official tsunami centres"; it is **not** a warning. | USGS | live |
| Volcanoes | 23 Philippine Holocene volcanoes with profile and geological summary. Open activity reports are matched by GVP number. Permanent Danger Zone rings are drawn for Mayon (6 km), Kanlaon (4 km) and Bulusan (4 km). | [Smithsonian GVP](https://volcano.si.edu/) snapshot + [NASA EONET](https://eonet.gsfc.nasa.gov/) | reference + live |
| Tropical cyclones | Western Pacific storms with observed track, forecast track, cone, and whether they are inside the PAR | [GDACS](https://www.gdacs.org/) | live |
| Floods | GDACS flood events for the Philippines | GDACS | live |
| Boundaries | 81 provinces, plus municipal outlines from zoom 9 | [GADM 4.1](https://gadm.org/) level 2, processed at build time | static |
| Search | 1,628 cities and municipalities, 81 provinces and 23 volcanoes. Ranks results, tells apart places with the same name, and opens with the `/` key. | local data | static |
| Saved places | Up to 50 places, each with a live reading. Stored only in this browser. | localStorage | — |
| Offline | The service worker caches the app shell, boundary, place and volcano data, Leaflet and fonts. The last fetched readings are shown as **cached** with their age. | — | cached |

The **Hazards** panel lists current events. Its count badge shows M5+ quakes from the last 24 h plus active storms.

The **Sources** panel lists every feed with its status, explains what is not integrated, and holds the optional OpenWeatherMap key.

### Not integrated, and why

Where we can't get a reliable machine-readable feed, the app links to the official page. It never imitates one.

- **PHIVOLCS volcano alert levels, earthquake bulletins and intensity reports.** PHIVOLCS has no public API the browser can call (no CORS). We link to it instead.
- **PAGASA tropical cyclone bulletins and signals.** These have no public API either; we link to PAGASA. Cyclone tracks come from GDACS, so names and intensities can differ from PAGASA's.
- **PTWC / tsunami.gov messages.** These have no CORS. The tsunami layer only shows the USGS flag and links out.
- **Flood susceptibility maps (MGB, Project NOAH).** These are not integrated. We link to them, because showing "no flood events" is very different from showing susceptibility.

## Running it

It is a static site: plain HTML, CSS and vanilla ES modules, with Leaflet 1.9.4 from unpkg (SRI-pinned). There is no build step for the page itself and no npm runtime dependencies.

```powershell
python tools/serve.py 8766
```

Then open http://localhost:8766/. Any static server works. `tools/serve.py` sends `Cache-Control: no-store`, so edits to modules show up on reload.

The service worker does not register on `localhost` unless you add `?sw=1`. That keeps development reloads fresh.

Debug flag: `?tc=all` shows tropical cyclones in every basin and lifts the map bounds. It is useful for checking the cyclone layer when no storm is near the Philippines.

## Tests

Needs Node 22 or newer and nothing to install. They cover distances, directions, which events are listed, storm tracks, and that every town has its own link.

```powershell
node --test tests/
```

## Rebuilding the data

`data/` is generated by `tools/build-data.mjs`. It needs Node 18+, and `npx` downloads mapshaper the first time:

```powershell
node tools/build-data.mjs
```

The script does the following:
- Reads `gadm41_PHL_2.json`.
- Drops waterbodies.
- Dissolves the municipalities into provinces.
- Takes interior label points for every place.
- Fixes GADM's CamelCase names ("SanJose" → "San Jose").
- Applies current province names (Davao de Oro, Cotabato, Metro Manila).
- Picks one reference place per province.
- Fetches the Smithsonian GVP volcano list.

Add `--no-gvp` to skip the volcano fetch.

Output files:

| File | Size |
|---|---|
| `data/provinces.geojson` | ~470 KB |
| `data/municipalities.geojson` | ~1.2 MB |
| `data/places.json` | ~145 KB |
| `data/volcanoes.json` | ~24 KB |

GADM 4.1 boundaries are older than some recent changes, for example the 2022 split of Maguindanao. Region assignments are kept in `tools/build-data.mjs`.

`gadm41_PHL_3.json` (barangays, 24 MB) is not used by the app. You can remove it from the repository.

## Hazard archive

A GitHub Action (`.github/workflows/collect-history.yml`) runs `tools/collect-history.mjs` every 3 hours. It saves:

- USGS earthquakes (M2.5+, Philippine box)
- NASA EONET events (volcanoes, landslides, wildfires, storms)
- GDACS alerts listed for the Philippines

Records go into yearly files in `data/history/`, with `index.json` listing which years exist. Events that already exist are updated in place (for example, when a magnitude is reviewed). Files are only rewritten when something changed, so quiet runs make no commit.

The **Archive** panel browses these files. You can pick the source and year, filter earthquakes by magnitude, see counts per month, and show the records on the map with dashed outlines. Everything in it is labelled as a historical record, not current activity.

**Backfill:** the repository already holds records from 2000 onwards: about 18,400 earthquakes, 4,100 GDACS alerts and 190 NASA events, 6.4 MB in total. To rebuild them:

- On GitHub: open Actions → *Collect hazard history* → *Run workflow* and set `from` to `2000`.
- Locally: run `node tools/collect-history.mjs --from 2000`.

`--from` queries one year at a time so it stays under the USGS limit of 20,000 events per request. `--days N` fetches a short recent window instead.

Older years are less complete for small earthquakes. GDACS coverage starts around 2003. The workflow needs *Settings → Actions → Workflow permissions* set to **Read and write** so it can commit.

## Project layout

```
index.html            page shell, SVG icon sprite
styles.css            design system ("Philippine Field Station")
sw.js                 service worker (shell + data, stale-while-revalidate)
js/config.js          all endpoints, refresh rates, bounds, severity scale, official links
js/core/              fetch + cache + timeout (net), feed registry/event bus (store), formatting
js/data/              places + search, weather API, saved places
js/layers/            one module per map layer, plus the layer registry
js/ui/                drawer panels, dossiers, search, chart, status bar/legend
tools/                data build script, no-cache dev server
```

How the code fits together:
- Each layer registers a **feed**: name, source, kind, state, update time and message. The Layers panel, the Sources panel and the feed bar at the bottom all read from that one registry.
- Network calls go through `fetchData`. It caches with a TTL, de-duplicates requests already in flight, and times out. When a request fails, it falls back to the last good copy and marks it stale, so the interface can say so.
- Hazard severity uses one scale everywhere, and each level always pairs a glyph with its colour: ○ info, △ minor, ▲ moderate, ◆ serious, ■ severe.

## API keys and security

The old version had an OpenWeatherMap API key **hardcoded in `script.js`**. Any key shipped in a static frontend is public: anyone can read it from the page source and use up its quota. That key is also still in this repository's git history.

What changed:
- The default weather provider is now Open-Meteo, which needs **no key**. So the site works with no secrets at all.
- OpenWeatherMap is now only an optional cross-check in the place dossier. Users who want it paste their own key in **Sources**. It is stored only in their browser's localStorage, is sent only to OpenWeatherMap, and is never committed.
- **Action for the maintainer:** revoke and rotate the old key in the OpenWeatherMap dashboard. Deleting it from the code does not remove it from git history.
- If a future integration needs a protected key, put a small serverless proxy (for example a Cloudflare Worker or Netlify function) in front of it, so the key stays on the server. No integration needs that today, so no backend has been added.

## Map tiles

CARTO's basemaps now return "API key required" tiles. The app therefore uses keyless OpenStreetMap tiles (the *Field* and *Night* styles are CSS-toned versions) and OpenTopoMap (*Terrain*).

Tiles are **not** cached offline, out of respect for the [OSM tile usage policy](https://operations.osmfoundation.org/policies/tiles/). If this site gets heavy traffic, switch to a tile provider with an account.

## Attribution

- Weather data by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0)
- Earthquakes: USGS
- Volcanoes: Smithsonian Institution Global Volcanism Program, NASA EONET
- Cyclones and floods: GDACS (European Commission JRC / UN OCHA)
- Radar: RainViewer
- Boundaries: GADM
- Map data © OpenStreetMap contributors, OpenTopoMap (CC BY-SA)
