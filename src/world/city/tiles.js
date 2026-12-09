import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { C, offset } from './config'

/*
 * Raw vector-tile access for the city (its trees, shadows, water and buildings are made from the
 * OpenFreeMap tiles' own features): each tile fetched and parsed once, shared by every part.
 */
const INDEX = 'https://tiles.openfreemap.org/planet'
let tileUrl
const cache = new Map()

export function fetchTile(z, x, y) {
  tileUrl ??= fetch(INDEX)
    .then((r) => r.json())
    .then((j) => j.tiles[0])
    .catch((e) => {
      tileUrl = null
      throw e
    })
  const k = `${z}/${x}/${y}`
  if (!cache.has(k)) {
    const job = (async () => {
      const url = await tileUrl
      const buf = await (await fetch(url.replace('{z}', z).replace('{x}', x).replace('{y}', y))).arrayBuffer()
      return { vt: new VectorTile(new PbfReader(buf)), x, y, z }
    })()
    job.catch(() => cache.delete(k))
    cache.set(k, job)
  }
  return cache.get(k)
}

const lngLatToTile = ([lng, lat], z) => {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)]
}

// [x, y] tile indices covering a square of ±radius metres around the reserve
export function tilesAround(z, radius) {
  const [x0, y0] = lngLatToTile(offset(C, -radius, radius), z)
  const [x1, y1] = lngLatToTile(offset(C, radius, -radius), z)
  const out = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y])
  return out
}
