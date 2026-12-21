// Builds the Location map's 3D model, unlit, for Blender to light (scripts/map/bake.py) and
// scripts/map/pack.mjs to finish: the 25 km square round the reserve from OpenStreetMap (OpenFreeMap's
// tiles) and real elevation, in models-src/map/:
//   source.glb        Terrain_Near / _Mid / _Far (UVs over each one's own square, for its texture),
//                     Buildings_Near (UVs into one lightmap atlas, colour), Buildings_Far (colour, lit
//                     here), Bridges, Water, Casters (the reserve's towers and trees: shadows only)
//   ground-*.png      the ground's colours under each terrain piece (land, parks, roads, water, the plot)
//   trees.bin         every tree's crown, for Blender to instance: x y z, scale x y z, shape, near
//   trees-near.json   the trees that stand in 3D in the app (the rest are painted into the ground)
//   meta.json         the squares, texture sizes and sun
// and, straight into public/map/: labels.json (the localities' names), heights.bin (the ground's
// height every 25 m, for routes and pins) and water-df.png (each water pixel's distance to the shore).
// Map frame: x east, y north, z up (m), origin at the reserve; the glTF is y-up (x, z, −y).
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { Document, NodeIO } from '@gltf-transform/core'
import earcut from 'earcut'
import { MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { createServer } from 'vite'
import { rotate } from '../../src/world/geo.js'
import { SUN, SUN_AZ, SUN_EL } from '../../src/world/light.js'
import { canvas } from './raster.mjs'
import { buildOuter, OUTER } from './outer.mjs'
import { area, elevation, landCover, ORIGIN, polygons, rings, S, surfaceWater, toLocal, vectorTiles } from './tiles.mjs'
import { bbox, inPoly, pip, plantTrees } from './trees.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WORK = `${ROOT}models-src/map/`
const PUBLIC = `${ROOT}public/map/`
mkdirSync(WORK, { recursive: true })
mkdirSync(PUBLIC, { recursive: true })

// the squares (half sides, m): the whole map, and the nearer, sharper pieces of its ground
const R = 12500
const NEAR = 3000
const MID = 7000
// the ground's textures (px), the buildings' lightmap atlas (px), the terrain grid (m)
const TEX = { near: 8192, mid: 8192, far: 4096 }
const ATLAS = 8192
const G = 25
// buildings within this (m) get a lightmap; further off they are lit in their colours here
const LIT = 3000
// the trees standing in 3D in the app (m, give or take the band; see src/world/map/trees.js)
const TREES_3D = { r: 2600, band: 400, count: 48000 }

const T0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a)

