// Finishes the Location map for the app, into public/map/: the model (urban-reserve-map.glb) and its
// baked textures (KTX2), from what scripts/map/build.mjs and Blender (scripts/map/bake.py) made in
// models-src/map/. The model is geometry only, as Rivali's is (the textures load beside it):
//   Terrain_Near / _Mid / _Far   the ground, UVs over its ground-near / -mid / -far.ktx2
//   Buildings_Near_<i>_<j>       UVs into buildings.ktx2, their lightmap: the buildings within 3 km,
//                                in 1.5 km tiles (the app culls what is off screen tile by tile); every
//                                building beyond is painted into the ground (bake.py)
//   Bridges                      lit in their vertex colours
//   Water                        drawn by the app's water shader
//   Trees_Crowns_Round / _Cone, Trees_Trunks   the near trees, GPU-instanced (EXT_mesh_gpu_instancing),
//                                in 3 km tiles likewise (the trunks only near the reserve)
// The mid and far ground are in tiles too (Terrain_Mid_<i>_<j>, 6 km), for the same culling. No ring
// round the square any more (the client, Dec 2026: the map lighter, no airport): the app fades the
// square's last few km into the haze instead (src/world/map/model.js), so no edge is ever seen.
// quantised and meshopt-compressed; and every texture again, smaller, for TVs and other weak GPUs
// (*-tv.ktx2: none over 4096 px, about a quarter of the memory; the app picks them, src/world/quality.js).   npm run map (all three steps), or node scripts/map/pack.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshGPUInstancing } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, quantize, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import * as THREE from 'three'
import { SUN } from '../../src/world/light.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WORK = `${ROOT}models-src/map/`
const OUT = `${ROOT}public/map/`
const mb = (f) => `${(statSync(f).size / 1048576).toFixed(2)} MB`

// 0. The rendered ground's outermost pixels: at the frame's edge Blender blends in the sky behind the
// ground, and laid on the map that edge showed as a pale line where the inner square meets the ring.
// Each edge's last few pixels are replaced by the ones just inside it.
async function extendEdges(file, px = 4) {
  const { data, info } = await sharp(file, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  const at = (x, y) => (y * w + x) * 3
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (x >= px && y >= px && x < w - px && y < h - px) continue
      const sx = Math.min(w - 1 - px, Math.max(px, x))
      const sy = Math.min(h - 1 - px, Math.max(px, y))
      data.copy(data, at(x, y), at(sx, sy), at(sx, sy) + 3)
    }
  await sharp(data, { raw: { width: w, height: h, channels: 3 }, limitInputPixels: false }).png().toFile(file.replace('.png', '-edged.png'))
}
for (const piece of ['near', 'mid', 'far']) await extendEdges(`${WORK}baked-ground-${piece}.png`)

// 1. the textures, from Blender's renders: ETC1S with mipmaps (the lightmap at half its bake: its
// soft shading needs no more, and the bake's last noise goes with it)
await sharp(`${WORK}baked-buildings.png`).resize(4096, 4096, { kernel: 'lanczos3' }).png().toFile(`${WORK}baked-buildings-4k.png`)
// (and the mid square's ground, 3 to 7 km off and only ever seen from afar, at 2.3 m a pixel)
await sharp(`${WORK}baked-ground-mid-edged.png`).resize(6144, 6144, { kernel: 'lanczos3' }).png().toFile(`${WORK}baked-ground-mid-6k.png`)
const ktx2 = (from, to) => {
  execFileSync('basisu', ['-ktx2', '-etc1s', '-quality', '85', '-effort', '4', '-mipmap', '-quiet', '-output_file', `${OUT}${to}.ktx2`, `${WORK}${from}.png`], { stdio: 'inherit' })
  console.log(`${to}.ktx2: ${mb(`${OUT}${to}.ktx2`)}`)
}
for (const [from, to] of [
  ['baked-ground-near-edged', 'ground-near'],
  ['baked-ground-mid-6k', 'ground-mid'],
  ['baked-ground-far-edged', 'ground-far'],
  ['baked-buildings-4k', 'buildings'],
])
  ktx2(from, to)
