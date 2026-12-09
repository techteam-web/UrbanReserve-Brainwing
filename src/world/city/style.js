import { C, CONFIG, GROUND } from './config'

/*
 * The Mira Road 3D city's map style (mira-road-3d-map/index.html, its "architectural model" look on
 * the OpenMapTiles data), as layers on the app's vector source. The city scene (scene.js) adds its own
 * layers in among them: its water under 'aeroway', its shadows under 'buildings', and its buildings,
 * trees, hills and traffic above them.
 */
const notPool = ['!', ['in', ['get', 'class'], ['literal', ['swimming_pool']]]]
const bigWater = ['in', ['get', 'class'], ['literal', ['ocean', 'river']]]
const z = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops]
const buildingHeight = [
  'case',
  ['>', ['coalesce', ['get', 'render_height'], 0], 6],
  ['get', 'render_height'],
  // OSM often lacks heights here: a plausible mix so the city reads in 3D (as the scene's own rule)
  ['+', 8, ['*', 4, ['%', ['to-number', ['coalesce', ['id'], 0], 0], 6]]],
]

// the square (±9.5 km) where the scene draws the moving traffic; the style's still dashes cover the rest
const FLOW_AREA = (() => {
  const k = 9.5 / 110.54
  const kx = 9.5 / (111.32 * Math.cos((C[1] * Math.PI) / 180))
  return {
    type: 'Polygon',
    coordinates: [
      [
        [C[0] - kx, C[1] - k],
        [C[0] + kx, C[1] - k],
        [C[0] + kx, C[1] + k],
        [C[0] - kx, C[1] + k],
        [C[0] - kx, C[1] - k],
      ],
    ],
  }
})()

export const CITY_SKY = {
  'sky-color': '#6f9ccc',
  'horizon-color': '#b9d0e0',
  'fog-color': '#a8c3d6',
  'sky-horizon-blend': 0.7,
  'horizon-fog-blend': 0.75,
  'fog-ground-blend': 0.55,
  'atmosphere-blend': 0.6,
}

export const CITY_LIGHT = { anchor: 'map', color: '#ffffff', intensity: 0.36, position: [1.15, CONFIG.sun.azimuth, 90 - CONFIG.sun.altitude] }

// the ground, water and roads, from the bottom up to the moving traffic
export function cityGround(source) {
  const s = { source }
  return [
    // the ground in three tones only: base land, greenery, paved
    { id: 'ground', type: 'background', paint: { 'background-color': GROUND.land } },
    {
      ...s,
      id: 'landuse',
      type: 'fill',
      'source-layer': 'landuse',
      filter: ['in', ['get', 'class'], ['literal', ['commercial', 'retail', 'industrial', 'railway', 'garages', 'quarry']]],
      paint: { 'fill-color': GROUND.paved, 'fill-opacity': 0.55 },
    },
    {
      ...s,
      id: 'landcover',
      type: 'fill',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass', 'scrub', 'wetland', 'farmland']]],
      paint: { 'fill-color': GROUND.green, 'fill-opacity': 0.75 },
    },
    { ...s, id: 'park', type: 'fill', 'source-layer': 'park', paint: { 'fill-color': GROUND.green, 'fill-opacity': 0.75 } },
    { ...s, id: 'beach', type: 'fill', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': GROUND.sand, 'fill-opacity': 0.9 } },
    // a sandy shore along the sea and the creek, on the land side: kept narrow, and its corners round,
    // as a wide offset line's sharp corners threw spikes across the land where a creek turns, and on a
    // shore traced the other way round it lies in the water instead
    {
      ...s,
      id: 'shore-sand',
      type: 'line',
      'source-layer': 'water',
      filter: bigWater,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#d9b67a',
        'line-width': z(9, 2, 13, 7, 16, 26, 18, 60),
        'line-offset': z(9, -1, 13, -3.5, 16, -13, 18, -30),
        'line-blur': z(9, 1, 13, 4, 16, 14, 18, 28),
      },
    },
    { ...s, id: 'water', type: 'fill', 'source-layer': 'water', filter: notPool, paint: { 'fill-color': '#2fb3c4' } },
    // (the template's wide turquoise glow inside the shore is left out: the scene's own water shades its
    // shallows by the distance to the shore, and the glow, a wide offset line, spiked at every bend of the
    // creeks and spilled onto the land along them)
    { ...s, id: 'waterway', type: 'line', 'source-layer': 'waterway', paint: { 'line-color': '#3cc3cd', 'line-width': z(10, 0.5, 16, 6) } },
    { ...s, id: 'aeroway', type: 'fill', 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#7f978a' } },
    {
      ...s,
      id: 'runway',
      type: 'line',
      'source-layer': 'aeroway',
      filter: ['in', ['get', 'class'], ['literal', ['runway', 'taxiway']]],
      paint: { 'line-color': '#45525a', 'line-width': z(10, 2, 16, 60) },
    },
    {
      ...s,
      id: 'road-minor',
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'tertiary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#5c6a70', 'line-width': z(13, 0.6, 16, 5, 18, 14), 'line-opacity': 0.9 },
    },
    {
      ...s,
      id: 'road-major-case',
      type: 'line',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#26303a',
        'line-width': z(9, 0.8, 12, 2, 13, 5, 16, 22, 18, 60),
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, ['match', ['get', 'class'], ['motorway', 'trunk'], 0.6, 0.2], 13, 0.9],
      },
    },
    {
      ...s,
      id: 'road-major',
      type: 'line',
      'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#3a454e', '#46525a'],
        'line-width': z(9, 0.5, 12, 1.3, 13, 3.6, 16, 18, 18, 52),
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, ['match', ['get', 'class'], ['motorway', 'trunk'], 0.75, 0.25], 13, 1],
      },
    },
    {
      ...s,
      id: 'rail',
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
      paint: { 'line-color': '#55606a', 'line-width': z(11, 1, 16, 4), 'line-dasharray': [3, 1.5] },
    },
    // white dashes on the main roads; within ±9.5 km the scene draws them moving
    {
      ...s,
      id: 'traffic',
      type: 'line',
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]], ['!', ['within', FLOW_AREA]]],
      paint: { 'line-color': '#f4f7f8', 'line-width': z(12.5, 0.8, 16, 2.4, 18, 5), 'line-opacity': 0.85, 'line-dasharray': [3, 4] },
    },
  ]
}

// MapLibre's own buildings, beyond the ones the scene draws itself (it hides those by id); `filter`
// keeps any it is given (the reserve's plot clear)
export function cityBuildings(source, filter = true) {
  return {
    source,
    id: 'buildings',
    type: 'fill-extrusion',
    'source-layer': 'building',
    minzoom: 12.5,
    filter: ['all', filter, ['!=', ['get', 'hide_3d'], true]],
    paint: {
      'fill-extrusion-color': ['match', ['%', ['to-number', ['coalesce', ['id'], 0], 0], 3], 0, '#fbfcfc', 1, '#f2f4f5', '#e9edef'],
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.5, buildingHeight],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': true,
    },
  }
}
