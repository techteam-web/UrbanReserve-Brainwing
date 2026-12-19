// The Location map's source data, downloaded once and kept in models-src/map/tiles/ (out of git):
// OpenFreeMap's vector tiles (OpenStreetMap: buildings, roads, water, land use) and AWS's open
// terrarium elevation tiles. Coordinates are the map's frame: metres east (x) and north (y) of the
// reserve, on the Web Mercator plane scaled to true metres at the reserve.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import sharp from 'sharp'
import { SITE } from '../../src/data/content.js'

export const CACHE = fileURLToPath(new URL('../../models-src/map/tiles/', import.meta.url))
mkdirSync(CACHE, { recursive: true })

// the reserve on the Mercator plane (0..1), and one metre there
const merc = ([lng, lat]) => [(lng + 180) / 360, (1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2]
export const ORIGIN = merc(SITE.at)
export const S = 1 / (40075016.686 * Math.cos((SITE.at[1] * Math.PI) / 180))
// tile-space (z, x, y + px/extent) to the map's metres
export const toLocal = (mx, my) => [(mx - ORIGIN[0]) / S, -(my - ORIGIN[1]) / S]

// [x, y] tiles at zoom z covering the square ±r m round the reserve
export function tilesAround(z, r) {
  const n = 2 ** z
  const x0 = Math.floor((ORIGIN[0] - r * S) * n)
  const x1 = Math.floor((ORIGIN[0] + r * S) * n)
  const y0 = Math.floor((ORIGIN[1] - r * S) * n)
  const y1 = Math.floor((ORIGIN[1] + r * S) * n)
  const out = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y])
  return out
}

async function cached(name, url) {
  const file = CACHE + name
  if (existsSync(file)) return readFileSync(file)
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url)
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`${res.status} ${url}`)
      const buf = Buffer.from(await res.arrayBuffer())
      writeFileSync(file, buf)
      return buf
    } catch (e) {
      if (attempt >= 4) throw e
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
}

let template
async function vectorUrl() {
  template ??= (await (await fetch('https://tiles.openfreemap.org/planet')).json()).tiles[0]
  return template
}

// a vector tile, parsed: { vt, z, x, y }
export async function vectorTile(z, x, y) {
  const url = (await vectorUrl()).replace('{z}', z).replace('{x}', x).replace('{y}', y)
  const buf = await cached(`v-${z}-${x}-${y}.pbf`, url)
  return { vt: new VectorTile(new PbfReader(buf ?? new Uint8Array())), z, x, y }
}

// every vector tile at zoom z within ±r m, a few downloading at a time
export async function vectorTiles(z, r) {
  const list = tilesAround(z, r)
  const out = []
  for (let i = 0; i < list.length; i += 8) out.push(...(await Promise.all(list.slice(i, i + 8).map(([x, y]) => vectorTile(z, x, y)))))
  return out
}

// elevation (m) at any point within ±r m, bilinear over the terrarium tiles at zoom z
export async function elevation(z, r) {
  const n = 2 ** z
  const tiles = new Map()
  const list = tilesAround(z, r + 2000)
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(
      list.slice(i, i + 8).map(async ([x, y]) => {
        const buf = await cached(`dem-${z}-${x}-${y}.png`, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`)
        if (!buf) return
        const { data } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        const e = new Float32Array(65536)
        for (let k = 0; k < 65536; k++) e[k] = data[k * 3] * 256 + data[k * 3 + 1] + data[k * 3 + 2] / 256 - 32768
        tiles.set(`${x},${y}`, e)
      }),
    )
  }
  const pix = (px, py) => tiles.get(`${px >> 8},${py >> 8}`)?.[(py & 255) * 256 + (px & 255)] ?? 0
  return (x, y) => {
    const mx = (ORIGIN[0] + x * S) * n * 256 - 0.5
    const my = (ORIGIN[1] - y * S) * n * 256 - 0.5
    const px = Math.floor(mx)
    const py = Math.floor(my)
    const u = mx - px
    const v = my - py
    return (pix(px, py) * (1 - u) + pix(px + 1, py) * u) * (1 - v) + (pix(px, py + 1) * (1 - u) + pix(px + 1, py + 1) * u) * v
  }
}

/*
 * How often the ground at a point was seen under water, 0..1: the EU Joint Research Centre's Global
 * Surface Water (occurrence, 1984-2021, from every Landsat picture: global-surface-water.appspot.com),
 * an independent check on OpenStreetMap's water. Its tiles colour each pixel (about 18 m here) from
 * red (water now and then) to blue (always water), its blue being the share; clear where never.
 */
export async function surfaceWater(z, r) {
  const n = 2 ** z
  const tiles = new Map()
  const list = tilesAround(z, r + 2000)
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(
      list.slice(i, i + 8).map(async ([x, y]) => {
        const buf = await cached(`gsw-${z}-${x}-${y}.png`, `https://storage.googleapis.com/global-surface-water/tiles2021/occurrence/${z}/${x}/${y}.png`)
        if (!buf) return
        const { data } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        const o = new Float32Array(65536)
        for (let k = 0; k < 65536; k++) o[k] = data[k * 4 + 3] > 0 ? data[k * 4 + 2] / 255 : 0
        tiles.set(`${x},${y}`, o)
      }),
    )
  }
  return (x, y) => {
    const px = Math.floor((ORIGIN[0] + x * S) * n * 256)
    const py = Math.floor((ORIGIN[1] - y * S) * n * 256)
    return tiles.get(`${px >> 8},${py >> 8}`)?.[(py & 255) * 256 + (px & 255)] ?? 0
  }
}