// the TV set: the near ground at 4096 (1.5 m a pixel), the rest at 2048, all but the near seen only
// from afar or high up
for (const [from, to, size] of [
  ['baked-ground-near-edged', 'ground-near', 4096],
  ['baked-ground-mid-6k', 'ground-mid', 2048],
  ['baked-ground-far-edged', 'ground-far', 2048],
  ['baked-buildings-4k', 'buildings', 2048],
]) {
  await sharp(`${WORK}${from}.png`, { limitInputPixels: false }).resize(size, size, { kernel: 'lanczos3' }).png().toFile(`${WORK}${from}-tv.png`)
  ktx2(`${from}-tv`, `${to}-tv`)
}

// 2. the model
await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
const doc = await io.read(`${WORK}source.glb`)
const root = doc.getRoot()
const scene = root.listScenes()[0]
const buffer = root.listBuffers()[0]
const node = (name) => root.listNodes().find((n) => n.getName() === name)
// (the reserve's own outline only cast its shadow in the bake, and the buildings beyond 3 km, and the
// near ones' painted copies, are in the ground now)
for (const name of ['Casters', 'Buildings_Far', 'Buildings_Paint']) node(name)?.dispose()
// (and the outer ring, out to the airport: gone, Dec 2026)
for (const name of ['Terrain_Outer', 'Water_Outer']) node(name)?.dispose()
const KEEP = {
  Terrain_Near: ['POSITION', 'TEXCOORD_0'],
  Terrain_Mid: ['POSITION', 'TEXCOORD_0'],
  Terrain_Far: ['POSITION', 'TEXCOORD_0'],
  Terrain_Edge: ['POSITION', 'TEXCOORD_0'],
  Buildings_Near: ['POSITION', 'TEXCOORD_0'],
  Bridges: ['POSITION', 'COLOR_0'],
  Water: ['POSITION'],
}
for (const [name, keep] of Object.entries(KEEP))
  for (const prim of node(name).getMesh().listPrimitives())
    for (const sem of prim.listSemantics()) if (!keep.includes(sem)) prim.setAttribute(sem, null)

// the near trees: three shapes (a round crown, a cone, a trunk), each drawn once per tree, scaled to
// it; their shading (the sun's side lighter, the underside darker, leaves in clumps) in the shapes'
// colours, each tree's own green in its instance colour
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const linear = (rgb) => rgb.map(lin)
const sun = new THREE.Vector3(...SUN)
function shape(geometry, foliage) {
  // three's shapes stand along y; the map's frame is z-up: lay them along z, base (or centre) at 0
  const g = geometry.toNonIndexed().rotateX(Math.PI / 2)
  g.computeVertexNormals()
  const p = g.attributes.position
  const n = g.attributes.normal
  const col = new Float32Array(p.count * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(n, i)
    const rel = foliage ? Math.min(1, Math.max(0, p.getZ(i) * 0.5 + 0.5)) : 1
    let k = (0.5 + 0.64 * Math.max(0, v.dot(sun))) * (0.68 + 0.32 * rel)
    if (foliage) k *= 0.82 + 0.36 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1)
    col.fill(lin(Math.min(1, k)), i * 3, i * 3 + 3)
  }
  // to glTF's y-up: (x, y, z) → (x, z, −y)
  const pos = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) pos.set([p.getX(i), p.getZ(i), -p.getY(i)], i * 3)
  return { pos, col }
}
// (light: 20, 6 and 8 triangles. A crown is a few pixels across from where the camera flies, and the
// leafy models stand in for the nearest: 80 triangles a crown made 3.6 million a frame, Dec 2026)
const round = shape(new THREE.IcosahedronGeometry(1, 0), true)
const cone = shape(new THREE.ConeGeometry(1, 1, 6, 1, true).translate(0, 0.5, 0), true)
const trunk = shape(new THREE.CylinderGeometry(1, 1, 1, 4, 1, true).translate(0, 0.5, 0), false)