// the app's own modules (with their JSON imports) through Vite
const vite = await createServer({ root: ROOT, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const { SITE } = await vite.ssrLoadModule('/src/data/content.js')
const { PLOT, SOLIDS, forest, siteGeoJSON } = await vite.ssrLoadModule('/src/world/site.js')
const { enu } = await vite.ssrLoadModule('/src/world/stops.js')
await vite.close()

const ll = ([lng, lat]) => {
  const r = (lat * Math.PI) / 180
  return toLocal((lng + 180) / 360, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2)
}
// nothing of the city's on the plot, or within 8 m of it: the reserve's own towers and planting stand there
const PLOT_ENU = PLOT.map((p) => rotate(p, SITE.heading))
const segDist = (x, y, [ax, ay], [bx, by]) => {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}
const clear = (x, y) => pip(x, y, PLOT_ENU) || PLOT_ENU.some((p, i) => segDist(x, y, p, PLOT_ENU[(i + 1) % PLOT_ENU.length]) < 8)
const hash = (x, y) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return s - Math.floor(s)
}

/* ================================================================ the data */
log('tiles')
const tiles = await vectorTiles(14, R)
const F = { buildings: [], water: [], waterway: [], landuse: [], landcover: [], park: [], aeroway: [], runway: [], roads: [], places: new Map() }
for (const t of tiles) {
  const L = t.vt.layers
  const n = 2 ** t.z
  // the tile's own square (m), whose edges are where its polygons were cut
  const [x0, y1] = toLocal(t.x / n, t.y / n)
  const [x1, y0] = toLocal((t.x + 1) / n, (t.y + 1) / n)
  const edge = { x0, x1, y0, y1 }
  const each = (name, fn) => {
    const layer = L[name]
    if (layer) for (let i = 0; i < layer.length; i++) fn(layer.feature(i))
  }
  each('building', (f) => {
    if (f.type !== 3 || f.properties.hide_3d) return
    for (const poly of polygons(rings(t, f, true))) {
      const a = area(poly[0])
      if (a < 12 || a > 60000) continue
      F.buildings.push({ poly, rh: f.properties.render_height, mh: f.properties.render_min_height || 0 })
    }
  })
  // the water that shows: not pools, nor what runs underground, nor what is only there in the rains
  each('water', (f) => {
    const p = f.properties
    if (f.type !== 3 || p.class === 'swimming_pool' || p.brunnel === 'tunnel' || p.intermittent) return
    for (const poly of polygons(rings(t, f, true))) F.water.push(Object.assign(poly, { big: ['ocean', 'river'].includes(p.class), edge, cls: p.class, wid: p.id }))
  })
  // and the rivers, canals and streams in the open (the drains and nallahs are left out: drawn as
  // water they ran bright lines through the town)
  each('waterway', (f) => {
    const p = f.properties
    // (strict: the rivers and canals only, no streams in the forest)
    const kinds = process.env.MAP_WATER === 'strict' ? ['river', 'canal'] : ['river', 'canal', 'stream']
    if (f.type === 2 && kinds.includes(p.class) && p.brunnel !== 'tunnel' && !p.intermittent) F.waterway.push(...rings(t, f, false))
  })
  for (const name of ['landuse', 'landcover', 'park'])
    each(name, (f) => {
      if (f.type !== 3) return
      for (const poly of polygons(rings(t, f, true))) F[name].push(Object.assign(poly, { cls: f.properties.class, sub: f.properties.subclass }))
    })
  each('aeroway', (f) => {
    if (f.type === 3) for (const poly of polygons(rings(t, f, true))) F.aeroway.push(poly)
    if (f.type === 2 && ['runway', 'taxiway'].includes(f.properties.class)) F.runway.push(...rings(t, f, false))
  })
  each('transportation', (f) => {
    if (f.type !== 2) return
    const p = f.properties
    for (const line of rings(t, f, false)) F.roads.push({ line, cls: p.class, brunnel: p.brunnel, ramp: p.ramp, oneway: p.oneway | 0 })
  })
  each('place', (f) => {
    const p = f.properties
    if (f.type !== 1 || !['suburb', 'neighbourhood', 'quarter', 'town', 'village', 'city'].includes(p.class)) return
    const name = p['name:en'] || p['name:latin'] || p.name
    const [pt] = rings(t, f, false)[0]
    if (name && Math.max(Math.abs(pt[0]), Math.abs(pt[1])) < R && !F.places.has(name)) F.places.set(name, { name, cls: p.class, x: Math.round(pt[0]), y: Math.round(pt[1]) })
  })
}
/*
 * Only the water that is there. OpenStreetMap maps as lakes and ponds a great deal that isn't open
 * water: the salt pans and mudflats of Bhayandar and Mira Road, quarries and clearings in the hills,
 * tanks and pits in the town. So each lake, pond and dock is checked against the satellites' own
 * record (the JRC's Global Surface Water: where Landsat has seen water, 1984-2021) and kept only where
 * at least WET_SHARE of it was water at least WET_OFTEN of the time; and the tiny ones (tanks, pits,
 * basins) are left out whatever. A lake is judged whole, every tile's piece of it together. The sea
 * and the rivers stay: the rivers are real channels, the wide ones confirmed, the narrow ones (the
 * Dahisar's 20 to 30 m, say) too fine for the satellites' 30 m to see. The large lakes that aren't
 * water are salt pans and wet flats: they get a ground of their own (`saltpan`), not water's.
 */
// (MAP_WATER=strict: no water inland at all; see below)
const STRICT_WATER = process.env.MAP_WATER === 'strict'
const SMALL_WATER = 5000
const WET_OFTEN = 0.4
const WET_SHARE = 0.3
const SALT_PAN = 50000
const BIG_WATER = 500000
const occ = await surfaceWater(13, OUTER.half)
// and what really covers the ground, every 10 m (ESA WorldCover: see tiles.mjs)
const cover = await landCover(OUTER.half)
F.saltpan = []
{
  const groups = new Map()
  F.water.forEach((w, i) => {
    const k = w.wid ?? `piece-${i}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(w)
  })
  const wetShare = (ws, a) => {
    const step = Math.max(15, Math.sqrt(a / 4000))
    let inside = 0
    let wet = 0
    for (const w of ws) {
      const bb = (w.bb ??= bbox(w[0]))
      for (let y = bb[1] + step / 2; y < bb[3]; y += step)
        for (let x = bb[0] + step / 2; x < bb[2]; x += step) {
          if (!inPoly(x, y, w)) continue
          inside++
          if (occ(x, y) >= WET_OFTEN) wet++
        }
    }
    return inside ? wet / inside : 0
  }
  // the share of it the satellites see as woods (WorldCover's trees or mangroves)
  const woodShare = (ws, a) => {
    const step = Math.max(15, Math.sqrt(a / 4000))
    let inside = 0
    let wood = 0
    for (const w of ws) {
      const bb = (w.bb ??= bbox(w[0]))
      for (let y = bb[1] + step / 2; y < bb[3]; y += step)
        for (let x = bb[0] + step / 2; x < bb[2]; x += step) {
          if (!inPoly(x, y, w)) continue
          inside++
          const c = cover(x, y)
          if (c === 10 || c === 95) wood++
        }
    }
    return inside ? wood / inside : 0
  }
  // With MAP_WATER=strict (the client's rule, should they want it, Dec 2026): water only in the sea,
  // the creek and the rivers, never on the land or in the forest: no lake, pond or reservoir inland,
  // real or not. A lake is kept only where it is a piece of the creek (OpenStreetMap draws some of the
  // Bhayandar creek as lakes): touching the sea or a river, and water to the satellites. A river is
  // kept where it is a channel of some size, or joins the sea or the creek; the scraps of stream in the
  // hills go. Without it, every lake the satellites see as water stays.
  const open = F.water.filter((w) => w.big)
  const openCells = new Map()
  for (const p of open) {
    const bb = (p.bb ??= bbox(p[0]))
    for (let gx = Math.floor(bb[0] / 500); gx <= Math.floor(bb[2] / 500); gx++)
      for (let gy = Math.floor(bb[1] / 500); gy <= Math.floor(bb[3] / 500); gy++) {
        const k = `${gx},${gy}`
        if (!openCells.has(k)) openCells.set(k, [])
        openCells.get(k).push(p)
      }
  }
  const inOpen = (x, y, self) => (openCells.get(`${Math.floor(x / 500)},${Math.floor(y / 500)}`) ?? []).some((p) => !self.includes(p) && x > p.bb[0] - 1 && x < p.bb[2] + 1 && y > p.bb[1] - 1 && y < p.bb[3] + 1 && inPoly(x, y, p))
  const joinsOpen = (ws) => ws.some((w) => w[0].some(([x, y], i) => i % 2 === 0 && [[0, 0], [25, 0], [-25, 0], [0, 25], [0, -25]].some(([dx, dy]) => inOpen(x + dx, y + dy, ws))))
  const kept = []
  const counts = { tiny: 0, dry: 0, saltpan: 0, inland: 0, wooded: [] }
  for (const ws of groups.values()) {
    const a = ws.reduce((sum, w) => sum + area(w[0]), 0)
    if (ws[0].cls === 'ocean') {
      kept.push(...ws)
      continue
    }
    if (ws[0].cls === 'river') {
      if (!STRICT_WATER || a >= 20000 || joinsOpen(ws)) kept.push(...ws)
      else counts.tiny++
      continue
    }
    if (a < SMALL_WATER) {
      counts.tiny++
      continue
    }
    if (STRICT_WATER && !joinsOpen(ws)) {
      counts.inland++
      continue
    }
    // a large one is judged piece by piece (each tile's): OpenStreetMap draws some of the creek and
    // its mudflats as one "lake", and judged whole its open water went with the flats
    const parts = a >= BIG_WATER ? ws.map((w) => [w]) : [ws]
    let dry = 0
    for (const part of parts) {
      const pa = part.reduce((sum, w) => sum + area(w[0]), 0)
      if (wetShare(part, pa) >= WET_SHARE) {
        kept.push(...part)
        continue
      }
      dry++
      // (a dry piece under the trees is just the forest: one cut square by a tile's edge, in the
      // national park, came out a grey square without a tree)
      if (pa >= SALT_PAN && woodShare(part, pa) < 0.4) F.saltpan.push(...part)
      else if (pa >= SALT_PAN) counts.wooded.push(part[0].bb.map(Math.round).join(' '))
    }
    if (dry === parts.length) counts.dry++
    if (dry && a >= SALT_PAN) counts.saltpan++
  }
  F.water = kept
  if (counts.wooded.length) log(`water: ${counts.wooded.length} dry pieces under the trees left as forest, not salt pan (${counts.wooded.join('; ')})`)
  log(`water: kept ${groups.size - counts.tiny - counts.dry - counts.inland} of ${groups.size} bodies; left out ${counts.inland} inland lakes and ponds, ${counts.tiny} tiny and ${counts.dry} the satellites never saw as water`)
}
log(`features: ${F.buildings.length} buildings, ${F.water.length} water, ${F.roads.length} road lines, ${F.places.size} places`)

/* ================================================================ the ground's height */
// Real elevation (terrarium, ~19 m), cleaned (a 3×3 median, then a light blur), and lifted as the
// city's was: only ground above BASE m rises, with a soft knee, so the flat city, its roads and the
// coast stay flat and the hills (the national park's) stand up. Lakes in the hills are levelled.
log('elevation')
const BASE = 22
const sample = await elevation(13, R)
const N = Math.round((2 * R) / G) + 1
const at = (ix, iy) => iy * N + ix
const raw = new Float32Array(N * N)
for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) raw[at(ix, iy)] = Math.max(0, Math.min(700, sample(-R + ix * G, -R + iy * G)))
const med = new Float32Array(N * N)
const w = new Float32Array(9)
for (let iy = 0; iy < N; iy++)
  for (let ix = 0; ix < N; ix++) {
    let k = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) w[k++] = raw[at(Math.min(N - 1, Math.max(0, ix + dx)), Math.min(N - 1, Math.max(0, iy + dy)))]
    w.sort()
    med[at(ix, iy)] = w[4]
  }
const lifted = new Float32Array(N * N)
for (let iy = 0; iy < N; iy++)
  for (let ix = 0; ix < N; ix++) {
    const i = at(ix, iy)
    const b = ix > 0 && iy > 0 && ix < N - 1 && iy < N - 1 ? med[i] * 0.4 + (med[i - 1] + med[i + 1] + med[i - N] + med[i + N]) * 0.1 + (med[i - N - 1] + med[i - N + 1] + med[i + N - 1] + med[i + N + 1]) * 0.05 : med[i]
    const h = Math.max(0, b - BASE)
    lifted[i] = ((h * h) / (h + 30)) * 1.15
  }
// the lakes: their grid points, from the water's shapes painted at the grid's own spacing
{
  const cv = canvas(R + G / 2, N)
  cv.fill(F.water, '#fff')
  const img = await cv.render('#000')
  const lake = (ix, iy) => img[((N - 1 - iy) * N + ix) * 3] > 127
  for (let pass = 0; pass < 4; pass++) {
    const src = lifted.slice()
    for (let iy = 2; iy < N - 2; iy++)
      for (let ix = 2; ix < N - 2; ix++) {
        const i = at(ix, iy)
        if (!lake(ix, iy) || src[i] <= 0) continue
        let lo = src[i]
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (lake(ix + dx, iy + dy)) lo = Math.min(lo, src[at(ix + dx, iy + dy)])
        lifted[i] = lo
      }
  }
}
function groundZ(x, y) {
  const fx = (x + R) / G
  const fy = (y + R) / G
  const ix = Math.min(N - 2, Math.max(0, Math.floor(fx)))
  const iy = Math.min(N - 2, Math.max(0, Math.floor(fy)))
  const u = Math.min(1, Math.max(0, fx - ix))
  const v = Math.min(1, Math.max(0, fy - iy))
  const i = at(ix, iy)
  return (lifted[i] * (1 - u) + lifted[i + 1] * u) * (1 - v) + (lifted[i + N] * (1 - u) + lifted[i + N + 1] * u) * v
}
/*
 * The water's levels. Laid on the ground point by point, a lake or river climbed its banks where the
 * elevation data runs up them (some pieces tilted by 20 m and more). So the sea is at sea level; a
 * lake or pond is flat, at the low end of its shore; and a river keeps its fall but each point takes
 * the lowest bank near it (`REACH`). Then the ground under all of it is cut down to just below the
 * water, so no bank or bump shows through. `w.z` holds each ring point's level, as the rings run.
 */
const REACH = 150
{
  const groups = new Map()
  F.water.forEach((w, i) => {
    const k = w.wid ?? `piece-${i}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(w)
  })
  for (const ws of groups.values()) {
    const cls = ws[0].cls
    if (cls === 'ocean') {
      for (const w of ws) w.z = w.map((r) => r.map(() => 0))
      continue
    }
    const pts = ws.flatMap((w) => w.flat()).map(([x, y]) => [x, y, groundZ(x, y)])
    if (cls === 'river' || cls === 'dock') {
      const cell = new Map()
      const key = (x, y) => `${Math.floor(x / REACH)},${Math.floor(y / REACH)}`
      for (const q of pts) {
        const k = key(q[0], q[1])
        if (!cell.has(k)) cell.set(k, [])
        cell.get(k).push(q)
      }
      const lowest = (x, y) => {
        const [cx, cy] = [Math.floor(x / REACH), Math.floor(y / REACH)]
        let lo = Infinity
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++)
            for (const q of cell.get(`${cx + dx},${cy + dy}`) ?? []) if (q[2] < lo && Math.hypot(q[0] - x, q[1] - y) <= REACH) lo = q[2]
        return lo
      }
      for (const w of ws) w.z = w.map((r) => r.map(([x, y]) => lowest(x, y)))
    } else {
      const zs = pts.map((q) => q[2]).sort((a, b) => a - b)
      const level = zs[Math.floor(zs.length * 0.1)]
      for (const w of ws) w.z = w.map((r) => r.map(() => level))
    }
  }
  // The ground under the water, cut to just below the water's own surface: each water triangle (as
  // the water mesh will have them) gives every grid point within a cell of it its height there (on
  // the triangle, or its lowest corner just off it), the lowest kept. Every corner of every grid cell
  // the water touches is cut, not only the points inside it: a river narrower than the grid (the
  // Dahisar, 20 to 30 m, on 25 m) holds no point of its own, and the ground stretched across it from
  // bank to bank rose through the water in patches. Cut a little deeper than the ground's
  // simplification can lift it back (0.3 m).
  const surface = new Float32Array(N * N).fill(Infinity)
  for (const w of F.water) {
    const flat = []
    const zs = []
    const holes = []
    w.forEach((r, ri) => {
      if (ri) holes.push(flat.length / 2)
      r.forEach((q, k) => {
        flat.push(q[0], q[1])
        zs.push(w.z[ri][k])
      })
    })
    const tri = earcut(flat, holes, 2)
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]]
      const [ax, ay, bx, by, cx, cy] = [flat[2 * a], flat[2 * a + 1], flat[2 * b], flat[2 * b + 1], flat[2 * c], flat[2 * c + 1]]
      const [az, bz, cz] = [zs[a], zs[b], zs[c]]
      const low = Math.min(az, bz, cz)
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      const ix0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) + R) / G) - 1)
      const ix1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx, cx) + R) / G) + 1)
      const iy0 = Math.max(0, Math.floor((Math.min(ay, by, cy) + R) / G) - 1)
      const iy1 = Math.min(N - 1, Math.ceil((Math.max(ay, by, cy) + R) / G) + 1)
      for (let iy = iy0; iy <= iy1; iy++)
        for (let ix = ix0; ix <= ix1; ix++) {
          const [x, y] = [ix * G - R, iy * G - R]
          let z = null
          if (Math.abs(det) > 1e-9) {
            const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det
            const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
            if (u >= 0 && v >= 0 && u + v <= 1) z = u * az + v * bz + (1 - u - v) * cz
          }
          // just off it (within a cell and a half): its lowest corner; further off, not this one's
          if (z === null) {
            const off = Math.min(segDist(x, y, [ax, ay], [bx, by]), segDist(x, y, [bx, by], [cx, cy]), segDist(x, y, [cx, cy], [ax, ay]))
            if (off > G * 1.5) continue
            z = low
          }
          const i = at(ix, iy)
          if (z < surface[i]) surface[i] = z
        }
    }
  }
  let cut = 0
  for (let i = 0; i < N * N; i++) {
    if (surface[i] === Infinity || lifted[i] <= surface[i] - 0.7) continue
    lifted[i] = Math.max(0, surface[i] - 0.7)
    cut++
  }
  log(`water: levelled, the ground cut below it at ${cut} points`)
}
// the water's level near a point (bridges stand clear of it)
const waterNear = (x, y) => {
  let best = null
  let bd = Infinity
  for (const w of F.water) {
    const bb = (w.bb ??= bbox(w[0]))
    if (x < bb[0] - 200 || x > bb[2] + 200 || y < bb[1] - 200 || y > bb[3] + 200) continue
    w.forEach((r, ri) =>
      r.forEach(([px, py], k) => {
        const d = (px - x) ** 2 + (py - y) ** 2
        if (d < bd) [bd, best] = [d, w.z[ri][k]]
      }),
    )
  }
  return best ?? 0
}
// for the app: decimetres, every 25 m, south row first
{
  const dm = new Uint16Array(N * N)
  for (let i = 0; i < N * N; i++) dm[i] = Math.round(lifted[i] * 10)
  const head = Buffer.from(JSON.stringify({ n: N, step: G, half: R }))
  const len = Buffer.alloc(4)
  len.writeUInt32LE(head.length)
  const pad = Buffer.alloc((4 - ((4 + head.length) % 4)) % 4)
  writeFileSync(`${PUBLIC}heights.bin`, gzipSync(Buffer.concat([len, head, pad, Buffer.from(dm.buffer)]), { level: 9 }))
}

