import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { SUN } from '../light'

/*
 * The Location map: one 3D model of the 25 km square round the reserve (public/map/, made by
 * scripts/map: npm run map), as Rivali's and Rustomjee's maps are, its last few km fading into the
 * haze all round (FADE), so its edge is never seen from any view. Its lighting is baked, in Blender:
 * the ground's three textures (near, mid and far squares) carry the sun, the sky, and every
 * building's, tree's and hill's shadow; the near buildings carry theirs in a lightmap, the far ones
 * in their colours. So everything is drawn unlit. Its water moves (a shader of its own, shallows to
 * deep by the distance to the shore), and a sky dome and the haze close it in.
 *
 * In the scene's frame (metres, x east, y north, z up, from the reserve). `setNight(k)` blends day to
 * moonlight, `update(view, time)` each frame.
 */
// the 25 km square's half side
export const MAP = { half: 12500 }
// Where the map fades into the haze, in metres from the reserve: whole out to `from`, gone by `to`, all
// round, well inside the square (whose sides lie 12.5 km off and corners 17.7), so neither its edge nor
// its corners are ever seen, from any view or as the camera turns (the client, Dec 2026). The line it
// fades along wanders, by up to `wander` either way, so from high up the land doesn't end in a ring but
// thins into the haze as the air would have it. Every place shown lies inside it (the furthest, Oberoi
// Sky City Mall, 7.1 km off).
export const FADE = { from: 8400, to: 11200, wander: 1250 }
// the same fade, as GLSL: how far into the haze a point `xy` (the scene's frame) lies, 0 to 1
export const FADE_GLSL = `float hazeAt(vec2 xy){
  float a = atan(xy.y, xy.x);
  float r = length(xy) + ${(FADE.wander * 0.48).toFixed(1)} * sin(a * 3.0 + 1.3) + ${(FADE.wander * 0.32).toFixed(1)} * sin(a * 7.0 + 0.4) + ${(FADE.wander * 0.2).toFixed(1)} * sin(a * 13.0 + 2.1);
  return smoothstep(${FADE.from.toFixed(1)}, ${FADE.to.toFixed(1)}, r);
}`

const DIR = '/map/'
// the moonlight the map takes at night (as the old map's tint: darker, leaning to blue)
// (the old tint multiplied the screen's colours: the same strength here, in three's linear colours)
const TINT = new THREE.Color().setRGB(0.3, 0.38, 0.52, THREE.SRGBColorSpace)
// The haze's colour, by day: the far ground fades into it (scene.js, the fog), and the sky is it for a
// band over the horizon before it turns blue, so where the land fades out it runs into the sky
// unseen, as over Rustomjee's map: no line where the ground ends, no hills standing against the blue.
export const HAZE = '#c6d5e1'
const SKY = {
  day: { zenith: new THREE.Color('#6f98c4'), horizon: new THREE.Color(HAZE) },
  night: { zenith: new THREE.Color('#060d14'), horizon: new THREE.Color('#0b1a21') },
}