// the near trees: x y z r h seed species (see build.mjs)
const trees = JSON.parse(readFileSync(`${WORK}trees-near.json`))
const PALETTE = [
  [0.17, 0.33, 0.14],
  [0.29, 0.48, 0.19],
  [0.44, 0.56, 0.22],
  [0.21, 0.39, 0.27],
]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const green = (s, sp) => {
  let c = s < 0.35 ? mix(PALETTE[0], PALETTE[1], s / 0.35) : s < 0.7 ? mix(PALETTE[1], PALETTE[2], (s - 0.35) / 0.35) : mix(PALETTE[3], PALETTE[0], (s - 0.7) / 0.3)
  if (sp === 3) c = mix(c, [0.46, 0.56, 0.21], 0.55)
  if (sp === 2) c = mix(c, [0.13, 0.3, 0.2], 0.5)
  return linear(c)
}
const sets = { round: [], cone: [], trunk: [] }
const TRUNKS = 900
for (const [x, y, z, r, h, seed, sp] of trees) {
  // crowns as the city drew them: [centre or base height, scale x, y, z]
  if (sp === 2) sets.cone.push([x, y, z + h * 0.2, r * 0.85, r * 0.85, h * 0.8, green(seed, sp)])
  else if (sp === 0) sets.round.push([x, y, z + h - r * 0.92, r, r, r * 0.92, green(seed, sp)])
  else if (sp === 1) sets.round.push([x, y, z + h - r * 1.45, r * 0.72, r * 0.72, r * 1.45, green(seed, sp)])
  else sets.round.push([x, y, z + h - r * 0.18, r, r, r * 0.3, green(seed, sp)])
  // (a trunk is under its crown, and from the heights the map is seen from, a pixel at most: only the
  // trees near the reserve, where the views come down close, keep one; 380,000 triangles a frame went)
  if (Math.hypot(x, y) > TRUNKS) continue
  const th = sp === 0 ? h - 1.6 * r : sp === 1 ? h - 2.4 * r : sp === 2 ? 0.3 * h : 0.95 * h
  const tr = sp === 3 ? 0.2 : 0.14 + 0.035 * r
  sets.trunk.push([x, y, z, tr, tr, Math.max(th, 1), linear([0.37, 0.3, 0.23])])
}
const instancing = doc.createExtension(EXTMeshGPUInstancing).setRequired(true)
const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)
// (each shape's trees in 3 km tiles, so the app can leave out the tiles off screen: tiles any smaller
// cost a TV more in draws than they saved it in triangles)
const TREE_TILE = 3000
const tiled = (list, size) => {
  const out = new Map()
  for (const t of list) {
    const key = `${Math.floor(t[0] / size)}_${Math.floor(t[1] / size)}`
    if (!out.has(key)) out.set(key, [])
    out.get(key).push(t)
  }
  return [...out]
}
for (const [shapeName, geo, all] of [
  ['Trees_Crowns_Round', round, sets.round],
  ['Trees_Crowns_Cone', cone, sets.cone],
  ['Trees_Trunks', trunk, sets.trunk],
])
for (const [key, list] of tiled(all, TREE_TILE)) {
  const name = `${shapeName}_${key}`
  const prim = doc.createPrimitive().setAttribute('POSITION', acc('VEC3', geo.pos)).setAttribute('COLOR_0', acc('VEC3', new Float32Array(geo.col)))
  const t = new Float32Array(list.length * 3)
  const s = new Float32Array(list.length * 3)
  const c = new Float32Array(list.length * 3)
  list.forEach(([x, y, z, sx, sy, sz, col], i) => {
    t.set([x, z, -y], i * 3)
    s.set([sx, sz, sy], i * 3)
    c.set(col, i * 3)
  })
  const inst = instancing.createInstancedMesh().setAttribute('TRANSLATION', acc('VEC3', t)).setAttribute('SCALE', acc('VEC3', s)).setAttribute('_COLOR_0', acc('VEC3', c))
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setExtension('EXT_mesh_gpu_instancing', inst))
}
console.log(`trees: ${sets.round.length} round crowns, ${sets.cone.length} cones, ${sets.trunk.length} trunks, in ${TREE_TILE} m tiles`)