/* ================================================================ the glTF */
const doc = new Document()
const buffer = doc.createBuffer()
const scene = doc.createScene('Map')
// map frame (z up) → glTF (y up)
const yUp = (v) => {
  const o = new Float32Array(v.length)
  for (let i = 0; i < v.length; i += 3) {
    o[i] = v[i]
    o[i + 1] = v[i + 2]
    o[i + 2] = -v[i + 1]
  }
  return o
}
function addMesh(name, { pos, idx, nrm, uv, col }) {
  const prim = doc.createPrimitive()
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  prim.setAttribute('POSITION', acc('VEC3', yUp(pos)))
  if (nrm) prim.setAttribute('NORMAL', acc('VEC3', yUp(nrm)))
  if (uv) prim.setAttribute('TEXCOORD_0', acc('VEC2', uv))
  if (col) prim.setAttribute('COLOR_0', acc('VEC3', col))
  prim.setIndices(acc('SCALAR', idx))
  const mesh = doc.createMesh(name).addPrimitive(prim)
  scene.addChild(doc.createNode(name).setMesh(mesh))
  log(`${name}: ${pos.length / 3} vertices, ${idx.length / 3} triangles`)
}

/* ================================================================ the terrain */
// One grid, split into its three squares (each with UVs over its own square, for its own texture),
// each thinned where the ground is flat (the city's plain is a handful of triangles) with its edges
// kept, so the pieces meet without a crack.
log('terrain')
await MeshoptSimplifier.ready
for (const [name, lo, hi, half] of [
  ['Terrain_Near', 0, NEAR, NEAR],
  ['Terrain_Mid', NEAR, MID, MID],
  ['Terrain_Far', MID, R, R],
]) {
  const remap = new Int32Array(N * N).fill(-1)
  const P = []
  const I = []
  const vert = (ix, iy) => {
    const i = at(ix, iy)
    if (remap[i] < 0) {
      remap[i] = P.length / 3
      P.push(-R + ix * G, -R + iy * G, lifted[i])
    }
    return remap[i]
  }
  for (let iy = 0; iy < N - 1; iy++)
    for (let ix = 0; ix < N - 1; ix++) {
      const m = Math.max(Math.abs(-R + (ix + 0.5) * G), Math.abs(-R + (iy + 0.5) * G))
      if (m < lo || m >= hi) continue
      const a = vert(ix, iy)
      const b = vert(ix + 1, iy)
      const c = vert(ix, iy + 1)
      const d = vert(ix + 1, iy + 1)
      // (split along the flatter diagonal: no zig-zag ridges)
      if (Math.abs(lifted[at(ix, iy)] - lifted[at(ix + 1, iy + 1)]) < Math.abs(lifted[at(ix + 1, iy)] - lifted[at(ix, iy + 1)])) I.push(a, b, d, a, d, c)
      else I.push(a, b, c, b, d, c)
    }
  const pos = new Float32Array(P)
  const [simple] = MeshoptSimplifier.simplify(new Uint32Array(I), pos, 3, 0, 0.3, ['LockBorder', 'ErrorAbsolute'])
  // (only the vertices still used)
  const used = new Int32Array(pos.length / 3).fill(-1)
  const out = []
  const idx = new Uint32Array(simple.length)
  simple.forEach((v, k) => {
    if (used[v] < 0) {
      used[v] = out.length / 3
      out.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])
    }
    idx[k] = used[v]
  })
  const p = new Float32Array(out)
  const uv = new Float32Array((p.length / 3) * 2)
  for (let i = 0; i < p.length / 3; i++) {
    uv[i * 2] = (p[i * 3] + half) / (2 * half)
    uv[i * 2 + 1] = (half - p[i * 3 + 1]) / (2 * half)
  }
  addMesh(name, { pos: p, idx, uv })
}
// A curtain hung 40 m down from the square's edge, in its ground's colour: the outer ring's edge meets
// it a little lower, every 100 m to its 25, and through that hairline step whatever lay under the inner
// ground (its water, drawn over the ground in the app) showed, a pale line along the seam.
{
  const P = []
  const U = []
  const I = []
  const side = (x0, y0, dx, dy) => {
    for (let k = 0; k < N; k++) {
      const [ix, iy] = [x0 + dx * k, y0 + dy * k]
      const [x, y, z] = [-R + ix * G, -R + iy * G, lifted[at(ix, iy)]]
      const v = P.length / 3
      P.push(x, y, z, x, y, z - 40)
      U.push((x + R) / (2 * R), (R - y) / (2 * R), (x + R) / (2 * R), (R - y) / (2 * R))
      if (k) I.push(v - 2, v, v - 1, v, v + 1, v - 1)
    }
  }
  side(0, 0, 1, 0)
  side(N - 1, 0, 0, 1)
  side(N - 1, N - 1, -1, 0)
  side(0, N - 1, 0, -1)
  addMesh('Terrain_Edge', { pos: new Float32Array(P), idx: new Uint32Array(I), uv: new Float32Array(U) })
}

