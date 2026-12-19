// Where the map's trees stand, by the Mira Road 3D city's rules (src/world/city/scene.js): along the
// streets, through parks, woods and yards, in groves on open land and over the hills, clear of
// buildings, roads and water. Each tree: x, y, crown radius r, height h, seed (0..1), species sp (0
// broadleaf, 1 tall, 2 conifer, 3 palm).

function mulberry32(a) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class Grid {
  constructor(cell) {
    this.cell = cell
    this.m = new Map()
  }
  insert(b, item) {
    const c = this.cell
    for (let ix = Math.floor(b[0] / c); ix <= Math.floor(b[2] / c); ix++)
      for (let iy = Math.floor(b[1] / c); iy <= Math.floor(b[3] / c); iy++) {
        const k = ix * 100003 + iy
        let a = this.m.get(k)
        if (!a) this.m.set(k, (a = []))
        a.push(item)
      }
  }
  at(x, y) {
    return this.m.get(Math.floor(x / this.cell) * 100003 + Math.floor(y / this.cell)) ?? []
  }
}

export function pip(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
export const inPoly = (x, y, poly) => pip(x, y, poly[0]) && !poly.slice(1).some((h) => pip(x, y, h))
export function bbox(ring) {
  let a = Infinity
  let b = Infinity
  let c = -Infinity
  let d = -Infinity
  for (const [x, y] of ring) {
    a = Math.min(a, x)
    b = Math.min(b, y)
    c = Math.max(c, x)
    d = Math.max(d, y)
  }
  return [a, b, c, d]
}
const polyArea = (r) => {
  let s = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]
  return Math.abs(s / 2)
}

const MIX = { street: [0.55, 0.25, 0.0, 0.2], park: [0.58, 0.15, 0.1, 0.17], wood: [0.72, 0.2, 0.08, 0.0], yard: [0.48, 0.18, 0.04, 0.3] }

/**
 * { buildings: [{ poly }], roads: [{ line, hw, street }], water: [poly], greens: [{ poly, density, kind }],
 *   groundZ(x, y), clear(x, y), radius, cover(x, y) (WorldCover's class), coverSpacing (m² a try),
 *   thin(d) } → trees
 */
