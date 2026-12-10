import { SITE } from '../../data/content'
import { PLOT } from '../site'
import { rotate } from '../geo'
import { SUN_AZ, SUN_EL } from '../light'
import { lite } from '../../gsap/gsapConfig'

/*
 * The Mira Road 3D city's settings (its CONFIG, from mira-road-3d-map/index.html), centred on the
 * reserve. Its own tower, card, place categories and airport route are left out: the reserve's model,
 * card, places and routes are this app's own (World.jsx, scene.js, stops.js).
 */
export const C = SITE.at

export const CONFIG = {
  center: C,
  // the city's buildings and trees keep this far off the middle of the plot (m); the rest of the plot
  // is kept clear by `clearOfPlot` below
  towerRadius: 24,
  towerHeight: 190,
  limits: { minZoom: 14.2, maxZoom: 17.2, maxPitch: 70, boundsKm: 4 },
  // real elevation (Sanjay Gandhi National Park's hills): only ground above `base` m rises, so the flat
  // city stays flat
  terrain: { base: 22, exaggeration: 1.15, radius: 10000, farRadius: 28000 },
  // the sun the city is lit and shadowed by (degrees: 0 = north, clockwise; above the horizon): the
  // world's one sun (light.js), so its shadows fall the way the reserve's and the clouds' do
  sun: { azimuth: SUN_AZ, altitude: SUN_EL },
  shadowRadius: 3200,
  waterRadius: 9000,
  // (fewer on touch screens, the phones and tablets, to keep them smooth)
  maxTrees: lite() ? 36000 : 78000,
  hillTrees: lite() ? 12000 : 28000,
  openLandDensity: 260,
}

// the ground's three tones
export const GROUND = { land: '#77ac70', green: '#63a458', paved: '#88ac83', sand: '#d6b77a' }

// metres east / north of `at`
export const offset = ([lng, lat], dx, dy) => [lng + dx / (111320 * Math.cos((lat * Math.PI) / 180)), lat + dy / 111320]

// The plot, in the city's frame (metres east and north of the reserve), a few metres wider all round:
// none of the city's buildings or trees stand on it, so the reserve's own towers and planting do.
const MARGIN = 8
const PLOT_ENU = PLOT.map((p) => rotate(p, SITE.heading))
const inside = (x, y, ring) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
const toEdge = (x, y, ring) => {
  let d = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]
    const [bx, by] = ring[i]
    const [dx, dy] = [bx - ax, by - ay]
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return d
}
export const clearOfPlot = (x, y) => inside(x, y, PLOT_ENU) || toEdge(x, y, PLOT_ENU) < MARGIN
