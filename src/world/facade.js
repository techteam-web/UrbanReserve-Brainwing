import * as THREE from 'three'
import BUILDING from '../data/building.json'

/*
 * The towers in the renders' colours. The export gathers every opaque part of the facade into one
 * material ("wall"), with no textures or colours of its own, so its parts are told apart here by
 * their shape and place, triangle by triangle, and each is given its colour (a vertex colour):
 *   - the narrow ends of each tower: charcoal, as the renders' dark sides
 *   - the short upright panels (under the windows, the balcony fronts): orange
 *   - the slabs and ledges: a lighter sand
 *   - everything else upright (the piers and walls): the warm sand of the body
 *   - the podium, under the deck: a pale stone
 * The model itself is left as it is; only the colours it's drawn in change.
 */

// the renders' colours (sRGB), sampled from them and taken down a little, as the sun and the walls'
// glow lift them
const COLOURS = {
  body: '#bb9675',
  ledge: '#ccae90',
  panel: '#b4521a',
  side: '#454c55',
  podium: '#d2c9b9',
}
// an upright piece no taller than this (m) is a panel
const PANEL = 1.5
// how far in from each tower's west and east points (m) its dark end runs
const END = 3.5

// The parts drawn a hair in front of the rest of the walls (see paintFacade)
const FRONT = new Set(['panel', 'side'])

/**
 * Paints the wall geometry by its parts. `toMetres` takes its positions to the model's own y-up
 * metres (x east). Returns a new, unindexed geometry with a colour attribute, so each triangle keeps
 * its own colour, in two groups: the walls' body (group 0), then the orange panels and the charcoal
 * ends (group 1). The export lays thousands of those right on the body's walls, in the same plane
 * (scripts measured some 5,800 panels on body, Dec 2026), and drawn alike the two took the same pixels
 * by turns, orange and sand fighting in blotches as the camera moved: group 1 is drawn with a small
 * constant depth offset (as the trim is: see LOOKS in scene.js), so the coloured part always wins.
 */
export function paintFacade(geometry, toMetres) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
  const pos = g.attributes.position
  const colours = Object.fromEntries(Object.entries(COLOURS).map(([k, css]) => [k, new THREE.Color(css)]))
  const ends = BUILDING.towers.map((t) => [t.west[0], t.east[0]])
  const out = new Float32Array(pos.count * 3)
  // (1 for a triangle drawn in front: FRONT)
  const front = new Uint8Array(pos.count / 3)
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const ab = new THREE.Vector3()
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i).applyMatrix4(toMetres)
    b.fromBufferAttribute(pos, i + 1).applyMatrix4(toMetres)
    c.fromBufferAttribute(pos, i + 2).applyMatrix4(toMetres)
    n.subVectors(c, b).cross(ab.subVectors(a, b)).normalize()
    const top = Math.max(a.y, b.y, c.y)
    const x = (a.x + b.x + c.x) / 3
    let kind
    if (top < BUILDING.deck + 0.5) kind = 'podium'
    else if (Math.abs(n.y) > 0.7) kind = 'ledge'
    else if (ends.some(([w, e]) => (x > w - 1 && x < w + END) || (x < e + 1 && x > e - END))) kind = 'side'
    else kind = top - Math.min(a.y, b.y, c.y) < PANEL ? 'panel' : 'body'
    for (let k = 0; k < 3; k++) colours[kind].toArray(out, (i + k) * 3)
    front[i / 3] = FRONT.has(kind) ? 1 : 0
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3))
  // the body's triangles first, then the front ones, each attribute reordered alike
  const order = []
  for (const want of [0, 1]) for (let t = 0; t < front.length; t++) if (front[t] === want) order.push(t)
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name]
    const size = a.itemSize
    const src = a.array
    const dst = new a.array.constructor(a.count * size)
    order.forEach((t, j) => {
      for (let k = 0; k < 3 * size; k++) dst[j * 3 * size + k] = src[t * 3 * size + k]
    })
    g.setAttribute(name, new THREE.BufferAttribute(dst, size, a.normalized))
  }
  const body = front.length - front.reduce((s, f) => s + f, 0)
  g.clearGroups()
  g.addGroup(0, body * 3, 0)
  g.addGroup(body * 3, (front.length - body) * 3, 1)
  return g
}

/**
 * Stretches the towers upward, everything above the podium's deck `k` times as tall (see site.js,
 * STRETCH), the podium as it is. `toMetres` as above. Returns a new geometry.
 */
export function stretchTowers(geometry, toMetres, k) {
  const g = geometry.clone()
  // (the model's positions and normals are packed in small integers, which can't hold the towers
  // stretched past the model's own bounds: they are unpacked into floats first)
  for (const name of ['position', 'normal']) {
    const a = g.attributes[name]
    if (!a) continue
    const out = new Float32Array(a.count * 3)
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3)
    g.setAttribute(name, new THREE.BufferAttribute(out, 3))
  }
  g.applyMatrix4(toMetres)
  const pos = g.attributes.position
  const nor = g.attributes.normal
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    if (y <= BUILDING.deck) continue
    pos.setY(i, BUILDING.deck + (y - BUILDING.deck) * k)
    // (a slope stretched upright turns its face that much more sideways)
    if (nor) nor.setXYZ(i, ...n.fromBufferAttribute(nor, i).setY(n.y / k).normalize().toArray())
  }
  g.applyMatrix4(toMetres.clone().invert())
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}

/**
 * Stands a part `metres` out from where it lies, along its own normals (the trim: see scene.js, LOOKS).
 * The export lays some 740 of the trim's strips exactly on the walls (measured, Dec 2026); a depth
 * offset alone, measured in the depth buffer's steps, buys too little room at a steep angle from far
 * off (the map's high views), where the walls broke through the strips in sawtooth patches. Moved out
 * a few centimetres for real, the strip is in front at every distance and angle; each vertex moves
 * along its own normal, so the strips stay joined. `toMetres` as above. Returns a new geometry.
 */
export function standOut(geometry, toMetres, metres) {
  const g = geometry.clone()
  const nor = g.attributes.normal
  if (!nor) return g
  g.applyMatrix4(toMetres)
  const pos = g.attributes.position
  const normals = g.attributes.normal
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(normals, i).normalize()
    pos.setXYZ(i, pos.getX(i) + n.x * metres, pos.getY(i) + n.y * metres, pos.getZ(i) + n.z * metres)
  }
  g.applyMatrix4(toMetres.clone().invert())
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