/* ================================================================ the buildings */
// Footprints raised to their height (OpenStreetMap's where it has one; most here have none, so a
// plausible one: mostly four to eight floors, some towers), standing on the ground. The near ones
// get UVs into one lightmap atlas, each building's walls one strip (so their shading runs on round
// the corners) and its roof its bounding box; the far ones are lit here, in their vertex colours.
log('buildings')
const heightOf = (b) => {
  if (b.rh > 6) return Math.min(250, b.rh)
  const c = b.poly[0][0]
  const r = hash(Math.round(c[0]), Math.round(c[1]))
  const a = area(b.poly[0])
  // (small footprints are houses and sheds)
  if (a < 80) return 4 + r * 5
  if (r < 0.55) return 12 + (r / 0.55) * 12
  if (r < 0.88) return 24 + ((r - 0.55) / 0.33) * 21
  return 45 + ((r - 0.88) / 0.12) * 45
}
const WALLS = ['#eceef0', '#e2e6e9', '#d8dde1', '#e6e1d7']
const srgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255)
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const shoelace = (r) => {
  let s = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]
  return s / 2
}
// a flat shape's triangles, each turned to face up
const upward = (flat, tri) => {
  const out = []
  for (let k = 0; k < tri.length; k += 3) {
    const [a, b, c] = [tri[k], tri[k + 1], tri[k + 2]]
    const cross = (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2])
    out.push(...(cross >= 0 ? [a, b, c] : [a, c, b]))
  }
  return out
}
// a ring with its vertices less than `tol` m off the line through their neighbours dropped
// (Douglas–Peucker, from its two most distant points)
function simplifyRing(ring, tol) {
  if (ring.length <= 4 || !tol) return ring
  const keep = new Uint8Array(ring.length)
  const dp = (i, j) => {
    let best = -1
    let at = -1
    for (let k = i + 1; k < j; k++) {
      const d = segDist(ring[k][0], ring[k][1], ring[i], ring[j % ring.length])
      if (d > best) [best, at] = [d, k]
    }
    if (best > tol) {
      keep[at] = 1
      dp(i, at)
      dp(at, j)
    }
  }
  let far = 0
  for (let k = 1; k < ring.length; k++) if (Math.hypot(ring[k][0] - ring[0][0], ring[k][1] - ring[0][1]) > Math.hypot(ring[far][0] - ring[0][0], ring[far][1] - ring[0][1])) far = k
  keep[0] = keep[far] = 1
  dp(0, far)
  dp(far, ring.length)
  const out = ring.filter((_, k) => keep[k])
  return out.length >= 3 ? out : ring
}
const near = []
const far = []
for (const b of F.buildings) {
  const ring = b.poly[0]
  if (ring.some(([x, y]) => clear(x, y))) continue
  const [cx, cy] = ring[0]
  // wholly inside the map's square: none hangs over its edge
  if (ring.some(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) > R - 20)) continue
  // further off, fewer and plainer: sheds and kiosks go, outlines lose their small steps
  const d = Math.hypot(cx, cy)
  const a = area(ring)
  if ((d > 6000 && a < 60) || (d > 9000 && a < 150)) continue
  if (d > LIT) b.poly = b.poly.map((r) => simplifyRing(r, d > 8000 ? 2 : 1))
  b.h = heightOf(b)
  b.z0 = Math.min(...ring.map(([x, y]) => groundZ(x, y)))
  b.colour = srgb(WALLS[Math.floor(hash(cx * 0.37, cy * 0.71) * WALLS.length)])
  ;(Math.hypot(cx, cy) < LIT ? near : far).push(b)
}
// lightmap charts: [w, h] in metres
const charts = near.map((b) => {
  const perim = b.poly.reduce((s, r) => s + r.reduce((t, p, i) => t + Math.hypot(r[(i + 1) % r.length][0] - p[0], r[(i + 1) % r.length][1] - p[1]), 0), 0)
  const bb = bbox(b.poly[0])
  return { b, walls: [perim, b.h - b.mh], roof: [bb[2] - bb[0], bb[3] - bb[1]], bb }
})
// shelf-pack every chart at `k` texels a metre, 3 texels apart; false if they don't fit
function pack(k) {
  const items = []
  for (const c of charts) {
    items.push({ c, part: 'walls', w: Math.ceil(c.walls[0] * k) + 3, h: Math.ceil(c.walls[1] * k) + 3 })
    items.push({ c, part: 'roof', w: Math.ceil(c.roof[0] * k) + 3, h: Math.ceil(c.roof[1] * k) + 3 })
  }
  items.sort((a, b) => b.h - a.h)
  let x = 0
  let y = 0
  let row = 0
  for (const it of items) {
    if (it.w > ATLAS) return false
    if (x + it.w > ATLAS) {
      x = 0
      y += row
      row = 0
    }
    if (y + it.h > ATLAS) return false
    it.x = x + 1.5
    it.y = y + 1.5
    x += it.w
    row = Math.max(row, it.h)
  }
  for (const it of items) it.c[it.part + 'At'] = [it.x, it.y]
  return true
}
let lo = 0.05
let hi = 8
for (let i = 0; i < 20; i++) {
  const mid = (lo + hi) / 2
  if (pack(mid)) lo = mid
  else hi = mid
}
pack(lo)
const TEXELS = lo
log(`lightmap: ${near.length} buildings at ${TEXELS.toFixed(2)} texels a metre`)