// the near buildings in 1.5 km tiles, each triangle to the tile its middle is in (a building on a tile's
// edge is cut there, its two parts meeting as they stood)
const BUILDING_TILE = 1500
{
  const src = node('Buildings_Near')
  const prim = src.getMesh().listPrimitives()[0]
  const pos = prim.getAttribute('POSITION').getArray()
  const uv = prim.getAttribute('TEXCOORD_0').getArray()
  const idx = prim.getIndices().getArray()
  const tiles = new Map()
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [idx[k], idx[k + 1], idx[k + 2]]
    // (glTF's frame: x east, z south)
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3
    const y = -(pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3
    const key = `${Math.floor(x / BUILDING_TILE)}_${Math.floor(y / BUILDING_TILE)}`
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key).push(a, b, c)
  }
  for (const [key, list] of tiles) {
    const map = new Map()
    const P = []
    const U = []
    const I = new Uint32Array(list.length)
    list.forEach((v, k) => {
      if (!map.has(v)) {
        map.set(v, P.length / 3)
        P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])
        U.push(uv[v * 2], uv[v * 2 + 1])
      }
      I[k] = map.get(v)
    })
    const p = doc
      .createPrimitive()
      .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
      .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(U)))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(I).setBuffer(buffer))
    scene.addChild(doc.createNode(`Buildings_Near_${key}`).setMesh(doc.createMesh(`Buildings_Near_${key}`).addPrimitive(p)))
  }
  src.dispose()
  console.log(`buildings: ${idx.length / 3} triangles in ${tiles.size} tiles of ${BUILDING_TILE} m`)
}

// the far buildings' walls share their corners now they carry nothing else; the far ground is thinned
// to within 1.5 m, the mid to within 0.6 m, their edges kept (the pieces still meet)
await doc.transform(weld())
await MeshoptSimplifier.ready
for (const [name, metres] of [
  ['Terrain_Far', 1.5],
  ['Terrain_Mid', 0.6],
]) {
  const prim = node(name).getMesh().listPrimitives()[0]
  const pos = prim.getAttribute('POSITION').getArray()
  const uv = prim.getAttribute('TEXCOORD_0').getArray()
  const [kept] = MeshoptSimplifier.simplify(new Uint32Array(prim.getIndices().getArray()), pos, 3, 0, metres, ['LockBorder', 'ErrorAbsolute'])
  // (only the vertices still used)
  const map = new Int32Array(pos.length / 3).fill(-1)
  const P = []
  const U = []
  const idx = new Uint32Array(kept.length)
  kept.forEach((v, k) => {
    if (map[v] < 0) {
      map[v] = P.length / 3
      P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])
      U.push(uv[v * 2], uv[v * 2 + 1])
    }
    idx[k] = map[v]
  })
  prim.getAttribute('POSITION').setArray(new Float32Array(P))
  prim.getAttribute('TEXCOORD_0').setArray(new Float32Array(U))
  prim.getIndices().setArray(idx)
  console.log(`${name}: ${kept.length / 3} triangles`)
}
// the mid and far ground in 3 km tiles (each triangle to the tile its middle is in), as the buildings
// are, so the app leaves out what is off screen
const GROUND_TILE = 6000
for (const name of ['Terrain_Mid', 'Terrain_Far']) {
  const src = node(name)
  const prim = src.getMesh().listPrimitives()[0]
  const pos = prim.getAttribute('POSITION').getArray()
  const uv = prim.getAttribute('TEXCOORD_0').getArray()
  const idx = prim.getIndices().getArray()
  const tiles = new Map()
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [idx[k], idx[k + 1], idx[k + 2]]
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3
    const y = -(pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3
    const key = `${Math.floor(x / GROUND_TILE)}_${Math.floor(y / GROUND_TILE)}`
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key).push(a, b, c)
  }
  for (const [key, list] of tiles) {
    const map = new Map()
    const P = []
    const U = []
    const I = new Uint32Array(list.length)
    list.forEach((v, k) => {
      if (!map.has(v)) {
        map.set(v, P.length / 3)
        P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2])
        U.push(uv[v * 2], uv[v * 2 + 1])
      }
      I[k] = map.get(v)
    })
    const p = doc
      .createPrimitive()
      .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
      .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(U)))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(I).setBuffer(buffer))
    scene.addChild(doc.createNode(`${name}_${key}`).setMesh(doc.createMesh(`${name}_${key}`).addPrimitive(p)))
  }
  src.dispose()
  console.log(`${name}: in ${tiles.size} tiles of ${GROUND_TILE} m`)
}

await doc.transform(dedup(), prune(), quantize({ quantizePosition: 16, quantizeTexcoord: 16, quantizeColor: 8, quantizeNormal: 8 }), meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 16, quantizeTexcoord: 16, quantizeColor: 8 }))
await io.write(`${OUT}urban-reserve-map.glb`, doc)
console.log(`urban-reserve-map.glb: ${mb(`${OUT}urban-reserve-map.glb`)}`)
