import { LOCATION, PORTFOLIO, SITE } from '../data/content'
import ROUTES from '../data/routes.json'
import { bearing, distance, rotate, toLngLat, toLocal } from './geo'
import { TOWERS } from './site'

// Road routes are drawn only if they were generated for the current SITE (see scripts/routes.mjs).
const fresh = distance(ROUTES.origin, SITE.at) < 1
if (!fresh && import.meta.env.DEV) console.warn('src/data/routes.json was made for another SITE; run `npm run routes`.')

// Every place with its brochure travel time and, when available, its road route from the reserve;
// then the builder's own delivered towers (the Portfolio), which have neither, but a photo and an OC.
export const PLACES = [
  ...LOCATION.rings.flatMap((r) => r.places.map((p) => ({ ...p, mins: r.mins, route: fresh ? (ROUTES.routes[p.name] ?? null) : null }))),
  ...PORTFOLIO.map((p) => ({ ...p, type: 'portfolio', mins: null, route: null })),
]

// The roads the map lights, with their paths and each point's width in metres (scripts/routes.mjs),
// and which place stands for each.
export const CORRIDORS = (LOCATION.corridors ?? []).map((c) => {
  const saved = fresh ? ROUTES.corridors?.[c.name] : null
  return { ...c, path: saved?.path ?? null, width: saved?.width ?? null }
})
// those a stop lights: every one, at every stop, all the while the map is seen (the team, Dec 2026:
// the roads stay lit in their colours, not only in Connectivity)
export const litCorridors = () => CORRIDORS.map((c, i) => i)

// The kinds of place, in the order the page offers them, with their labels there.
export const KINDS = [
  // (in the Overview's place, the client, Dec 2026: the overview is where the map rests, and comes back
  // to at a tap on the map itself)
  ['portfolio', 'Portfolio'],
  ['school', 'Schools'],
  ['hospital', 'Hospitals'],
  ['mall', 'Shopping'],
  ['club', 'Clubs'],
  ['road', 'Connectivity'],
].filter(([type]) => PLACES.some((p) => p.type === type))

// Stops are 'reserve', a residence id, 'interiors', 'neighbourhood', 'place-<index into PLACES>'
// or 'kind-<type>' (every place of one kind, lit together).
export const isHood = (stop) => stop === 'neighbourhood' || stop.startsWith('place-') || stop.startsWith('kind-')
export const placeIndex = (stop) => (stop.startsWith('place-') ? Number(stop.slice(6)) : -1)
export const kindOf = (stop) => (stop.startsWith('kind-') ? stop.slice(5) : null)
export const kindIndices = (type) => PLACES.flatMap((p, i) => (p.type === type ? [i] : []))

// The places a stop lights up: one, every one of a kind, or none.
export function litPlaces(stop) {
  const kind = kindOf(stop)
  if (kind) return kindIndices(kind)
  const i = placeIndex(stop)
  return i >= 0 ? [i] : []
}

const H = SITE.heading
// plan metres → scene metres (east, north) and → [lng, lat]
export const enu = (x, y) => rotate([x, y], H)
const geo = (x, y) => toLngLat(SITE.at, ...enu(x, y))

// a tower's outer end (west for Tower A, east for Tower B), `step` metres beyond it, and its outer wing
const outer = (i, step = 0) => {
  const [x, y] = i === 0 ? TOWERS[i].west : TOWERS[i].east
  return [x + (i === 0 ? -step : step), y]
}
const wing = (i) => TOWERS[i].at.map((v, k) => (v + outer(i)[k]) / 2)

/*
 * Camera stops. `lift` is the orbit centre's height above the ground (m), `orbit` its speed
 * (°/s) once the camera arrives, `spin` extra swing on the way in. Bearings follow the plan.
 * The reserve turns a full circle in about two minutes.
 */