function buildingMesh(list, lit) {
  const P = []
  const Nn = []
  const UV = []
  const C = []
  const I = []
  for (const item of list) {
    const b = lit ? item.b : item
    const z0 = b.z0 + b.mh
    const z1 = b.z0 + b.h
    const base = b.colour.map(lin)
    const shade = (nx, ny, nz, z) => {
      if (lit) return base
      const diff = Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2])
      const foot = nz > 0.5 ? 1 : 0.75 + 0.25 * Math.min(1, (z - b.z0) / 7)
      return base.map((c) => c * (0.55 + 0.6 * diff) * foot)
    }
    const v = (x, y, z, n, u, vv) => {
      P.push(x, y, z)
      Nn.push(...n)
      C.push(...shade(...n, z))
      if (lit) UV.push(u / ATLAS, vv / ATLAS)
      return P.length / 3 - 1
    }
    // walls: one strip round each ring
    let run = 0
    b.poly.forEach((ring, ri) => {
      const sgn = Math.sign(shoelace(ring))
      // (outer rings go anticlockwise here, holes clockwise; walls face out of the solid)
      const flip = (ri === 0 ? sgn < 0 : sgn > 0) ? -1 : 1
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]
        const q = ring[(i + 1) % ring.length]
        const len = Math.hypot(q[0] - p[0], q[1] - p[1])
        if (len < 0.05) continue
        const n = [((q[1] - p[1]) / len) * flip, (-(q[0] - p[0]) / len) * flip, 0]
        const [ux, uy] = lit ? item.wallsAt : [0, 0]
        const ua = ux + run * TEXELS
        const ub = ux + (run + len) * TEXELS
        const va = uy + (z1 - z0) * TEXELS
        const a0 = v(p[0], p[1], z0, n, ua, va)
        const a1 = v(q[0], q[1], z0, n, ub, va)
        const a2 = v(q[0], q[1], z1, n, ub, uy)
        const a3 = v(p[0], p[1], z1, n, ua, uy)
        // (each wall's triangles wind round its outward face)
        if (flip > 0) I.push(a0, a1, a2, a0, a2, a3)
        else I.push(a0, a2, a1, a0, a3, a2)
        run += len
      }
    })
    // the roof
    const flat = []
    const holes = []
    b.poly.forEach((ring, ri) => {
      if (ri) holes.push(flat.length / 2)
      for (const p of ring) flat.push(p[0], p[1])
    })
    const first = P.length / 3
    const [rx, ry] = lit ? item.roofAt : [0, 0]
    const bb = lit ? item.bb : null
    for (let k = 0; k < flat.length; k += 2) v(flat[k], flat[k + 1], z1, [0, 0, 1], lit ? rx + (flat[k] - bb[0]) * TEXELS : 0, lit ? ry + (bb[3] - flat[k + 1]) * TEXELS : 0)
    for (const k of upward(flat, earcut(flat, holes, 2))) I.push(first + k)
  }
  return { pos: new Float32Array(P), nrm: new Float32Array(Nn), uv: lit ? new Float32Array(UV) : undefined, col: new Float32Array(C), idx: new Uint32Array(I) }
}
addMesh('Buildings_Near', buildingMesh(charts, true))
addMesh('Buildings_Far', buildingMesh(far, false))
// The near buildings in their last stretch before LIT, for the bake alone: their roofs laid into the
// near ground, as the far ones' are in theirs, for the app's near buildings to sink onto over that
// band, so the city's 3D gives way to its painted ground without an edge (model.js; scripts/map/bake.py).
// Beyond LIT the app has no 3D buildings at all: the far ones are only ever painted (Dec 2026, for TVs).
const PAINT_FROM = LIT - 700
// (each a hair above the building it copies: level with it, the copy's roof stood in the real one's
// shadow, and came out black)
const paint = buildingMesh(near.filter((b) => Math.hypot(...b.poly[0][0]) > PAINT_FROM), false)
for (let i = 2; i < paint.pos.length; i += 3) paint.pos[i] += 0.4
addMesh('Buildings_Paint', paint)

