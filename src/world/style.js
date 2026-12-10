import { plotOutline, siteGeoJSON } from './site'
import { PLACES } from './stops'
import { CITY_LIGHT, CITY_SKY, cityBuildings, cityGround } from './city/style'

/*
 * The map's style: the Mira Road 3D city's look (city/style.js) under the reserve's own plot, routes
 * and labels. Uses MapTiler's vector tiles when VITE_MAPTILER_KEY is set, otherwise the keyless
 * OpenFreeMap ones (the city's scene reads OpenFreeMap's tiles itself either way).
 */
const KEY = import.meta.env.VITE_MAPTILER_KEY

const SOURCES = KEY
  ? {
      vector: { type: 'vector', url: `https://api.maptiler.com/tiles/v3/tiles.json?key=${KEY}` },
      glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${KEY}`,
    }
  : {
      vector: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    }

// Starts the download the map's first view waits on (the vector tiles' index) into the browser's
// cache, before the map itself exists, while the page transition runs.
export function prefetch() {
  fetch(SOURCES.vector.url).catch(() => {})
}

// Daylight in the Rustomjee app's manner: pale land with soft natural greens, turquoise water on
// sandy shores, white blocks and dark slate roads under a pale blue haze. The logo's orange is kept
// for the reserve's own edge and the drives to each place.
const C = {
  ground: '#dcdcd2',
  wood: '#b3c9a6',
  park: '#c1d4b3',
  wetland: '#b9cfc4',
  water: '#6ccbd2',
  sand: '#e2c89c',
  minor: '#c4cad0',
  street: '#8e9aa7',
  major: '#4d5d70',
  trunk: '#324357',
  gold: '#e8742f',
  plot: '#d6cfb9',
  track: '#c97a52',
  drive: '#ffffff',
  pond: '#55c0cc',
  route: '#e3742c',
  label: '#2c3a4a',
  halo: 'rgba(255, 255, 255, 0.9)',
}

const z = (...stops) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops]
const cls = (...names) => ['match', ['get', 'class'], names, true, false]

/*
 * The roads' looks by kind: colour, width (zoom, px stops; exponential 1.6), dash, the zoom they
 * appear from. Shared with the scene, which lays the bridges over the water in the same paint
 * (bridges.js).
 */
export const ROAD_LOOKS = {
  path: { color: C.minor, width: [14, 0.3, 18, 1.6], dash: [2, 2], min: 14 },
  minor: { color: C.minor, width: [12, 0.4, 16, 2.4, 19, 9], min: 12 },
  street: { color: C.street, width: [10, 0.6, 15, 3.4, 19, 16] },
  primary: { color: C.major, width: [9, 0.8, 15, 4.6, 19, 22] },
  trunk: { color: C.trunk, width: [8, 1.2, 15, 7, 19, 30] },
  rail: { color: '#7b8794', width: [10, 0.6, 16, 2.2], dash: [3, 2] },
}

// Road routes from the reserve to each place; World picks which ones show.
export const ROUTE_LAYERS = { all: ['routes-casing', 'routes'], active: ['route-glow', 'route-active-casing', 'route-active'] }

function routes() {
  const features = PLACES.map((p, i) => p.route && { type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: p.route.path } }).filter(Boolean)
  const line = { type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' } }
  const none = ['==', ['get', 'i'], -1]
  return {
    source: { type: 'geojson', data: { type: 'FeatureCollection', features }, lineMetrics: true },
    layers: [
      { ...line, id: 'routes-casing', paint: { 'line-color': C.halo, 'line-width': z(11, 2, 14, 4.5, 17, 10), 'line-opacity': 0 } },
      { ...line, id: 'routes', paint: { 'line-color': C.route, 'line-width': z(11, 1, 14, 2.4, 17, 5.5), 'line-opacity': 0 } },
      { ...line, id: 'route-glow', filter: none, paint: { 'line-color': C.route, 'line-width': z(11, 8, 14, 16, 17, 34), 'line-blur': z(11, 6, 14, 12, 17, 24), 'line-opacity': 0.4 } },
      { ...line, id: 'route-active-casing', filter: none, paint: { 'line-color': C.halo, 'line-width': z(11, 3.5, 14, 7.5, 17, 15), 'line-opacity': 0.75 } },
      { ...line, id: 'route-active', filter: none, paint: { 'line-width': z(11, 2, 14, 4.6, 17, 9.5), 'line-gradient': routeReveal(0) } },
    ],
  }
}

// line-gradient that shows the active route from the reserve up to `p` (0..1) of its length
export function routeReveal(p) {
  const on = C.route
  const off = 'rgba(227, 116, 44, 0)'
  if (p >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, on, 1, on]
  if (p <= 0) return ['interpolate', ['linear'], ['line-progress'], 0, off, 1, off]
  return ['interpolate', ['linear'], ['line-progress'], 0, on, Math.max(0, p - 0.002), on, p, off, 1, off]
}

export function mapStyle() {
  // OSM buildings that overlap the plot are hidden so the reserve's own towers stand alone.
  const plot = { type: 'Polygon', coordinates: [plotOutline()] }
  const route = routes()
  // the reserve's own ground: its plot, courts, pond, drive and running track, with its gold edge
  const site = [
    { id: 'plot', type: 'fill', source: 'site', filter: ['==', ['get', 'kind'], 'plot'], paint: { 'fill-color': C.plot } },
    { id: 'court', type: 'fill', source: 'site', filter: ['==', ['get', 'kind'], 'court'], paint: { 'fill-color': '#cfc7b2' } },
    { id: 'pond', type: 'fill', source: 'site', filter: ['==', ['get', 'kind'], 'pond'], paint: { 'fill-color': C.pond } },
    {
      id: 'drive',
      type: 'line',
      source: 'site',
      filter: ['==', ['get', 'kind'], 'drive'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': C.drive, 'line-width': z(14, 1, 17, 7, 20, 50) },
    },
    {
      id: 'track',
      type: 'line',
      source: 'site',
      filter: ['==', ['get', 'kind'], 'track'],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': C.track, 'line-width': z(14, 0.6, 17, 3.5, 20, 26) },
    },
    {
      id: 'plot-edge',
      type: 'line',
      source: 'site',
      filter: ['==', ['get', 'kind'], 'plot'],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': C.gold, 'line-width': z(12, 1, 17, 2.5), 'line-opacity': 0.85 },
    },
  ]
  // The Mira Road 3D city (city/): its ground, water, roads and buildings, which its scene fills out
  // with its own buildings, trees, hills, water and traffic (World adds those). It raises its own
  // hills, so the map itself is flat.
  return {
    version: 8,
    glyphs: SOURCES.glyphs,
    sources: {
      vector: SOURCES.vector,
      site: { type: 'geojson', data: siteGeoJSON() },
      routes: route.source,
    },
    sky: CITY_SKY,
    light: CITY_LIGHT,
    layers: [
      ...cityGround('vector'),
      ...site,
      cityBuildings('vector', ['>', ['distance', plot], 8]),
      ...route.layers,
      {
        id: 'road-label',
        type: 'symbol',
        source: 'vector',
        'source-layer': 'transportation_name',
        minzoom: 14,
        // none within 800 m of the reserve: the map draws its labels over the 3D layer, so a road
        // lying behind the towers from the close views had its name written across them
        filter: ['all', cls('trunk', 'motorway', 'primary'), ['>', ['distance', plot], 800]],
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-letter-spacing': 0.18,
          'text-transform': 'uppercase',
        },
        paint: { 'text-color': '#3d4c5c', 'text-halo-color': C.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'place-label',
        type: 'symbol',
        source: 'vector',
        'source-layer': 'place',
        // none on the reserve itself: its own card names the spot, and the locality's label (Mira) sits
        // right beside the pin, where it was drawn across the towers
        filter: ['all', ['match', ['get', 'class'], ['suburb', 'neighbourhood', 'quarter', 'town', 'village', 'city'], true, false], ['>', ['distance', plot], 400]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['match', ['get', 'class'], ['city', 'town'], 13, 11],
          'text-letter-spacing': 0.32,
          'text-transform': 'uppercase',
          'text-max-width': 9,
        },
        paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
      },
    ],
  }
}