// the ground (and what lies on it) fades into the haze over the map's last few km (FADE)
function edgeFade(material) {
  material.onBeforeCompile = (sh) => {
    // (in the scene's frame: the model's own positions may be quantised, with the scale in its nodes)
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vEdgeAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdgeAt = (modelMatrix * vec4(transformed, 1.0)).xy;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vEdgeAt;\n${FADE_GLSL}`)
      .replace('#include <fog_fragment>', '#include <fog_fragment>\n#ifdef USE_FOG\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, hazeAt(vEdgeAt));\n#endif')
  }
  return material
}

// Windows on a building's walls, as Rustomjee's towers have: floors every 3.2 m, bays every 3 m, the
// glass reflecting the sky (paler towards the horizon, the ground's grey below it) more the more
// glancingly it is seen, keeping the shade the wall is in, and taking the night's moonlight. Where
// they would be smaller than a few pixels, the wall takes their average tone instead. `fn` is the
// face's normal, `fp` its point (both in the scene's frame).
const WINDOWS = `
  if (abs(fn.z) < 0.5) {
    vec2 g = vec2(dot(fp.xy, normalize(vec2(-fn.y, fn.x))) / 3.0, fp.z / 3.2);
    vec2 f = fract(g), w = fwidth(g);
    float aa = 1.0 - smoothstep(0.22, 0.6, max(w.x, w.y));
    float pane = smoothstep(0.1, 0.16, f.x) * smoothstep(0.9, 0.84, f.x) * smoothstep(0.22, 0.28, f.y) * smoothstep(0.86, 0.8, f.y);
    vec3 v = normalize(fp - cameraPosition);
    vec3 r = reflect(v, fn);
    vec3 sky = mix(vec3(0.42, 0.55, 0.66), vec3(0.16, 0.3, 0.5), smoothstep(0.0, 0.6, r.z));
    sky = mix(vec3(0.16, 0.18, 0.19), sky, smoothstep(-0.15, 0.04, r.z));
    float fres = 0.3 + 0.7 * pow(1.0 - abs(dot(v, fn)), 3.0);
    vec3 glass = mix(vec3(0.05, 0.08, 0.11), sky, fres);
    glass *= clamp(dot(diffuseColor.rgb, vec3(0.333)) / 0.7, 0.45, 1.15) * diffuse;
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, pane * aa * 0.9);
    diffuseColor.rgb *= 1.0 - (1.0 - aa) * 0.28;
  }`

// The near buildings' lightmap, with their windows over it. They are the only buildings in 3D, within
// 3 km of the reserve (scripts/map/build.mjs, LIT); every one beyond is painted into the ground, roof
// and shadow. Over their last 600 m they sink into the ground, onto their own roofs painted there, so
// the 3D city gives way to the painted one without an edge.
const SINK = { from: 2400, to: 2950, depth: 200 }
function nearBuildings(material) {
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNear;')
      .replace(
        '#include <project_vertex>',
        `vec4 nearAt = modelMatrix * vec4(transformed, 1.0);
        nearAt.z -= smoothstep(${SINK.from.toFixed(1)}, ${SINK.to.toFixed(1)}, length(nearAt.xy)) * ${SINK.depth.toFixed(1)};
        vNear = nearAt.xyz;
        vec4 mvPosition = viewMatrix * nearAt;
        gl_Position = projectionMatrix * mvPosition;`,
      )
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNear;')
      .replace('#include <map_fragment>', `#include <map_fragment>\nvec3 fp = vNear; vec3 fn = normalize(cross(dFdx(vNear), dFdy(vNear)));\n${WINDOWS}`)
  }
  return material
}

