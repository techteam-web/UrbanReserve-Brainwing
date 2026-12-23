// Driving routes from the reserve to every place in LOCATION, along OpenStreetMap roads (the same
// roads the Residences map draws), and the paths of its corridors, saved to src/data/routes.json. Re-run whenever SITE or a place
// moves:   npm run routes
// Uses the public OSRM demo server, which asks for no more than one request a second.
// `npm run routes -- --corridors` fetches only the corridors, keeping the drives already saved.
import { readFileSync, writeFileSync } from 'node:fs'
import { LOCATION, SITE } from '../src/data/content.js'

const OUT = new URL('../src/data/routes.json', import.meta.url)
const round = ([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const only = process.argv.includes('--corridors')
const routes = only ? JSON.parse(readFileSync(OUT, 'utf8')).routes : {}
for (const { mins, places } of only ? [] : LOCATION.rings) {
  for (const p of places) {
    const url = `https://router.project-osrm.org/route/v1/driving/${SITE.at.join(',')};${p.at.join(',')}?overview=full&geometries=geojson&steps=true`
    const res = await fetch(url, { headers: { 'User-Agent': 'urban-reserve-routes/1.0' } })
    const body = await res.json()
    const r = body.routes?.[0]
    if (body.code !== 'Ok' || !r) throw new Error(`${p.name}: ${body.code} ${body.message ?? ''}`)
    // join the road route to the building and to the pin
    const path = [SITE.at, ...r.geometry.coordinates, p.at].map(round).filter((c, i, a) => !i || c[0] !== a[i - 1][0] || c[1] !== a[i - 1][1])
    routes[p.name] = {
      km: Math.round(r.distance / 100) / 10,
      // free-flowing traffic, so usually well under the real figure; the page shows the brochure's minutes
      freeFlowMins: Math.round(r.duration / 6) / 10,
      via: r.legs[0].summary,
      path,
    }
    console.log(`${p.name.padEnd(30)} ${routes[p.name].km} km  via ${routes[p.name].via}  (brochure: ${mins} min)`)
    await wait(1100)
  }
}

// And the roads the Connectivity view lights (LOCATION.corridors), each along its road through its own
// points, filled from one side to the other (the client, Dec 2026). A road with two carriageways is
// driven both ways, one along each; the road's middle is then midway between the two, and its width
// the gap between them and a carriageway (`lane`, metres) more. Where the two ways part (a one-way
// stretch, a flyover taken one way only), or the road is one carriageway, it is two lanes' width
// about the way driven. Each point of the path has its width (`width`, metres).
const drive = async (via) => {
  const url = `https://router.project-osrm.org/route/v1/driving/${via.map((p) => p.join(',')).join(';')}?overview=full&geometries=geojson`
  const res = await fetch(url, { headers: { 'User-Agent': 'urban-reserve-routes/1.0' } })
  const body = await res.json()
  const r = body.routes?.[0]
  if (body.code !== 'Ok' || !r) throw new Error(`${via}: ${body.code} ${body.message ?? ''}`)
  await wait(1100)
  return r
}
// metres east and north of the reserve, and back
const M = 111320
const cos = Math.cos((SITE.at[1] * Math.PI) / 180)
const xy = ([lng, lat]) => [(lng - SITE.at[0]) * M * cos, (lat - SITE.at[1]) * M]
const ll = ([x, y]) => [SITE.at[0] + x / (M * cos), SITE.at[1] + y / M]
function resample(line, step) {
  const out = []
  for (let k = 0; k < line.length - 1; k++) {
    const [a, b] = [line[k], line[k + 1]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    for (let j = 0; j < n; j++) out.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])
  }
  out.push(line.at(-1))
  return out
}
// A drive through a road's points can turn round at one (the router reaching it on the far
// carriageway), so the road comes out drawn two or three times over, side by side. Each such loop is
// cut out: where the path comes back within 15 m of where it was, after going on for 120 m or more,
// what lies between goes. `line` every 10 m.
function unloop(line) {
  const out = []
  const cum = []
  for (const p of line) {
    const run = out.length ? cum.at(-1) + Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) : 0
    const back = out.findIndex((q, j) => run - cum[j] > 120 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 15)
    if (back >= 0) {
      out.length = back + 1
      cum.length = back + 1
      continue
    }
    out.push(p)
    cum.push(run)
  }
  return out
}
// the nearest point of a line to p
function nearest(line, p) {
  let best = [Infinity, null]
  for (let k = 0; k < line.length - 1; k++) {
    const [a, b] = [line[k], line[k + 1]]
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
    const q = [a[0] + dx * t, a[1] + dy * t]
    const d = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (d < best[0]) best = [d, q]
  }
  return best
}
const smooth = (xs, r) => xs.map((_, i) => {
  const w = xs.slice(Math.max(0, i - r), i + r + 1)
  return w.reduce((s, v) => s + v, 0) / w.length
})
const corridors = {}
for (const c of LOCATION.corridors ?? []) {
  const there = await drive(c.via)
  const back = await drive([...c.via].reverse())
  const a = unloop(resample(there.geometry.coordinates.map(xy), 10))
  const b = unloop(resample(back.geometry.coordinates.map(xy), 10))
  // the other carriageway, where it runs alongside (no further off than `apart`)
  const pairs = a.map((p) => {
    const [d, q] = nearest(b, p)
    return d < (c.apart ?? 60) ? { mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], gap: d } : { mid: p, gap: 0 }
  })
  const gap = smooth(pairs.map((p) => p.gap), 6)
  const xs = smooth(pairs.map((p) => p.mid[0]), 3)
  const ys = smooth(pairs.map((p) => p.mid[1]), 3)
  const width = gap.map((g) => Math.round(Math.max(g + c.lane, c.lane * 1.7)))
  const path = xs.map((x, i) => round(ll([x, ys[i]])))
  const km = path.reduce((t, p, i) => (i ? t + Math.hypot(...xy(p).map((v, k) => v - xy(path[i - 1])[k])) : 0), 0) / 1000
  corridors[c.name] = { km: Math.round(km * 10) / 10, path, width }
  const ws = [...width].sort((p, q) => p - q)
  console.log(`${c.name.padEnd(30)} ${corridors[c.name].km} km, ${path.length} points, ${Math.round((pairs.filter((p) => p.gap).length / pairs.length) * 100)}% paired, width ${ws[0]}–${ws.at(-1)} m (median ${ws[ws.length >> 1]})`)
}

const data = { origin: SITE.at, source: 'OSRM, © OpenStreetMap contributors', generated: new Date().toISOString().slice(0, 10), routes, corridors }
writeFileSync(OUT, JSON.stringify(data) + '\n')
console.log(`wrote ${OUT.pathname}`)