/* ================================================================ the reserve, for its shadows */
// its towers and podium, and the trees on its plot (crowns as hexagons), each an outline raised from
// h0 to h1 m, in the map's metres
const crown = (at, r) => Array.from({ length: 6 }, (_, i) => [at[0] + Math.cos((i / 6) * Math.PI * 2) * r, at[1] + Math.sin((i / 6) * Math.PI * 2) * r])
const reserveCasters = () => [
  ...SOLIDS.map((s) => ({ ring: s.outline.map((p) => enu(...p)), h0: 0, h1: s.top })),
  ...forest().map((t) => ({ ring: crown(enu(...t.at), t.h * 0.28), h0: t.h * 0.4, h1: t.h })),
]
{
  const P = []
  const I = []
  for (const c of reserveCasters()) {
    const z = groundZ(0, 0)
    const n = c.ring.length
    const base = P.length / 3
    for (const [x, y] of c.ring) P.push(x, y, z + c.h0, x, y, z + c.h1)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      I.push(base + 2 * i, base + 2 * j, base + 2 * j + 1, base + 2 * i, base + 2 * j + 1, base + 2 * i + 1)
    }
    const flat = c.ring.flat()
    for (const k of earcut(flat, [], 2)) I.push(base + 2 * k + 1)
    for (const k of earcut(flat, [], 2).reverse()) I.push(base + 2 * k)
  }
  addMesh('Casters', { pos: new Float32Array(P), idx: new Uint32Array(I) })
}

/* ================================================================ roads (for the ground, and bridges) */
const HW = { motorway: 11, trunk: 9, primary: 7, secondary: 5.5, tertiary: 4, minor: 3, service: 2, rail: 2, transit: 2 }
const roads = F.roads.filter((r) => r.brunnel !== 'tunnel' && r.cls in HW)
// bridges over water stand as decks above it (the app draws its water over the ground)
{
  const P = []
  const C = []
  const I = []
  const wet = (x, y) => F.water.some((p) => x > (p.bb ??= bbox(p[0]))[0] && x < p.bb[2] && y > p.bb[1] && y < p.bb[3] && inPoly(x, y, p))
  for (const r of roads) {
    if (r.brunnel !== 'bridge') continue
    // (only what lies inside the map's square: a bridge running off it stops at its edge)
    const L = r.line.filter(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) < R - 10)
    if (L.length < 2 || !L.some(([x, y], i) => i > 0 && wet((x + L[i - 1][0]) / 2, (y + L[i - 1][1]) / 2))) continue
    const hw = HW[r.cls]
    const col = srgb(['motorway', 'trunk'].includes(r.cls) ? '#3a454e' : ['primary', 'secondary'].includes(r.cls) ? '#46525a' : ['rail', 'transit'].includes(r.cls) ? '#55606a' : '#5c6a70').map(lin)
    const base = P.length / 3
    for (let i = 0; i < L.length; i++) {
      const a = L[Math.max(0, i - 1)]
      const b = L[Math.min(L.length - 1, i + 1)]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const nx = -(b[1] - a[1]) / len
      const ny = (b[0] - a[0]) / len
      // on the ground at its ends, and always a little above the water it crosses
      const z = Math.max(groundZ(L[i][0], L[i][1]) + 1.2, waterNear(L[i][0], L[i][1]) + 1.6)
      P.push(L[i][0] + nx * hw, L[i][1] + ny * hw, z, L[i][0] - nx * hw, L[i][1] - ny * hw, z)
      C.push(...col, ...col)
    }
    for (let i = 0; i < L.length - 1; i++) {
      const o = base + 2 * i
      I.push(o, o + 1, o + 3, o, o + 3, o + 2)
    }
  }
  addMesh('Bridges', { pos: new Float32Array(P), col: new Float32Array(C), idx: new Uint32Array(I) })
}

/* ================================================================ the water */
// The big water and the lakes, a little above the ground (the app's water shader draws it). Each
// shape as its tile cut it: they meet edge to edge.
{
  const P = []
  const I = []
  // Each ring cut to the square (its height carried along the cut), not pressed onto its edge: what lay
  // beyond, pressed flat there, made long thin slivers along the seam, over the land, that showed (the
  // app draws water over the ground) as a pale hairline. (The cut's runs along the edge triangulate
  // to nothing, and are left out.)
  const cut = (ring, axis, sign) => {
    const out = []
    const inside = (p) => sign * (p[axis] - sign * R) <= 0
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      if (inside(a)) out.push(a)
      if (inside(a) !== inside(b)) {
        const t = (sign * R - a[axis]) / (b[axis] - a[axis])
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
      }
    }
    return out
  }
  for (const poly of F.water) {
    if (!poly[0].some(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) < R)) continue
    const kept = poly
      .map((r, ri) => [[0, 1], [0, -1], [1, 1], [1, -1]].reduce((ring, [axis, sign]) => (ring.length ? cut(ring, axis, sign) : ring), r.map(([x, y], k) => [x, y, poly.z[ri][k]])))
    if (kept[0].length < 3) continue
    const flat = []
    const holes = []
    const base = P.length / 3
    kept.forEach((r, ri) => {
      if (r.length < 3) return
      if (ri) holes.push(flat.length / 2)
      for (const [x, y, z] of r) {
        flat.push(x, y)
        P.push(x, y, z + 0.15)
      }
    })
    const tri = upward(flat, earcut(flat, holes, 2))
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [base + tri[t], base + tri[t + 1], base + tri[t + 2]]
      const cross = (P[b * 3] - P[a * 3]) * (P[c * 3 + 1] - P[a * 3 + 1]) - (P[b * 3 + 1] - P[a * 3 + 1]) * (P[c * 3] - P[a * 3])
      if (Math.abs(cross) > 0.01) I.push(a, b, c)
    }
  }
  addMesh('Water', { pos: new Float32Array(P), idx: new Uint32Array(I) })
}
// each water pixel's distance to its shore (0..800 m, 6 m a pixel), for the water's depth
{
  const n = 4096
  const cv = canvas(R, n)
  cv.fill(F.water, '#fff')
  const img = await cv.render('#000')
  const INF = 1e20
  const g = new Float64Array(n * n)
  for (let i = 0; i < n * n; i++) g[i] = img[i * 3] > 127 ? INF : 0
  const f = new Float64Array(n)
  const d = new Float64Array(n)
  const vv = new Int32Array(n)
  const zz = new Float64Array(n + 1)
  const pass = (get, set) => {
    for (let q = 0; q < n; q++) f[q] = get(q)
    let k = 0
    vv[0] = 0
    zz[0] = -INF
    zz[1] = INF
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k])
      while (s <= zz[k]) {
        k--
        s = (f[q] + q * q - (f[vv[k]] + vv[k] * vv[k])) / (2 * q - 2 * vv[k])
      }
      k++
      vv[k] = q
      zz[k] = s
      zz[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < n; q++) {
      while (zz[k + 1] < q) k++
      d[q] = (q - vv[k]) ** 2 + f[vv[k]]
    }
    for (let q = 0; q < n; q++) set(q, d[q])
  }
  for (let x = 0; x < n; x++) pass((q) => g[q * n + x], (q, val) => (g[q * n + x] = val))
  for (let y = 0; y < n; y++) pass((q) => g[y * n + q], (q, val) => (g[y * n + q] = val))
  const out = Buffer.alloc(n * n)
  const mpp = (2 * R) / n
  for (let i = 0; i < n * n; i++) out[i] = Math.min(255, ((Math.sqrt(g[i]) * mpp) / 800) * 255)
  await sharp(out, { raw: { width: n, height: n, channels: 1 } }).png({ compressionLevel: 9 }).toFile(`${PUBLIC}water-df.png`)
}