export const VIEWS = {
  // the opening view, as Rustomjee's map's: close over the towers, low enough to see the horizon,
  // always circling them
  overview: { center: geo(0, 0), zoom: 16.35, pitch: 72, bearing: H - 20, lift: 55, orbit: 5.5 },
  reserve: { center: geo(4, -6), zoom: 17.7, pitch: 68, bearing: H - 32, lift: 34, orbit: 5.5 },
  '2bhk': { center: geo(...wing(0)), zoom: 18.15, pitch: 72, bearing: H + 36, lift: 64, orbit: 1.6, spin: 40 },
  '3bhk': { center: geo(...wing(1)), zoom: 18.15, pitch: 72, bearing: H + 12, lift: 64, orbit: 1.6, spin: -50 },
  '3bhk-jodi': { center: geo(...wing(1)), zoom: 18.3, pitch: 77, bearing: H + 74, lift: 62, orbit: 1.6, spin: 60 },
  interiors: { center: geo(...wing(0)), zoom: 18.45, pitch: 80, bearing: H + 50, lift: 80, orbit: 1, spin: -40 },
}

// Clickable points on the towers that lead into each residence, as scene metres + height.
export const HOTSPOTS = [
  { id: '2bhk', tower: 0, z: 44 },
  { id: 'interiors', tower: 0, z: 88 },
  { id: '3bhk', tower: 1, z: 48 },
  { id: '3bhk-jodi', tower: 1, z: 92 },
].map((h) => ({ ...h, at: enu(...outer(h.tower, 1.5)) }))

const bounds = (pts) => {
  const lng = pts.map((p) => p[0])
  const lat = pts.map((p) => p[1])
  return [
    [Math.min(...lng), Math.min(...lat)],
    [Math.max(...lng), Math.max(...lat)],
  ]
}

// How steeply the places are looked down on, from straight down: as Rustomjee's map's categories
// are (mostly 15° to 50°), so the view takes in the drive and the ground round it rather than running
// out to the horizon and the model's edge.
const DOWN = 40

// The whole drive in view, looking out from the reserve so the destination sits at the top. A drive
// far beyond the neighbourhood (over 8 km: none now the airport is gone, Dec 2026) is laid across the
// screen instead, the reserve on the left and the destination on the right, and seen from nearer
// straight down, so the view stays inside the map's haze (model.js, FADE).
const FAR = 8000
export const placeView = (p) => {
  const far = distance(SITE.at, p.at) > FAR
  const b = bearing(SITE.at, p.at)
  return { bounds: bounds(p.route?.path ?? [SITE.at, p.at]), pitch: far ? 18 : DOWN, bearing: far ? b - 90 : b, lift: 0, orbit: 0, far }
}

// Every place of a kind, and the drives to them, in view: looking out from the reserve towards
// them as a group, or from the neighbourhood's angle if they lie all around it. (`lines` false: not
// the roads Connectivity lights as well, for a short screen, where they framed its places too small.)
export function kindView(type, { lines: withLines = true } = {}) {
  const ps = kindIndices(type).map((i) => PLACES[i])
  if (ps.length === 1 && distance(SITE.at, ps[0].at) > FAR) return placeView(ps[0])
  const [x, y] = ps.reduce(
    ([x, y], p) => {
      const b = (bearing(SITE.at, p.at) * Math.PI) / 180
      return [x + Math.sin(b), y + Math.cos(b)]
    },
    [0, 0],
  )
  const dir = Math.hypot(x, y) > 0.35 * ps.length ? ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360 : H - 14
  // (Connectivity takes in its roads and metro line too, as far as 3.5 km out: they run on beyond it)
  const lines = type === 'road' && withLines ? CORRIDORS.flatMap((c) => c.path ?? []).filter((at) => distance(SITE.at, at) < 3500) : []
  return { bounds: bounds([SITE.at, ...ps.flatMap((p) => p.route?.path ?? [p.at]), ...lines]), pitch: DOWN - 5, bearing: dir, lift: 0, orbit: 0 }
}

export const neighbourhoodBounds = () => bounds([SITE.at, ...PLACES.map((p) => p.at)])

export const placeLocal = (p) => toLocal(SITE.at, p.at)
