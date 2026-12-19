/**
 * RescuePH — central configuration.
 * Every endpoint, refresh interval, cache lifetime and hazard threshold lives here.
 */

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const CONFIG = {
  appName: "RescuePH",
  timeZone: "Asia/Manila",
  storagePrefix: "rescueph.",

  map: {
    center: [12.3, 122.6],
    zoom: 6,
    minZoom: 5,
    maxZoom: 17,
    // Loose box around the archipelago + PAR used for panning limits
    maxBounds: [[-2, 105], [30, 145]],
  },

  // Keyless tile providers only. (CARTO basemaps now require an API key.)
  // Tiles are used under each provider's usage policy: attribution, no bulk/offline prefetching.
  basemaps: {
    field: {
      label: "Field",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    },
    terrain: {
      label: "Terrain",
      url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
      attribution: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
      subdomains: "abc", maxZoom: 17,
    },
    night: {
      label: "Night",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    },
  },

  data: {
    places: "data/places.json",
    provinces: "data/provinces.geojson",
    municipalities: "data/municipalities.geojson",
    volcanoes: "data/volcanoes.json",
  },

  weather: {
    forecastUrl: "https://api.open-meteo.com/v1/forecast",
    archiveUrl: "https://archive-api.open-meteo.com/v1/archive",
    cacheTtl: 20 * MIN,          // readings are reused for 20 minutes — panning/zooming never refetches
    historyTtl: 12 * HOUR,
    maxLocationsPerRequest: 100,
    // ERA5 reanalysis reaches the present with a ~5 day lag
    archiveLagDays: 6,
    // Optional: a user's own OpenWeatherMap key, entered in the Sources panel and kept
    // only in that browser's localStorage. No key is ever shipped with the code.
    openWeatherMapKeyStorage: "owmKey",
    openWeatherMapUrl: "https://api.openweathermap.org/data/2.5/weather",
  },

  earthquakes: {
    url: "https://earthquake.usgs.gov/fdsnws/event/1/query",
    // Philippine region (includes offshore trenches)
    bbox: { minlatitude: 3, maxlatitude: 23, minlongitude: 114, maxlongitude: 130 },
    refresh: 5 * MIN,
    cacheTtl: 4 * MIN,
    defaults: { minMagnitude: 2.5, days: 7 },
    magnitudeOptions: [2.5, 4, 5],
    windowOptions: [1, 7, 30],
  },

  tsunami: {
    // Large events in a wider window around the archipelago; USGS "tsunami" flag
    bbox: { minlatitude: 0, maxlatitude: 26, minlongitude: 110, maxlongitude: 140 },
    minMagnitude: 6,
    days: 30,
    refresh: 10 * MIN,
    cacheTtl: 8 * MIN,
  },

  volcanoes: {
    eonetUrl: "https://eonet.gsfc.nasa.gov/api/v3/events?category=volcanoes&status=open",
    refresh: 6 * HOUR,
    cacheTtl: 3 * HOUR,
    // PHIVOLCS Permanent Danger Zones with a fixed radius (km). Shown as reference
    // only; PHIVOLCS may extend these under raised alert levels.
    permanentDangerZoneKm: { 273030: 6 /* Mayon */, 272020: 4 /* Kanlaon */, 273010: 4 /* Bulusan */ },
  },

  cyclones: {
    url: "https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP?eventtype=TC",
    refresh: 30 * MIN,
    cacheTtl: 25 * MIN,
    // Show storms with any track point inside this box (western North Pacific / South China Sea)
    region: { west: 100, east: 160, south: -2, north: 35 },
  },

  floods: {
    url: "https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP?eventtype=FL",
    refresh: 60 * MIN,
    cacheTtl: 50 * MIN,
    region: { west: 114, east: 130, south: 3, north: 23 },
  },

  radar: {
    url: "https://api.rainviewer.com/public/weather-maps.json",
    refresh: 10 * MIN,
    cacheTtl: 8 * MIN,
    maxNativeZoom: 7,
  },

  // Philippine Area of Responsibility (PAGASA), [lat, lon]
  par: [[25, 120], [25, 135], [5, 135], [5, 115], [15, 115], [21, 120], [25, 120]],

  /* One severity scale for every hazard. Colour is always paired with a glyph + label. */
  severity: [
    { id: "info",     label: "Observational", glyph: "○", color: "#6F7F86" },
    { id: "minor",    label: "Minor",         glyph: "△", color: "#C9A227" },
    { id: "moderate", label: "Moderate",      glyph: "▲", color: "#DE7C1E" },
    { id: "serious",  label: "Serious",       glyph: "◆", color: "#C8431F" },
    { id: "severe",   label: "Severe",        glyph: "■", color: "#8E1B32" },
  ],

  official: {
    phivolcsQuakes: "https://earthquake.phivolcs.dost.gov.ph/",
    phivolcsVolcano: "https://www.phivolcs.dost.gov.ph/index.php/volcano-hazard/volcano-bulletin2",
    phivolcsTsunami: "https://www.phivolcs.dost.gov.ph/index.php/tsunami/tsunami-information",
    pagasaCyclone: "https://www.pagasa.dost.gov.ph/tropical-cyclone/severe-weather-bulletin",
    pagasaFlood: "https://www.pagasa.dost.gov.ph/flood",
    pagasaHome: "https://www.pagasa.dost.gov.ph/",
    ptwc: "https://www.tsunami.gov/",
    ndrrmc: "https://ndrrmc.gov.ph/",
    noah: "https://noah.up.edu.ph/",
    mgbGeohazard: "https://gdis.mgb.gov.ph/mgbgeoportal/",
  },
};

export const SEVERITY = Object.fromEntries(CONFIG.severity.map((s, i) => [s.id, { ...s, rank: i }]));