export function plantTrees({ buildings, roads, water, greens, groundZ, clear, radius, cover, coverSpacing = 330, thin }) {
  const rand = mulberry32(20261208)
  const bGrid = new Grid(40)
  for (const b of buildings) bGrid.insert((b.bb ??= bbox(b.poly[0])), b)
  const rGrid = new Grid(40)
  for (const r of roads)
    for (let i = 1; i < r.line.length; i++) {
      const [x1, y1] = r.line[i - 1]
      const [x2, y2] = r.line[i]
      rGrid.insert([Math.min(x1, x2) - r.hw, Math.min(y1, y2) - r.hw, Math.max(x1, x2) + r.hw, Math.max(y1, y2) + r.hw], [x1, y1, x2, y2, r.hw])
    }
  const wGrid = new Grid(200)
  for (const p of water) wGrid.insert((p.bb ??= bbox(p[0])), p)
  const segDist = (x, y, s) => {
    const dx = s[2] - s[0]
    const dy = s[3] - s[1]
    const l = dx * dx + dy * dy
    const k = l ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / l)) : 0
    return Math.hypot(x - s[0] - k * dx, y - s[1] - k * dy)
  }
  const blocked = (x, y, r) => {
    for (const b of bGrid.at(x, y))
      if (x > b.bb[0] - r && x < b.bb[2] + r && y > b.bb[1] - r && y < b.bb[3] + r && [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([dx, dy]) => pip(x + dx, y + dy, b.poly[0]))) return true
    for (const s of rGrid.at(x, y)) if (segDist(x, y, s) < s[4] + 1) return true
    for (const p of wGrid.at(x, y)) if (x > p.bb[0] && x < p.bb[2] && y > p.bb[1] && y < p.bb[3] && inPoly(x, y, p)) return true
    return false
  }
  const pickSpecies = (kind) => {
    let u = rand()
    for (let i = 0; i < 4; i++) if ((u -= MIX[kind][i]) < 0) return i
    return 0
  }

  const trees = []
  const tryTree = (x, y, kind, hill = false) => {
    const d = Math.max(Math.abs(x), Math.abs(y))
    if (d > radius || clear(x, y)) return false
    // (thinner further off, where each tree is a speck)
    if (!hill && rand() > thin(Math.hypot(x, y))) return false
    const sp = pickSpecies(kind)
    const big = hill ? 1.45 + rand() * 0.5 : kind === 'wood' ? 1.15 : 1
    let r
    let h
    if (sp === 0) {
      r = (2.6 + rand() * 2.8) * big
      h = 2 * r + 1.5 + rand() * 4
    } else if (sp === 1) {
      r = (1.9 + rand() * 1.4) * big
      h = 8 + rand() * 7
    } else if (sp === 2) {
      r = 1.8 + rand() * 1.3
      h = 7 + rand() * 6
    } else {
      r = 2.3 + rand() * 1.0
      h = 8 + rand() * 6
    }
    if (blocked(x, y, sp === 3 ? 0.8 : r * 0.55)) return false
    trees.push({ x, y, r, h, seed: rand(), sp, z: groundZ(x, y) })
    return true
  }

  for (const rd of roads) {
    if (!rd.street) continue
    const L = rd.line
    for (let i = 1; i < L.length; i++) {
      const [x1, y1] = L[i - 1]
      const [x2, y2] = L[i]
      const len = Math.hypot(x2 - x1, y2 - y1)
      if (!len) continue
      const nx = -(y2 - y1) / len
      const ny = (x2 - x1) / len
      for (let s = rand() * 8; s < len; s += 7.5 + rand() * 5) {
        const k = s / len
        const px = x1 + (x2 - x1) * k
        const py = y1 + (y2 - y1) * k
        for (const side of [-1, 1])
          if (rand() < 0.85) {
            const off = rd.hw + 2.8 + rand() * 1.8
            tryTree(px + nx * off * side, py + ny * off * side, 'street')
          }
      }
    }
  }
  for (const g of greens) {
    const bb = bbox(g.poly[0])
    const want = Math.min(5000, Math.round(polyArea(g.poly[0]) / g.density))
    for (let i = 0, tries = 0; i < want && tries < want * 4; tries++) {
      const x = bb[0] + rand() * (bb[2] - bb[0])
      const y = bb[1] + rand() * (bb[3] - bb[1])
      if (!inPoly(x, y, g.poly)) continue
      i++
      if (tryTree(x, y, g.kind) && rand() < 0.55)
        for (let c = 0, n = 1 + Math.floor(rand() * 3); c < n; c++) {
          const a = rand() * Math.PI * 2
          const dd = 3 + rand() * 4
          if (inPoly(x + Math.cos(a) * dd, y + Math.sin(a) * dd, g.poly)) tryTree(x + Math.cos(a) * dd, y + Math.sin(a) * dd, g.kind)
        }
    }
  }
  // and wherever the satellites see trees (ESA WorldCover, every 10 m): the woods and the forest on
  // the hills, the mangroves along the creeks (smaller, close), a few in the scrub and the wetland,
  // fewer still out in the grass and the fields; none on what is built, bare or water. (These took
  // the place of trees clustered by noise on any open land, and forest on any ground that rose.)
  const TAKE = { 10: 1, 95: 0.85, 20: 0.4, 90: 0.25, 30: 0.06, 40: 0.03 }
  const wants = Math.round((4 * radius * radius) / coverSpacing)
  for (let i = 0; i < wants; i++) {
    const x = (rand() * 2 - 1) * radius
    const y = (rand() * 2 - 1) * radius
    const c = cover(x, y)
    if (rand() > (TAKE[c] ?? 0)) continue
    // the forest on the hills grows tall and spreads wide; the mangroves stay low
    if (c === 10 && groundZ(x, y) > 8) tryTree(x, y, 'wood', true)
    else tryTree(x, y, c === 95 ? 'park' : 'wood')
  }
  return trees
}