/*
 * What covers the ground at a point: ESA WorldCover 2021 (worldcover2021.esa.int), every 10 m of the
 * planet classed from Sentinel-1 and -2 pictures: 10 tree cover, 20 shrubland, 30 grassland, 40
 * cropland, 50 built-up, 60 bare or sparse (the salt pans), 70 snow, 80 permanent water, 90
 * herbaceous wetland, 95 mangroves, 100 moss; 0 where it has nothing. Its 3° tile is fetched once
 * (some 120 MB) into models-src/map/worldcover/, and read as its palette's colours.
 */
const WORLDCOVER = fileURLToPath(new URL('../../models-src/map/worldcover/', import.meta.url))
const COVER_PALETTE = new Map(
  Object.entries({ '0,100,0': 10, '255,187,34': 20, '255,255,76': 30, '240,150,255': 40, '250,0,0': 50, '180,180,180': 60, '240,240,240': 70, '0,100,200': 80, '0,150,160': 90, '0,207,117': 95, '250,230,160': 100 }),
)
export const lngLatOf = (x, y) => {
  const mx = ORIGIN[0] + x * S
  const my = ORIGIN[1] - y * S
  return [mx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI]
}
export async function landCover(r) {
  const [lng0, lat0] = lngLatOf(-r - 2000, -r - 2000)
  const [lng1, lat1] = lngLatOf(r + 2000, r + 2000)
  // the 3° tile holding the square, named by its south-west corner
  const south = Math.floor(lat0 / 3) * 3
  const west = Math.floor(lng0 / 3) * 3
  if (Math.floor(lat1 / 3) * 3 !== south || Math.floor(lng1 / 3) * 3 !== west) throw new Error('the map crosses two WorldCover tiles: read both')
  const name = `ESA_WorldCover_10m_2021_v200_${south >= 0 ? 'N' : 'S'}${String(Math.abs(south)).padStart(2, '0')}${west >= 0 ? 'E' : 'W'}${String(Math.abs(west)).padStart(3, '0')}_Map.tif`
  const file = `${WORLDCOVER}${name}`
  if (!existsSync(file)) {
    mkdirSync(WORLDCOVER, { recursive: true })
    const res = await fetch(`https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/${name}`)
    if (!res.ok) throw new Error(`${res.status} WorldCover ${name}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  // the window over the square, 1/12000° a pixel from the tile's north-west corner
  const PX = 12000
  const left = Math.floor((lng0 - west) * PX)
  const top = Math.floor((south + 3 - lat1) * PX)
  const width = Math.ceil((lng1 - west) * PX) - left
  const height = Math.ceil((south + 3 - lat0) * PX) - top
  const { data } = await sharp(file, { limitInputPixels: false }).extract({ left, top, width, height }).raw().toBuffer({ resolveWithObject: true })
  const cls = new Uint8Array(width * height)
  for (let i = 0; i < cls.length; i++) cls[i] = COVER_PALETTE.get(`${data[i * 3]},${data[i * 3 + 1]},${data[i * 3 + 2]}`) ?? 0
  return (x, y) => {
    const [lng, lat] = lngLatOf(x, y)
    const c = Math.floor((lng - west) * PX) - left
    const rr = Math.floor((south + 3 - lat) * PX) - top
    return c < 0 || rr < 0 || c >= width || rr >= height ? 0 : cls[rr * width + c]
  }
}

// a feature's rings in the map's metres (each point [x, y]); clipped to its own tile's square when
// `clip`, so features cut across tiles never overlap
export function rings(t, f, clip) {
  const ext = f.extent
  const n = 2 ** t.z
  return f.loadGeometry().map((ring) => {
    let pts = ring.map((p) => [p.x, p.y])
    if (clip) {
      if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop()
      pts = clipRing(pts, ext)
    }
    return pts.map(([px, py]) => toLocal((t.x + px / ext) / n, (t.y + py / ext) / n))
  })
}

// Sutherland–Hodgman against the tile's square
function clipRing(ring, ext) {
  const inside = [(p) => p[0] >= 0, (p) => p[0] <= ext, (p) => p[1] >= 0, (p) => p[1] <= ext]
  const cut = [(a, b) => (0 - a[0]) / (b[0] - a[0]), (a, b) => (ext - a[0]) / (b[0] - a[0]), (a, b) => (0 - a[1]) / (b[1] - a[1]), (a, b) => (ext - a[1]) / (b[1] - a[1])]
  let out = ring
  for (let e = 0; e < 4 && out.length; e++) {
    const inp = out
    out = []
    for (let i = 0; i < inp.length; i++) {
      const a = inp[(i + inp.length - 1) % inp.length]
      const b = inp[i]
      const ia = inside[e](a)
      const ib = inside[e](b)
      if (ib) {
        if (!ia) {
          const t = cut[e](a, b)
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
        }
        out.push(b)
      } else if (ia) {
        const t = cut[e](a, b)
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
    }
  }
  return out
}

const shoelace = (r) => {
  let a = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]
  return a / 2
}
export const area = (r) => Math.abs(shoelace(r))

// rings → polygons [[outer, ...holes], ...] (in vector tiles the first ring's winding marks outers)
export function polygons(rs) {
  const polys = []
  let cur = null
  let sign
  for (const r of rs) {
    if (r.length < 3) continue
    const a = shoelace(r)
    if (!a) continue
    sign ??= Math.sign(a)
    if (Math.sign(a) === sign) polys.push((cur = [r]))
    else cur?.push(r)
  }
  return polys
}
