// The Location map's outer ring: the land round the 25 km square out to OUTER.half m, far enough to
// take in the airport, for the views that rise high enough to see it. At that height a building is a
// speck, so it is drawn far more lightly than the square inside: in the app the ground only, its
// height every 100 m, from OpenStreetMap's lighter tiles (zoom 13) and the real cover (WorldCover),
// and its water (the sea, the creeks, the rivers, the lakes the satellites see) drawn by the app's
// water shader as the square's is. Its buildings (every one, from the full tiles, as the inner
// square's) and trees stand only in Blender, which lays them into its texture as roofs, crowns and
// their shadows, as it lays the inner square's far buildings into its own: so the two meet unseen.
// Made by scripts/map/build.mjs (buildOuter):
//   Terrain_Outer        the ground, round the inner square (with a skirt one cell under its edge)
//   Water_Outer          the water outside the inner square, meeting its water at the square's edge
//   ground-outer.png     the ground's colours (baked by Blender into baked-ground-outer.png)
//   outer-buildings.glb, trees-outer.bin   the buildings and trees, for the bake only
//   public/map/heights-outer.bin, water-df-outer.png   heights and water depth, for the app
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { Document, NodeIO } from '@gltf-transform/core'
import earcut from 'earcut'
import { MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { canvas } from './raster.mjs'
import { area, elevation, polygons, rings, vectorTiles } from './tiles.mjs'
import { bbox, inPoly } from './trees.mjs'

// `band`: how far (m) inside the inner square's edge the ring's own render reaches with its trees and
// buildings, for the app to fade the one map into the other there (model.js, Terrain_Far: over the last
// 2 km, its start wandering by up to 400 m; this reaches past that, or the fade found bare ground)
export const OUTER = { half: 32000, step: 100, tex: 8192, band: 2600 }

// a point's distance to the segment from (ax, ay) to (bx, by)
const segDist = (x, y, ax, ay, bx, by) => {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

// a ring clipped to a half-plane: keep where sign * (p[axis] - value) >= 0 (Sutherland-Hodgman)
function clipHalf(ring, axis, sign, value) {
  const out = []
  const inside = (p) => sign * (p[axis] - value) >= 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const ia = inside(a)
    const ib = inside(b)
    if (ia) out.push(a)
    if (ia !== ib) {
      const t = (value - a[axis]) / (b[axis] - a[axis])
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}
// A polygon less the inner square: its pieces in the four regions round it (west, east, and the
// strips south and north between them), each clipped as a convex region, so they meet edge to edge
// with each other and with the inner square's own water.
function outsideSquare(poly, R) {
  const regions = [
    [[0, -1, -R]],
    [[0, 1, R]],
    [
      [0, 1, -R],
      [0, -1, R],
      [1, -1, -R],
    ],
    [
      [0, 1, -R],
      [0, -1, R],
      [1, 1, R],
    ],
  ]
  const out = []
  for (const planes of regions) {
    const piece = poly.map((r) => planes.reduce((ring, [axis, sign, value]) => (ring.length ? clipHalf(ring, axis, sign, value) : ring), r)).filter((r) => r.length >= 3 && area(r) > 1)
    if (piece.length && poly[0] && piece[0] && area(piece[0]) > 1) out.push(Object.assign(piece, { cls: poly.cls, wid: poly.wid }))
  }
  return out
}

// each pixel's distance (px) to the nearest unset one, squared: Felzenszwalb's exact transform
function distanceField(set, n) {
  const INF = 1e20
  const g = new Float64Array(n * n)
  for (let i = 0; i < n * n; i++) g[i] = set[i] ? INF : 0
  const f = new Float64Array(n)
  const d = new Float64Array(n)
  const vv = new Int32Array(n)
  const zz = new Float64Array(n + 1)
  const pass = (get, put) => {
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
    for (let q = 0; q < n; q++) put(q, d[q])
  }
  for (let x = 0; x < n; x++) pass((q) => g[q * n + x], (q, v) => (g[q * n + x] = v))
  for (let y = 0; y < n; y++) pass((q) => g[y * n + q], (q, v) => (g[y * n + q] = v))
  return g
}

/**
 * Builds the ring. `R` is the inner square's half side, `innerGround(x, y)` its ground's height,
 * `treeKeep` the share of its planted trees it keeps (the ring keeps as many);
 * `occ` and `cover` the satellites' water and cover (tiles.mjs), `coverImage(half, size, step)` the
 * cover as an image; `C` the ground's colours, `sun` { azimuth, elevation } in degrees, `strict` the
 * client's no-water-inland rule; `addMesh`, `upward`, `log` the builder's own. Returns the places to
 * name (suburbs and towns) outside the inner square.
 */
export async function buildOuter({ R, innerGround, treeKeep = 1, occ, cover, coverImage, addMesh, upward, C, sun, strict, log, WORK, PUBLIC }) {
  const H = OUTER.half
  const inner = (x, y) => Math.abs(x) < R && Math.abs(y) < R

  /* ------------------------------------------------------------- the data, from the lighter tiles */
  log('outer: tiles')
  const tiles = await vectorTiles(13, H)
  const O = { water: [], waterway: [], roads: [], aeroway: [], runway: [], buildings: [], park: [], sand: [], places: new Map() }
  for (const t of tiles) {
    const L = t.vt.layers
    const each = (name, fn) => {
      const layer = L[name]
      if (layer) for (let i = 0; i < layer.length; i++) fn(layer.feature(i))
    }
    each('water', (f) => {
      const p = f.properties
      if (f.type !== 3 || p.class === 'swimming_pool' || p.brunnel === 'tunnel' || p.intermittent) return
      for (const poly of polygons(rings(t, f, true))) O.water.push(Object.assign(poly, { cls: p.class, wid: p.id }))
    })
    each('waterway', (f) => {
      const p = f.properties
      if (f.type === 2 && ['river', 'canal'].includes(p.class) && p.brunnel !== 'tunnel' && !p.intermittent) O.waterway.push(...rings(t, f, false))
    })
    each('transportation', (f) => {
      const p = f.properties
      if (f.type === 2 && p.brunnel !== 'tunnel') for (const line of rings(t, f, false)) O.roads.push({ line, cls: p.class })
    })
    each('aeroway', (f) => {
      if (f.type === 3) for (const poly of polygons(rings(t, f, true))) O.aeroway.push(poly)
      if (f.type === 2 && ['runway', 'taxiway'].includes(f.properties.class)) O.runway.push(...rings(t, f, false))
    })
    each('building', (f) => {
      if (f.type !== 3 || f.properties.hide_3d) return
      for (const poly of polygons(rings(t, f, true))) {
        const [x, y] = poly[0][0]
        // (inside the inner square its own buildings stand; and the smallest are under a pixel here)
        if (inner(x, y) || area(poly[0]) < 80) continue
        O.buildings.push({ poly, h: f.properties.render_height || 12 })
      }
    })
    each('park', (f) => f.type === 3 && O.park.push(...polygons(rings(t, f, true))))
    each('landcover', (f) => f.type === 3 && f.properties.class === 'sand' && O.sand.push(...polygons(rings(t, f, true))))
    each('place', (f) => {
      const p = f.properties
      if (f.type !== 1 || !['suburb', 'town', 'city'].includes(p.class)) return
      const name = p['name:en'] || p['name:latin'] || p.name
      const [pt] = rings(t, f, false)[0]
      if (name && !inner(pt[0], pt[1]) && Math.max(Math.abs(pt[0]), Math.abs(pt[1])) < H - 1500 && !O.places.has(name)) O.places.set(name, { name, cls: p.class, x: Math.round(pt[0]), y: Math.round(pt[1]) })
    })
  }
  log(`outer: ${O.buildings.length} buildings, ${O.water.length} water, ${O.roads.length} road lines, ${O.places.size} places`)

  /* ------------------------------------------------------------- the water there is */
  // as the inner square's: the sea; the rivers (but their scraps); the lakes and ponds the satellites
  // see as water, the large ones piece by piece; with `strict`, no lake inland at all
  const groups = new Map()
  O.water.forEach((w, i) => {
    const k = w.wid ?? `piece-${i}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(w)
  })
  const wetShare = (ws, a) => {
    const step = Math.max(30, Math.sqrt(a / 3000))
    let inside = 0
    let wet = 0
    for (const w of ws) {
      const bb = (w.bb ??= bbox(w[0]))
      for (let y = bb[1] + step / 2; y < bb[3]; y += step)
        for (let x = bb[0] + step / 2; x < bb[2]; x += step) {
          if (!inPoly(x, y, w)) continue
          inside++
          if (occ(x, y) >= 0.4) wet++
        }
    }
    return inside ? wet / inside : 0
  }
  const open = O.water.filter((w) => ['ocean', 'river'].includes(w.cls))
  for (const p of open) p.bb ??= bbox(p[0])
  const joinsOpen = (ws) => ws.some((w) => w[0].some(([x, y], i) => i % 3 === 0 && open.some((p) => !ws.includes(p) && x > p.bb[0] - 30 && x < p.bb[2] + 30 && y > p.bb[1] - 30 && y < p.bb[3] + 30 && [[0, 0], [30, 0], [-30, 0], [0, 30], [0, -30]].some(([dx, dy]) => inPoly(x + dx, y + dy, p)))))
  const water = []
  for (const ws of groups.values()) {
    const a = ws.reduce((s, w) => s + area(w[0]), 0)
    const cls = ws[0].cls
    if (cls === 'ocean') water.push(...ws)
    else if (cls === 'river') {
      if (a >= 5000) water.push(...ws)
    } else if (a >= 5000 && (!strict || joinsOpen(ws))) {
      for (const part of a >= 500000 ? ws.map((w) => [w]) : [ws]) if (wetShare(part, part.reduce((s, w) => s + area(w[0]), 0)) >= 0.3) water.push(...part)
    }
  }
  log(`outer: kept ${water.length} pieces of water`)

  /* ------------------------------------------------------------- the ground's height, every 100 m */
  log('outer: elevation')
  const G = OUTER.step
  const N = Math.round((2 * H) / G) + 1
  const at = (ix, iy) => iy * N + ix
  const sample = await elevation(12, H)
  const raw = new Float32Array(N * N)
  for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) raw[at(ix, iy)] = Math.max(0, Math.min(700, sample(-H + ix * G, -H + iy * G)))
  const med = new Float32Array(N * N)
  const w9 = new Float32Array(9)
  for (let iy = 0; iy < N; iy++)
    for (let ix = 0; ix < N; ix++) {
      let k = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) w9[k++] = raw[at(Math.min(N - 1, Math.max(0, ix + dx)), Math.min(N - 1, Math.max(0, iy + dy)))]
      w9.sort()
      med[at(ix, iy)] = w9[4]
    }
  // lifted as the inner square's is (only what rises above 22 m stands up, with a soft knee). On the
  // inner square's edge, just under its edge; inside it, the ring has a hole (see the mesh below) but
  // for a skirt one cell deep, sunk well under the lowest of the inner ground round each point (on
  // the inner square's 25 m, the hills dip between the ring's 100 m points: sunk by a fixed few
  // metres, the ring rose through them by up to 20 m)
  const lowestInner = (x, y) => {
    let lo = Infinity
    for (let dy = -G; dy <= G; dy += 25) for (let dx = -G; dx <= G; dx += 25) lo = Math.min(lo, innerGround(x + dx, y + dy))
    return lo
  }
  const lifted = new Float32Array(N * N)
  for (let iy = 0; iy < N; iy++)
    for (let ix = 0; ix < N; ix++) {
      const [x, y] = [-H + ix * G, -H + iy * G]
      if (Math.abs(x) <= R && Math.abs(y) <= R) {
        const edge = Math.abs(x) === R || Math.abs(y) === R
        lifted[at(ix, iy)] = edge ? Math.max(0, innerGround(x, y) - 0.3) : lowestInner(x, y) - 5
        continue
      }
      const h = Math.max(0, med[at(ix, iy)] - 22)
      lifted[at(ix, iy)] = ((h * h) / (h + 30)) * 1.15
    }
  const ground = (x, y) => {
    const fx = Math.min(N - 1.0001, Math.max(0, (x + H) / G))
    const fy = Math.min(N - 1.0001, Math.max(0, (y + H) / G))
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const u = fx - ix
    const v = fy - iy
    const i = at(ix, iy)
    return (lifted[i] * (1 - u) + lifted[i + 1] * u) * (1 - v) + (lifted[i + N] * (1 - u) + lifted[i + N + 1] * u) * v
  }
  // what the ring's trees and buildings stand on: inside the inner square (its fading band), its ground
  const standOn = (x, y) => (Math.abs(x) <= R && Math.abs(y) <= R ? innerGround(x, y) : ground(x, y))
  const BAND = OUTER.band

  // the water's level: the sea at sea level, the rest each point at the lowest of its banks near it
  const REACH = 200
  const levelled = water.map((w) => {
    if (w.cls === 'ocean') return Object.assign(w, { z: w.map((r) => r.map(() => 0)) })
    const pts = w.flat().map(([x, y]) => [x, y, ground(x, y)])
    return Object.assign(w, { z: w.map((r) => r.map(([x, y]) => pts.reduce((lo, q) => (q[2] < lo && Math.abs(q[0] - x) <= REACH && Math.abs(q[1] - y) <= REACH ? q[2] : lo), Infinity))) })
  })
  // the water outside the inner square, with its levels, and the ground cut below it
  const level = (w, x, y) => {
    // (a clipped piece's point: the level of the original point nearest it)
    let best = 0
    let bd = Infinity
    w.forEach((r, ri) =>
      r.forEach(([px, py], k) => {
        const d = (px - x) ** 2 + (py - y) ** 2
        if (d < bd) [bd, best] = [d, w.z[ri][k]]
      }),
    )
    return best
  }
  // (met edge to edge with the inner square's: reaching in under it, it showed through the hairline
  // step between the two grounds, where the inner square's is land; model.js draws water over the ground)
  const pieces = levelled.flatMap((w) => outsideSquare(w, R).map((p) => Object.assign(p, { z: p.map((r) => r.map(([x, y]) => level(w, x, y))) })))
  const P = []
  const I = []
  const surface = new Float32Array(N * N).fill(Infinity)
  for (const w of pieces) {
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
    const base = P.length / 3
    for (let k = 0; k < flat.length; k += 2) P.push(flat[k], flat[k + 1], zs[k / 2] + 0.15)
    const tri = earcut(flat, holes, 2)
    for (const k of upward(flat, tri)) I.push(base + k)
    // the ground under it: each grid point on a triangle takes the water's height there, one just off
    // it (within a cell) its lowest corner; further off, not this triangle's
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]]
      const [ax, ay, bx, by, cx, cy] = [flat[2 * a], flat[2 * a + 1], flat[2 * b], flat[2 * b + 1], flat[2 * c], flat[2 * c + 1]]
      const [az, bz, cz] = [zs[a], zs[b], zs[c]]
      const low = Math.min(az, bz, cz)
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      for (let iy = Math.max(0, Math.floor((Math.min(ay, by, cy) + H) / G) - 1); iy <= Math.min(N - 1, Math.ceil((Math.max(ay, by, cy) + H) / G) + 1); iy++)
        for (let ix = Math.max(0, Math.floor((Math.min(ax, bx, cx) + H) / G) - 1); ix <= Math.min(N - 1, Math.ceil((Math.max(ax, bx, cx) + H) / G) + 1); ix++) {
          const [x, y] = [-H + ix * G, -H + iy * G]
          // (the inner square's ground is its own, carved under its own water)
          if (Math.abs(x) < R && Math.abs(y) < R) continue
          let z = null
          if (Math.abs(det) > 1e-9) {
            const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det
            const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det
            if (u >= 0 && v >= 0 && u + v <= 1) z = u * az + v * bz + (1 - u - v) * cz
          }
          if (z === null) {
            if (Math.min(segDist(x, y, ax, ay, bx, by), segDist(x, y, bx, by, cx, cy), segDist(x, y, cx, cy, ax, ay)) > G) continue
            z = low
          }
          const i = at(ix, iy)
          if (z < surface[i]) surface[i] = z
        }
    }
  }
  for (let i = 0; i < N * N; i++) if (surface[i] < Infinity && lifted[i] > surface[i] - 0.7) lifted[i] = Math.min(lifted[i], Math.max(0, surface[i] - 0.7))
  addMesh('Water_Outer', { pos: new Float32Array(P), idx: new Uint32Array(I) })

  /* ------------------------------------------------------------- the ground's mesh */
  await MeshoptSimplifier.ready
  {
    const pos = new Float32Array(N * N * 3)
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) pos.set([-H + ix * G, -H + iy * G, lifted[at(ix, iy)]], at(ix, iy) * 3)
    // (a hole where the inner square is, but for the skirt: the cells within a cell of its edge)
    const deep = (v) => v > -R + G - 1 && v < R - G + 1
    const idx = []
    for (let iy = 0; iy < N - 1; iy++)
      for (let ix = 0; ix < N - 1; ix++) {
        const [x0, y0] = [-H + ix * G, -H + iy * G]
        if (deep(x0) && deep(x0 + G) && deep(y0) && deep(y0 + G)) continue
        const [a, b, c, d] = [at(ix, iy), at(ix + 1, iy), at(ix, iy + 1), at(ix + 1, iy + 1)]
        idx.push(a, b, d, a, d, c)
      }
    const [simple] = MeshoptSimplifier.simplify(new Uint32Array(idx), pos, 3, 0, 1, ['LockBorder', 'ErrorAbsolute'])
    const used = new Int32Array(N * N).fill(-1)
    const out = []
    const uv = []
    const kept = new Uint32Array(simple.length)
    simple.forEach((v, k) => {
      if (used[v] < 0) {
        used[v] = out.length / 3
        out.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])
        uv.push((pos[v * 3] + H) / (2 * H), (H - pos[v * 3 + 1]) / (2 * H))
      }
      kept[k] = used[v]
    })
    addMesh('Terrain_Outer', { pos: new Float32Array(out), idx: kept, uv: new Float32Array(uv) })
  }

  /* ------------------------------------------------------------- the trees and buildings, for the bake */
  let seed = 20261215
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // Where the satellites see trees, crowns for Blender to light and lay into the ring's texture (they
  // stand in no 3D in the app), spaced and sized as the inner square's are at its edge (trees.mjs, at
  // its thinning there, a third): the forest on the hills one to 330 m², crowns 4 to 10 m across;
  // the flat woods and the mangroves one to 1,000 m², smaller; the scrub sparser. So the national
  // park's forest runs on across the seam alike. They reach BAND into the inner square, standing on its
  // ground, so that across the band the app can fade from its texture into the ring's.
  {
    const rows = []
    const tries = Math.round((4 * H * H) / 330)
    for (let i = 0; i < tries; i++) {
      const x = (rand() * 2 - 1) * (H - 200)
      const y = (rand() * 2 - 1) * (H - 200)
      if (Math.abs(x) < R - BAND && Math.abs(y) < R - BAND) continue
      const c = cover(x, y)
      if (c !== 10 && c !== 95 && c !== 20 && c !== 90) continue
      const z = standOn(x, y)
      const hill = c === 10 && z > 8
      if (!hill && rand() > { 10: 0.33, 95: 0.28, 20: 0.13, 90: 0.08 }[c]) continue
      // (thinned as the inner square's all are, after its planting: `treeKeep`, build.mjs)
      if (rand() > treeKeep) continue
      const big = hill ? 1.45 + rand() * 0.5 : c === 95 ? 1 : 1.15
      const r = (2.6 + rand() * 2.8) * big
      const h = 2 * r + 1.5 + rand() * 4
      rows.push(x, y, z + h - r * 0.92, r, r, r * 0.92, 0, 0)
    }
    writeFileSync(`${WORK}trees-outer.bin`, Buffer.from(new Float32Array(rows).buffer))
    log(`outer: ${rows.length / 8} trees, for the bake`)
  }
  // Every building, from the full tiles (zoom 14, as the inner square's), raised to its height as the
  // inner square's are (heightOf), for Blender alone: its own file, so the app's model never carries it.
  {
    log('outer: buildings (zoom 14)')
    const full = await vectorTiles(14, H)
    const P = []
    const I = []
    const hash = (x, y) => {
      const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
      return v - Math.floor(v)
    }
    const heightOf = (rh, ring) => {
      if (rh > 6) return Math.min(250, rh)
      const r = hash(Math.round(ring[0][0]), Math.round(ring[0][1]))
      if (area(ring) < 80) return 4 + r * 5
      if (r < 0.55) return 12 + (r / 0.55) * 12
      if (r < 0.88) return 24 + ((r - 0.55) / 0.33) * 21
      return 45 + ((r - 0.88) / 0.12) * 45
    }
    let n = 0
    for (const t of full) {
      const layer = t.vt.layers.building
      if (!layer) continue
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i)
        if (f.type !== 3 || f.properties.hide_3d) continue
        for (const poly of polygons(rings(t, f, true))) {
          const ring = poly[0]
          const [x, y] = ring[0]
          // (round the inner square, and across its fading band, where its own sink away)
          if ((Math.abs(x) < R - BAND && Math.abs(y) < R - BAND) || Math.max(Math.abs(x), Math.abs(y)) > H - 200) continue
          const a = area(ring)
          if (a < 20 || a > 60000) continue
          const h = heightOf(f.properties.render_height, ring)
          const z0 = Math.min(...ring.map(([px, py]) => standOn(px, py)))
          const base = P.length / 3
          for (const [px, py] of ring) P.push(px, py, z0 - 1, px, py, z0 + h)
          const m = ring.length
          for (let k = 0; k < m; k++) {
            const j = (k + 1) % m
            I.push(base + 2 * k, base + 2 * j, base + 2 * j + 1, base + 2 * k, base + 2 * j + 1, base + 2 * k + 1)
          }
          const roof = earcut(ring.flat(), [], 2)
          for (const v of roof) I.push(base + 2 * v + 1)
          n++
        }
      }
    }
    // (to glTF's y-up: x, z, -y)
    const pos = new Float32Array(P.length)
    for (let k = 0; k < P.length; k += 3) pos.set([P[k], P[k + 2], -P[k + 1]], k)
    const doc = new Document()
    const buf = doc.createBuffer()
    const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buf)
    const prim = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', pos)).setIndices(acc('SCALAR', new Uint32Array(I)))
    doc.createScene('Outer').addChild(doc.createNode('Buildings_Outer').setMesh(doc.createMesh('Buildings_Outer').addPrimitive(prim)))
    await new NodeIO().write(`${WORK}outer-buildings.glb`, doc)
    log(`outer: ${n} buildings, for the bake`)
  }

  /* ------------------------------------------------------------- for the app: heights and depth */
  {
    const dm = new Uint16Array(N * N)
    for (let i = 0; i < N * N; i++) dm[i] = Math.round(lifted[i] * 10)
    const head = Buffer.from(JSON.stringify({ n: N, step: G, half: H }))
    const len = Buffer.alloc(4)
    len.writeUInt32LE(head.length)
    const pad = Buffer.alloc((4 - ((4 + head.length) % 4)) % 4)
    writeFileSync(`${PUBLIC}heights-outer.bin`, gzipSync(Buffer.concat([len, head, pad, Buffer.from(dm.buffer)]), { level: 9 }))
  }
  {
    const n = 4096
    const cv = canvas(H, n)
    cv.fill(water, '#fff')
    const img = await cv.render('#000')
    const set = new Uint8Array(n * n)
    for (let i = 0; i < n * n; i++) set[i] = img[i * 3] > 127 ? 1 : 0
    const g = distanceField(set, n)
    const out = Buffer.alloc(n * n)
    const mpp = (2 * H) / n
    for (let i = 0; i < n * n; i++) out[i] = Math.min(255, ((Math.sqrt(g[i]) * mpp) / 800) * 255)
    await sharp(out, { raw: { width: n, height: n, channels: 1 } }).png({ compressionLevel: 9 }).toFile(`${PUBLIC}water-df-outer.png`)
  }

  /* ------------------------------------------------------------- the ground's colours */
  log('outer: ground')
  const size = OUTER.tex
  const cv = canvas(H, size)
  const HW = { motorway: 19, trunk: 15, primary: 11, secondary: 8.5, tertiary: 6.5, minor: 4.5, service: 3, rail: 3.5, transit: 3.5 }
  const roads = (...names) => O.roads.filter((r) => names.includes(r.cls)).map((r) => r.line)
  cv.fill(O.park, C.green, 0.45)
  cv.fill(O.sand, C.sand, 0.9)
  cv.stroke(O.waterway, C.stream, 4, { opacity: 0.8 })
  cv.fill(water, C.water)
  cv.fill(O.aeroway, C.airfield)
  cv.stroke(O.runway, C.runway, 45, { cap: 'butt' })
  cv.stroke(roads('minor', 'service'), C.minor, HW.minor, { opacity: 0.8 })
  cv.stroke(roads('tertiary'), C.street, HW.tertiary, { opacity: 0.9 })
  for (const cls of ['secondary', 'primary', 'trunk', 'motorway']) cv.stroke(roads(cls), cls === 'secondary' ? C.street : cls === 'primary' ? C.major : C.trunk, HW[cls])
  cv.stroke(roads('rail', 'transit'), C.rail, HW.rail)
  // (the buildings: Blender lays them in, roofs and shadows, from outer-buildings.glb)
  const img = await cv.render(C.land, await coverImage(H, size, 8))
  await sharp(img, { raw: { width: size, height: size, channels: 3 }, limitInputPixels: false }).png({ compressionLevel: 6 }).toFile(`${WORK}ground-outer.png`)

  return { places: [...O.places.values()] }
}