/* ================================================================ the trees */
log('trees')
const greens = []
for (const p of F.landcover) {
  if (['pitch', 'playground', 'golf_course', 'track'].includes(p.sub)) continue
  if (['wood', 'forest'].includes(p.cls)) greens.push({ poly: p, density: 32, kind: 'wood' })
  else if (p.cls === 'wetland') greens.push({ poly: p, density: 45, kind: 'wood' })
  else if (p.cls === 'scrub') greens.push({ poly: p, density: 90, kind: 'park' })
  else if (p.cls === 'grass') greens.push({ poly: p, density: ['park', 'garden'].includes(p.sub) ? 70 : 170, kind: 'park' })
}
for (const p of F.park) greens.push({ poly: p, density: 70, kind: 'park' })
for (const p of F.landuse) {
  if (p.cls === 'residential') greens.push({ poly: p, density: 230, kind: 'yard' })
  else if (['school', 'university', 'college', 'hospital', 'cemetery', 'kindergarten'].includes(p.cls)) greens.push({ poly: p, density: 150, kind: 'yard' })
}
const STREET = new Set(['primary', 'secondary', 'tertiary', 'minor'])
let trees = plantTrees({
  buildings: F.buildings,
  roads: roads.map((r) => ({ line: r.line, hw: HW[r.cls], street: STREET.has(r.cls) && !r.brunnel && !r.ramp })),
  // (no trees in the water, nor on the salt pans)
  water: [...F.water, ...F.saltpan],
  greens,
  groundZ,
  clear,
  radius: R - 100,
  // the woods, mangroves and scrub where the satellites see them
  cover,
  coverSpacing: 330,
  // (all of them near the reserve, a third of them 10 km off: there each is a speck)
  thin: (d) => Math.max(0.33, 1 - Math.max(0, d - 3000) / 10500),
})
const nearTree = (t) => Math.hypot(t.x, t.y) < TREES_3D.r + (t.seed - 0.5) * 2 * TREES_3D.band
// thinned evenly to about TREES_3D.count standing in 3D (the city kept a quarter of what it planted)
// (all of them: the far ones too, and the outer ring's likewise, so the forest runs on alike: outer.mjs)
const treeKeep = Math.min(1, TREES_3D.count / trees.filter(nearTree).length)
trees = trees.filter((t) => hash(t.x * 1.7, t.y * 2.3) < treeKeep)
// each crown as Blender instances it: a round crown (an icosphere) or a cone, scaled; `near` ones
// stand in 3D in the app, so they only cast shadows in the bake
{
  const out = new Float32Array(trees.length * 8)
  trees.forEach((t, i) => {
    let c
    if (t.sp === 2) c = [t.x, t.y, t.z + t.h * 0.2, t.r * 0.85, t.r * 0.85, t.h * 0.8, 1]
    else if (t.sp === 0) c = [t.x, t.y, t.z + t.h - t.r * 0.92, t.r, t.r, t.r * 0.92, 0]
    else if (t.sp === 1) c = [t.x, t.y, t.z + t.h - t.r * 1.45, t.r * 0.72, t.r * 0.72, t.r * 1.45, 0]
    else c = [t.x, t.y, t.z + t.h - t.r * 0.18, t.r, t.r, t.r * 0.3, 0]
    out.set([...c, nearTree(t) ? 1 : 0], i * 8)
  })
  writeFileSync(`${WORK}trees.bin`, Buffer.from(out.buffer))
  writeFileSync(`${WORK}trees-near.json`, JSON.stringify(trees.filter(nearTree).map((t) => [+t.x.toFixed(2), +t.y.toFixed(2), +t.z.toFixed(2), +t.r.toFixed(2), +t.h.toFixed(2), +t.seed.toFixed(3), t.sp])))
  log(`${trees.length} trees, ${trees.filter(nearTree).length} of them in 3D`)
}

/* ================================================================ the ground's colours */
// A natural look, as Rustomjee's and Rivali's maps have (not a map's flat fills): dry grass and earth
// for open ground, pale concrete where the city is built up, soft greens for parks, woods and
// mangroves, sandy shores, slate roads without a map's casings (dashes down the highways only), and the
// reserve's own plot. Blender mottles all of it (scripts/map/bake.py).
const C = {
  land: '#9aa587',
  urban: '#c4c1b6',
  works: '#bab7af',
  green: '#6c8d5c',
  wetland: '#5d7f69',
  // salt pans and wet flats, as the satellites show them: grey-brown, flat
  saltpan: '#8e8f80',
  farm: '#a2a878',
  sand: '#d6c49a',
  shore: '#dccb9f',
  water: '#4fb8c8',
  // (streams show little under the trees: a thin, quiet line)
  stream: '#6aa9a8',
  airfield: '#a9ad9c',
  runway: '#5e6468',
  minor: '#8a8f93',
  street: '#7a8086',
  major: '#5a636b',
  trunk: '#4a5560',
  rail: '#6f7478',
  dash: '#eef1f2',
}
/*
 * The ground's own cover under a square of half side `half` m, as an image `size` px across: each
 * WorldCover class in a colour of its own. Its 10 m squares would show as steps, so the shapes are
 * smoothed, not the colours: each class's extent is blurred over some 8 m and every point takes the
 * class strongest there, which rounds the woods, fields and flats into the outlines they have; then
 * a light blur softens the edges between them.
 */