// the trees' leaves in clumps, lighter and darker, each crown its own
function leaves(material) {
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;')
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLeaf;
        float leafHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float leafNoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(leafHash(i), leafHash(i + vec3(1,0,0)), f.x), mix(leafHash(i + vec3(0,1,0)), leafHash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(leafHash(i + vec3(0,0,1)), leafHash(i + vec3(1,0,1)), f.x), mix(leafHash(i + vec3(0,1,1)), leafHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.72 + 0.5 * (leafNoise(vLeaf * 1.1) * 0.6 + leafNoise(vLeaf * 2.7) * 0.4);')
  }
  return material
}

const WATER_VERT = `
  varying vec3 vW;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    // drawn a little towards the eye, more the further off: the ground is carved 0.7 m under the water,
    // but thinned for the far pieces (within 1.5 m), it rose through it there
    // (a shift of under a pixel at any distance)
    vec3 toEye = cameraPosition - wp.xyz;
    float far = length(toEye);
    wp.xyz += toEye / far * clamp(far * 0.0012, 1.5, 15.0);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`
// The Mira Road 3D city's water (src/world/city/scene.js, before): pale shallows through turquoise to
// deep teal by the distance to the shore, a slow swell, the sky in it and the sun's glint, a soft line of
// foam; ripples smaller than a few pixels left out, so far water doesn't sparkle.
const WATER_FRAG = `
  uniform float uTime, uHalf, uNight; uniform vec3 uSun, uTint; uniform sampler2D uDf;
  varying vec3 vW;
  #include <fog_pars_fragment>
  float foot;
  ${FADE_GLSL}
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y); }
  // (LITE, for TVs and other weak GPUs: two octaves and the broad swell alone, a sixth of the noise a
  // pixel; the water covers much of the screen, and from the map's heights its finer ripples are a
  // pixel or less)
  #ifdef LITE
  #define OCTAVES 2
  #else
  #define OCTAVES 4
  #endif
  float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < OCTAVES; i++){ s += a * noise(p); p = p * 2.03 + vec2(3.1, 1.7); a *= 0.5; } return s; }
  float swell(vec2 p){
    vec2 w = vec2(uTime * 0.016, uTime * 0.010);
    #ifdef LITE
    return fbm(p * 0.016 + w) * 0.6 * (1.0 - smoothstep(12.0, 30.0, foot));
    #else
    return fbm(p * 0.016 + w) * 0.6 * (1.0 - smoothstep(12.0, 30.0, foot))
         + fbm(p * 0.041 - w * 1.6 + 3.7) * 0.3 * (1.0 - smoothstep(4.0, 11.0, foot))
         + fbm(p * 0.10 + vec2(w.y, -w.x) * 2.6 + 9.1) * 0.1 * (1.0 - smoothstep(1.5, 4.5, foot));
    #endif
  }
  void main(){
    vec2 p = vW.xy;
    vec2 fw = fwidth(p);
    foot = max(fw.x, fw.y);
    // the distance to the shore
    float d = texture2D(uDf, vec2(0.5 + p.x / (2.0 * uHalf), 0.5 - p.y / (2.0 * uHalf))).r * 800.0;
    float e = 2.0, h = swell(p);
    vec2 g = vec2(swell(p + vec2(e, 0.0)) - h, swell(p + vec2(0.0, e)) - h) / e;
    float calm = mix(0.5, 1.0, smoothstep(5.0, 150.0, d));
    vec3 n = normalize(vec3(-g * 22.0 * calm, 1.0));
    vec3 col = mix(vec3(0.58, 0.86, 0.84), vec3(0.34, 0.79, 0.85), smoothstep(0.0, 35.0, d));
    col = mix(col, vec3(0.2, 0.68, 0.8), smoothstep(60.0, 260.0, d));
    col = mix(col, vec3(0.12, 0.52, 0.68), smoothstep(280.0, 750.0, d));
    col *= 0.93 + 0.14 * h;
    vec3 view = normalize(cameraPosition - vW);
    float cloud = smoothstep(0.35, 0.8, fbm(p * 0.0022 + vec2(uTime * 0.005, uTime * 0.003)));
    vec3 sky = mix(vec3(0.62, 0.78, 0.86), vec3(0.92, 0.95, 0.97), cloud);
    float fres = mix(0.05, 0.42, pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0));
    col = mix(col, sky, fres * (0.45 + 0.55 * cloud));
    vec3 hv = normalize(uSun + view);
    float shine = mix(36.0, 10.0, smoothstep(2.0, 12.0, foot));
    col += vec3(1.0, 0.97, 0.9) * pow(max(dot(n, hv), 0.0), shine) * mix(0.22, 0.08, smoothstep(2.0, 12.0, foot)) * (1.0 - uNight);
    float foam = (1.0 - smoothstep(2.0, 14.0, d)) * (0.55 + 0.45 * sin(d * 0.5 - uTime * 1.1));
    col = mix(col, vec3(0.93, 0.95, 0.92), foam * 0.35);
    // (its colours are as seen; the moonlight is three's linear one)
    col = pow(col, vec3(2.2)) * mix(vec3(1.0), uTint, uNight);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    // (the haze after, as three's own materials take it: its colour comes as the screen's, not linear;
    // taken before, it was brightened twice, and the far sea stood out of the haze as a pale line)
    #include <fog_fragment>
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, hazeAt(p));
  }`

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`
const SKY_FRAG = `
  uniform vec3 uZenith, uHorizon; varying vec3 vDir;
  void main() {
    float up = normalize(vDir).z;
    // (the haze's colour up to about 5° over the horizon, the blue coming in slowly above it)
    float t = smoothstep(0.08, 0.7, up);
    gl_FragColor = vec4(mix(uHorizon, uZenith, t * t * (2.0 - t)), 1.0);
    #include <colorspace_fragment>
  }`

/**
 * `loadMap`, tried again (after 1.5, 3 and 6 s) if any of its files fails to come: a dropped
 * connection mid-download, or a file being rewritten as it was read, left the page with no map at
 * all (only the haze, and the drives' lines over it). `gone()` stops it trying for a page that's left.
 */
export async function loadMapSurely(gl, { tries = 4, gone = () => false, ...options } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await loadMap(gl, { ...options, attempt })
    } catch (e) {
      if (attempt + 1 >= tries || gone()) throw e
      console.warn('[map] retrying:', e?.message ?? e)
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt))
    }
  }
}

/**
 * Loads the map onto `gl` (the stage's context: it picks the texture formats the GPU takes).
 * `onProgress(fraction)` follows the download; `quality` 'tv' takes the smaller textures. Resolves to { group, sky, tree, update, setNight }:
 * `tree` is the map's own round tree, for the reserve's plot (see the reserve's plantForest). Every
 * tree about the reserve is the map's own, round and light (the client, Dec 2026: no leafy models).
 */
// the share of the map's trees kept, the nearest to the reserve (see thinTrees): half, and a fifth (about
// the kilometre round the reserve) with the TV's set (TVs, phones and tablets), whose graphics the trees
// weigh on most (measured, Dec 2026: 3.4 times the frame rate of all of them on a weak GPU)
const TREE_SHARE = { high: 0.5, tv: 0.2 }

function thinTrees(group, share) {
  const meshes = []
  group.traverse((o) => o.isInstancedMesh && o.name.startsWith('Trees_') && o.count && meshes.push(o))
  if (!meshes.length) return
  const m4 = new THREE.Matrix4()
  const at = new THREE.Vector3()
  // (each tree's distance from the reserve, across the ground: the scene is z up, the reserve at 0)
  const far = new Map(
    meshes.map((o) => {
      const d = new Float32Array(o.count)
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m4)
        at.setFromMatrixPosition(m4).applyMatrix4(o.matrixWorld)
        d[i] = Math.hypot(at.x, at.y)
      }
      return [o, d]
    }),
  )
  const crowns = meshes.filter((o) => o.name.startsWith('Trees_Crowns')).flatMap((o) => Array.from(far.get(o)))
  if (!crowns.length) return
  crowns.sort((a, b) => a - b)
  const reach = crowns[Math.min(crowns.length - 1, Math.floor(crowns.length * share))]
  const pack = (a, keep) => {
    const n = a.itemSize
    const out = new a.array.constructor(keep.length * n)
    keep.forEach((src, k) => out.set(a.array.subarray(src * n, src * n + n), k * n))
    return new THREE.InstancedBufferAttribute(out, n, a.normalized)
  }
  for (const o of meshes) {
    const d = far.get(o)
    const keep = []
    for (let i = 0; i < o.count; i++) if (d[i] <= reach) keep.push(i)
    if (keep.length === o.count) continue
    o.instanceMatrix = pack(o.instanceMatrix, keep)
    if (o.instanceColor) o.instanceColor = pack(o.instanceColor, keep)
    // (any other value a tree carries, kept with it)
    for (const [name, a] of Object.entries(o.geometry.attributes)) if (a.isInstancedBufferAttribute) o.geometry.setAttribute(name, pack(a, keep))
    o.count = keep.length
    o.visible = keep.length > 0
    o.computeBoundingBox()
    o.computeBoundingSphere()
  }
}

export async function loadMap(gl, { onProgress, quality = 'high', attempt = 0 } = {}) {
  const ktx = new KTX2Loader().setTranscoderPath('/basis/')
  ktx.detectSupport({ extensions: { has: (n) => Boolean(gl.getExtension(n)), get: (n) => gl.getExtension(n) } })
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  // (a retry asks afresh, past whatever the browser kept of the failed try)
  const url = (file) => `${DIR}${file}${attempt ? `?r=${attempt}` : ''}`
  // (the model is most of the download: its progress stands for the whole)
  const model = gltf.loadAsync(url('urban-reserve-map.glb'), (e) => e.total && onProgress?.(Math.min(0.95, e.loaded / e.total)))
  const tex = (name) =>
    // (a TV's set is a quarter the size: see src/world/quality.js)
    ktx.loadAsync(url(`${name}${quality === 'tv' ? '-tv' : ''}.ktx2`)).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = 8
      return t
    })
  const depth = (name) => new THREE.TextureLoader().loadAsync(url(`${name}.png`))
  let parts
  try {
    parts = await Promise.all([model, tex('ground-near'), tex('ground-mid'), tex('ground-far'), tex('buildings'), depth('water-df')])
  } finally {
    ktx.dispose()
  }
  const [m, near, mid, far, lightmap, df] = parts
  for (const t of [df]) {
    t.colorSpace = THREE.NoColorSpace
    // (its rows run from the north, as the shader reads them)
    t.flipY = false
    t.needsUpdate = true
  }
  onProgress?.(1)

  const unlit = (o) => new THREE.MeshBasicMaterial({ toneMapped: false, ...o })
  const materials = []
  const keep = (mat) => (materials.push(mat), mat)
  const water = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsLib.fog, uTime: { value: 0 }, uHalf: { value: MAP.half }, uNight: { value: 0 }, uSun: { value: new THREE.Vector3(...SUN) }, uTint: { value: TINT }, uDf: { value: df } },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    defines: quality === 'tv' ? { LITE: '' } : {},
    fog: true,
  })
  const LOOK = {
    Terrain_Near: () => keep(unlit({ map: near })),
    // (the mid square's corners, and the far square, reach into the haze)
    Terrain_Mid: () => keep(edgeFade(unlit({ map: mid }))),
    Terrain_Far: () => keep(edgeFade(unlit({ map: far }))),
    // (the curtain under its edge: see scripts/map/build.mjs)
    Terrain_Edge: () => keep(edgeFade(unlit({ map: far, side: THREE.DoubleSide }))),
    Buildings_Near: () => keep(nearBuildings(unlit({ map: lightmap }))),
    Bridges: () => keep(edgeFade(unlit({ vertexColors: true }))),
    Water: () => water,
    Trees: () => keep(leaves(unlit({ vertexColors: true }))),
  }
  const group = m.scene
  // (the model is y-up; the scene z-up)
  group.rotation.x = Math.PI / 2
  // (the buildings, the trees and the mid and far ground come in tiles, Buildings_Near_3_-2 and the
  // like, for the culling: each kind's tiles share one material)
  const made = {}
  const kindOf = (name) => (LOOK[name] ? name : ['Buildings_Near', 'Trees', 'Terrain_Mid', 'Terrain_Far'].find((k) => name.startsWith(k)))
  group.traverse((o) => {
    if (!o.isMesh) return
    const kind = kindOf(o.name)
    if (kind) o.material = made[kind] ??= LOOK[kind]()
    o.matrixAutoUpdate = false
    o.updateMatrix()
  })
  // the ground under the water, the water a touch above it: water first in depth ties
  group.getObjectByName('Water')?.traverse((o) => o.isMesh && (o.renderOrder = 1))

  // what lies wholly out in the haze (FADE.to and beyond) is never seen: the far ground's outer tiles,
  // the curtain under the square's edge. Left out, they cost neither a draw nor a triangle.
  group.updateMatrixWorld(true)
  const box = new THREE.Box3()
  const out = []
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.name.startsWith('Water')) return
    o.geometry.computeBoundingBox()
    box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)
    // (the box's nearest point to the reserve, across the ground)
    const nx = Math.max(box.min.x, Math.min(0, box.max.x))
    const ny = Math.max(box.min.y, Math.min(0, box.max.y))
    if (Math.hypot(nx, ny) > FADE.to) out.push(o)
  })
  for (const o of out) {
    o.removeFromParent()
    o.geometry.dispose()
  }

  // the map's own round tree, its crown and its trunk, for the reserve's plot to be planted with (z up,
  // a unit across), each with a run of the colours the map gives them
  const tree = {}
  const sample = (o) => {
    const colors = []
    const c = new THREE.Color()
    const n = o.instanceColor ? Math.min(o.count, 48) : 0
    for (let i = 0; i < n; i++) colors.push(o.getColorAt(Math.floor((i * o.count) / n), c).clone())
    return { geometry: o.geometry.clone().rotateX(Math.PI / 2), material: o.material, colors }
  }
  group.traverse((o) => {
    if (!o.isInstancedMesh || !o.count) return
    if (!tree.crown && o.name.startsWith('Trees_Crowns_Round')) tree.crown = sample(o)
    if (!tree.trunk && o.name.startsWith('Trees_Trunks')) tree.trunk = sample(o)
  })

  // Half the map's trees, the nearest to the reserve, and none beyond (the client, Dec 2026): the
  // trees were some two thirds of everything drawn and 40% of the GPU's work each frame (measured, Dec
  // 2026), most of it in the forest kilometres off, where the ground's own green carries it. The
  // distance that keeps half the crowns is found; every crown, cone and trunk beyond it goes, the rest
  // packed together so the GPU never touches those left out. (After the plot's tree is sampled above.)
  thinTrees(group, TREE_SHARE[quality] ?? TREE_SHARE.high)

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(40000, 32, 16),
    new THREE.ShaderMaterial({ uniforms: { uZenith: { value: SKY.day.zenith.clone() }, uHorizon: { value: SKY.day.horizon.clone() } }, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false }),
  )
  sky.renderOrder = -1
  sky.frustumCulled = false

  return {
    group,
    sky,
    tree: tree.crown && tree.trunk ? tree : null,
    update(eye, time) {
      sky.position.copy(eye)
      water.uniforms.uTime.value = time
    },
    setNight(k) {
      const c = new THREE.Color(1, 1, 1).lerp(TINT, k)
      for (const mat of materials) mat.color.copy(c)
      water.uniforms.uNight.value = k
      sky.material.uniforms.uZenith.value.copy(SKY.day.zenith).lerp(SKY.night.zenith, k)
      sky.material.uniforms.uHorizon.value.copy(SKY.day.horizon).lerp(SKY.night.horizon, k)
    },
  }
}