const COVER_COLOUR = {
  0: C.land,
  10: '#5d7f52',
  20: '#8a9a68',
  30: '#a3ab7f',
  40: '#a8ac7d',
  50: '#bdb9ae',
  60: '#a49f8c',
  70: '#e9e9e9',
  // (water to the satellites but not ours, the sea's, the creek's or a river's: salt pans and wet
  // flats, lake beds in the forest: laid in a muted green-grey that blends with the land round them,
  // never a blue that would read as water)
  80: '#7b8f74',
  90: '#6f8c74',
  95: '#4d7259',
  100: '#a9a88a',
}
const COVER_RGB = Object.fromEntries(Object.entries(COVER_COLOUR).map(([k, h]) => [k, [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))]))
async function coverImage(half, size, at = null) {
  const step = at ?? Math.max(2.5, Math.min(6, (2 * half) / size))
  const n = Math.round((2 * half) / step)
  const cls = new Uint8Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cls[j * n + i] = cover(-half + (i + 0.5) * step, half - (j + 0.5) * step)
  // each class's extent, blurred
  const present = [...new Set(cls)]
  const best = new Uint8Array(n * n)
  const winner = new Uint8Array(n * n)
  const mask = Buffer.alloc(n * n)
  for (const c of present) {
    for (let k = 0; k < n * n; k++) mask[k] = cls[k] === c ? 255 : 0
    // (one channel in, one channel out: sharp would otherwise hand back three, and the rows slip)
    const soft = await sharp(mask, { raw: { width: n, height: n, channels: 1 }, limitInputPixels: false }).blur(8 / step).extractChannel(0).raw().toBuffer()
    if (soft.length !== n * n) throw new Error(`cover mask: ${soft.length} bytes for ${n * n}`)
    for (let k = 0; k < n * n; k++)
      if (soft[k] > best[k]) {
        best[k] = soft[k]
        winner[k] = c
      }
  }
  const buf = Buffer.alloc(n * n * 3)
  for (let k = 0; k < n * n; k++) {
    const rgb = COVER_RGB[winner[k]] ?? COVER_RGB[0]
    buf[k * 3] = rgb[0]
    buf[k * 3 + 1] = rgb[1]
    buf[k * 3 + 2] = rgb[2]
  }
  const sigma = 1.5 / ((2 * half) / size)
  const out = sharp(buf, { raw: { width: n, height: n, channels: 3 }, limitInputPixels: false }).resize(size, size, { kernel: 'cubic' })
  return (sigma >= 0.3 ? sharp(await out.raw().toBuffer(), { raw: { width: size, height: size, channels: 3 }, limitInputPixels: false }).blur(sigma) : out).png().toBuffer()
}
const site = siteGeoJSON().features
const siteOf = (kind) => site.filter((f) => f.properties.kind === kind)
// The sea's shore, as a band of sand: its outline, less the edges where its tiles cut it, and less
// where it meets more water (the creek's own shape, say, which ran a stripe of sand across open
// water). Rivers and creeks get none: their banks are walls, mangroves and greenery, not beaches.
const wetCells = new Map()
for (const p of F.water) {
  const bb = (p.bb ??= bbox(p[0]))
  for (let gx = Math.floor(bb[0] / 500); gx <= Math.floor(bb[2] / 500); gx++)
    for (let gy = Math.floor(bb[1] / 500); gy <= Math.floor(bb[3] / 500); gy++) {
      const k = `${gx},${gy}`
      if (!wetCells.has(k)) wetCells.set(k, [])
      wetCells.get(k).push(p)
    }
}
const wetAt = (x, y) => (wetCells.get(`${Math.floor(x / 500)},${Math.floor(y / 500)}`) ?? []).some((p) => x > p.bb[0] && x < p.bb[2] && y > p.bb[1] && y < p.bb[3] && inPoly(x, y, p))
const shoreLines = () => {
  const out = []
  for (const p of F.water) {
    if (p.cls !== 'ocean') continue
    const e = p.edge
    const inner = (a, b) => {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const [nx, ny] = [(-(b[1] - a[1]) / len) * 15, ((b[0] - a[0]) / len) * 15]
      return wetAt(mx + nx, my + ny) && wetAt(mx - nx, my - ny)
    }
    const cut = (a, b) => (a[0] === b[0] && (a[0] === e.x0 || a[0] === e.x1)) || (a[1] === b[1] && (a[1] === e.y0 || a[1] === e.y1)) || inner(a, b)
    for (const r of p) {
      let run = []
      for (let i = 0; i <= r.length; i++) {
        const a = r[i % r.length]
        const b = r[(i + 1) % r.length]
        if (!run.length) run.push(a)
        if (i === r.length || cut(a, b)) {
          if (run.length > 1) out.push(run)
          run = []
        } else run.push(b)
      }
    }
  }
  return out
}
const shores = shoreLines()
const byClass = (list, ...names) => list.filter((r) => names.includes(r.cls)).map((r) => r.line)
for (const [piece, half] of [
  ['near', NEAR],
  ['mid', MID],
  ['far', R],
]) {
  log(`ground-${piece}`)
  const cv = canvas(half, TEX[piece])
  // The ground is what the satellites see on it (coverImage, under everything); OpenStreetMap's
  // zones (residential, wood, farmland and the like, drawn by hand and often loosely) no longer paint
  // over it. Only the parks are laid on, lightly (the town's small gardens read as built-up at 10 m),
  // and the beaches.
  cv.fill(F.park, C.green, 0.45)
  cv.fill(F.landcover.filter((p) => p.cls === 'sand'), C.sand, 0.9)
  cv.stroke(shores, C.shore, 34, { blur: 8 })
  // (the streams first, so a river's own centre line doesn't show across its water)
  cv.stroke(F.waterway, C.stream, 4, { opacity: 0.8 })
  cv.fill(F.water, C.water)
  cv.fill(F.aeroway, C.airfield)
  cv.stroke(F.runway, C.runway, 45, { cap: 'butt' })
  cv.stroke(byClass(roads, 'service'), C.minor, 3, { opacity: 0.7 })
  cv.stroke(byClass(roads, 'minor'), C.minor, 4.5, { opacity: 0.85 })
  cv.stroke(byClass(roads, 'tertiary'), C.street, 6.5, { opacity: 0.9 })
  for (const [cls, width, color] of [
    ['secondary', 8.5, C.street],
    ['primary', 11, C.major],
    ['trunk', 15, C.trunk],
    ['motorway', 19, C.trunk],
  ])
    cv.stroke(byClass(roads, cls), color, width)
  cv.stroke(byClass(roads, 'motorway', 'trunk'), C.dash, 0.7, { opacity: 0.6, dash: [5, 9], cap: 'butt' })
  cv.stroke(byClass(roads, 'rail', 'transit'), C.rail, 3.5)
  // the reserve's plot, as the map drew it
  const polys = (kind) => siteOf(kind).map((f) => f.geometry.coordinates.map((r) => r.map(ll)))
  const lines = (kind) => siteOf(kind).map((f) => f.geometry.coordinates.map(ll))
  cv.fill(polys('plot'), '#d6cfb9')
  cv.fill(polys('court'), '#cfc7b2')
  cv.fill(polys('pond'), '#55c0cc')
  cv.stroke(lines('drive'), '#ffffff', 7)
  cv.stroke(lines('track'), '#c97a52', 3.5)
  cv.stroke(polys('plot').map((p) => p[0]), '#e8742f', 2.5, { opacity: 0.85 })
  const img = await cv.render(C.land, await coverImage(half, TEX[piece]))
  await sharp(img, { raw: { width: TEX[piece], height: TEX[piece], channels: 3 } }).png({ compressionLevel: 6 }).toFile(`${WORK}ground-${piece}.png`)
}

/* ================================================================ the outer ring */
// the land round the square out to the airport, far lighter (see outer.mjs)
const outer = await buildOuter({ R, innerGround: groundZ, treeKeep, occ, cover, coverImage, addMesh, upward, C, sun: { azimuth: SUN_AZ, elevation: SUN_EL }, strict: STRICT_WATER, log, WORK, PUBLIC })

/* ================================================================ the rest */
// (a place the inner square's tiles and the ring's both name is kept once, as the inner square has it)
writeFileSync(`${PUBLIC}labels.json`, JSON.stringify([...F.places.values(), ...outer.places.filter((p) => !F.places.has(p.name))]))
writeFileSync(`${WORK}meta.json`, JSON.stringify({ R, R2: OUTER.half, NEAR, MID, TEX: { ...TEX, outer: OUTER.tex }, ATLAS, sun: { azimuth: SUN_AZ, elevation: SUN_EL }, origin: ORIGIN, metre: S }, null, 2))
await new NodeIO().write(`${WORK}source.glb`, doc)
log('done')
