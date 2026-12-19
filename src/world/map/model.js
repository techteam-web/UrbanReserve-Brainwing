import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { SUN } from '../light'
import { groundZ } from './ground'

/*
 * The Location map: one 3D model of the 25 km square round the reserve, and round it a lighter ring
 * out to the airport (ground and water only, for the views high enough to take it in) (public/map/, made by
 * scripts/map: npm run map), as Rivali's and Rustomjee's maps are. Its lighting is baked, in Blender:
 * the ground's three textures (near, mid and far squares) carry the sun, the sky, and every
 * building's, tree's and hill's shadow; the near buildings carry theirs in a lightmap, the far ones
 * in their colours. So everything is drawn unlit. Its water moves (a shader of its own, shallows to
 * deep by the distance to the shore), and a sky dome and the haze close it in.
 *
 * In the scene's frame (metres, x east, y north, z up, from the reserve). `setNight(k)` blends day to
 * moonlight, `update(view, time)` each frame.
 */
// the 25 km square's half side, and the outer ring's, out to the airport (see scripts/map/outer.mjs)
export const MAP = { half: 12500, outer: 32000 }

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

// the ground fades into the haze over its last few km, so its square edge is never seen (only the outer
// ring reaches it: the inner square's own edge lies on the ring's ground)
function edgeFade(material, from = MAP.outer - 5000, to = MAP.outer - 400) {
  material.onBeforeCompile = (sh) => {
    // (in the scene's frame: the model's own positions may be quantised, with the scale in its nodes)
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vEdge;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 edgeAt = modelMatrix * vec4(transformed, 1.0);\nvEdge = max(abs(edgeAt.x), abs(edgeAt.y));')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vEdge;')
      .replace('#include <fog_fragment>', `#include <fog_fragment>\n#ifdef USE_FOG\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(${from.toFixed(1)}, ${to.toFixed(1)}, vEdge));\n#endif`)
  }
  return material
}

// The inner square's far ground fades into the ring's texture over its last 2 km, so no edge shows
// between the two maps. The ring's render reaches further in with its own trees and buildings
// (scripts/map/outer.mjs, OUTER.band: 2.6 km), over this same ground. The band's inner line wanders
// (by up to 400 m), so the fade never runs in a straight line. Both textures are framed on the centre,
// so the ring's place is the far one's, scaled. The ring's colour takes the material's own (`diffuse`:
// the night's moonlight, setNight) as the far texture's has by then, or the band stays in daylight.
const BAND = 2000
function intoRing(material, ring) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uRing = { value: ring }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRingAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRingAt = (modelMatrix * vec4(transformed, 1.0)).xy;')
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uRing;\nvarying vec2 vRingAt;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      {
        float edge = max(abs(vRingAt.x), abs(vRingAt.y));
        float wander = 200.0 * (sin(vRingAt.x * 0.0013 + vRingAt.y * 0.0009) + sin(vRingAt.y * 0.0021 - vRingAt.x * 0.0004 + 1.7));
        float w = smoothstep(${(MAP.half - BAND).toFixed(1)}, ${(MAP.half - 60).toFixed(1)}, edge + wander * (1.0 - smoothstep(${(MAP.half - 700).toFixed(1)}, ${(MAP.half - 60).toFixed(1)}, edge)));
        if (w > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * texture2D(uRing, 0.5 + (vMapUv - 0.5) * ${(MAP.half / MAP.outer).toFixed(6)}).rgb, w);
      }`,
    )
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

// the near buildings' lightmap, with their windows over it
function nearBuildings(material) {
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vNear;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvNear = (modelMatrix * vec4(transformed, 1.0)).xyz;')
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

// The far buildings carry only their shape: each face is lit here from its own slope (the sun's side
// brighter, the roofs palest), in the white tones the near ones were baked in, a little darker at the
// foot of each wall, as the builder lit them before. Over the last few km to the outer ring they sink
// into the ground, so they give way gradually to the ring's buildings, which are only roofs on its
// ground (the ground under them has their own roofs laid in: see scripts/map/bake.py).
const SINK = { from: 2600, to: 150, depth: 260 }
function farBuildings(material) {
  const before = material.onBeforeCompile
  material.onBeforeCompile = (sh, renderer) => {
    before?.call(material, sh, renderer)
    sh.uniforms.uSun = { value: new THREE.Vector3(...SUN) }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar;')
      .replace(
        '#include <project_vertex>',
        `vec4 farAt = modelMatrix * vec4(transformed, 1.0);
        float inward = ${MAP.half.toFixed(1)} - max(abs(farAt.x), abs(farAt.y));
        farAt.z -= (1.0 - smoothstep(${SINK.to.toFixed(1)}, ${SINK.from.toFixed(1)}, inward)) * ${SINK.depth.toFixed(1)};
        vFar = farAt.xyz;
        vec4 mvPosition = viewMatrix * farAt;
        gl_Position = projectionMatrix * mvPosition;`,
      )
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFar;\nuniform vec3 uSun;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 fn = normalize(cross(dFdx(vFar), dFdy(vFar)));
        float tone = fract(sin(dot(floor(vFar.xy / 23.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 wall = tone < 0.25 ? vec3(0.96, 0.97, 0.97) : tone < 0.5 ? vec3(0.89, 0.91, 0.92) : tone < 0.75 ? vec3(0.81, 0.85, 0.87) : vec3(0.9, 0.86, 0.79);
        float lit = fn.z > 0.5 ? 1.0 : (0.55 + 0.6 * max(dot(fn, uSun), 0.0));
        diffuseColor.rgb *= wall * min(lit, 1.0);
        vec3 fp = vFar;
        ${WINDOWS}`,
      )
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
    // but thinned for the far pieces (within 1.5 m; the ring's within 3.5), it rose through it there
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
  uniform float uTime, uHalf, uOuter, uNight; uniform vec3 uSun, uTint; uniform sampler2D uDf, uDfOuter;
  varying vec3 vW;
  #include <fog_pars_fragment>
  float foot;
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y); }
  float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * noise(p); p = p * 2.03 + vec2(3.1, 1.7); a *= 0.5; } return s; }
  float swell(vec2 p){
    vec2 w = vec2(uTime * 0.016, uTime * 0.010);
    return fbm(p * 0.016 + w) * 0.6 * (1.0 - smoothstep(12.0, 30.0, foot))
         + fbm(p * 0.041 - w * 1.6 + 3.7) * 0.3 * (1.0 - smoothstep(4.0, 11.0, foot))
         + fbm(p * 0.10 + vec2(w.y, -w.x) * 2.6 + 9.1) * 0.1 * (1.0 - smoothstep(1.5, 4.5, foot));
  }
  void main(){
    vec2 p = vW.xy;
    vec2 fw = fwidth(p);
    foot = max(fw.x, fw.y);
    // the distance to the shore: the inner square's own, finer, within it, fading over its last 1.2 km
    // into the outer ring's (which covers the square too), so the water's tone runs on over the edge
    float edge = max(abs(p.x), abs(p.y));
    float toRing = smoothstep(uHalf - 1200.0, uHalf - 30.0, edge);
    float dOut = texture2D(uDfOuter, vec2(0.5 + p.x / (2.0 * uOuter), 0.5 - p.y / (2.0 * uOuter))).r * 800.0;
    float d = toRing < 1.0 ? mix(texture2D(uDf, vec2(0.5 + p.x / (2.0 * uHalf), 0.5 - p.y / (2.0 * uHalf))).r * 800.0, dOut, toRing) : dOut;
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
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(uOuter - 5000.0, uOuter - 400.0, edge));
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
 * `onProgress(fraction)` follows the download. Resolves to { group, sky, leafy, update, setNight }:
 * `leafy` are the trees within `leafy` m of the reserve, for leafy models to stand in for (the
 * model's own simple crowns there are put away): each { at: [x, y], z, h, rot, kind }.
 */
export async function loadMap(gl, { onProgress, leafy: leafyRadius = 0, attempt = 0 } = {}) {
  const ktx = new KTX2Loader().setTranscoderPath('/basis/')
  ktx.detectSupport({ extensions: { has: (n) => Boolean(gl.getExtension(n)), get: (n) => gl.getExtension(n) } })
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  // (a retry asks afresh, past whatever the browser kept of the failed try)
  const url = (file) => `${DIR}${file}${attempt ? `?r=${attempt}` : ''}`
  // (the model is most of the download: its progress stands for the whole)
  const model = gltf.loadAsync(url('urban-reserve-map.glb'), (e) => e.total && onProgress?.(Math.min(0.95, e.loaded / e.total)))
  const tex = (name) =>
    ktx.loadAsync(url(`${name}.ktx2`)).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = 8
      return t
    })
  const depth = (name) => new THREE.TextureLoader().loadAsync(url(`${name}.png`))
  let parts
  try {
    parts = await Promise.all([model, tex('ground-near'), tex('ground-mid'), tex('ground-far'), tex('ground-outer'), tex('buildings'), depth('water-df'), depth('water-df-outer')])
  } finally {
    ktx.dispose()
  }
  const [m, near, mid, far, outer, lightmap, df, dfOuter] = parts
  for (const t of [df, dfOuter]) {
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
    uniforms: { ...THREE.UniformsLib.fog, uTime: { value: 0 }, uHalf: { value: MAP.half }, uOuter: { value: MAP.outer }, uNight: { value: 0 }, uSun: { value: new THREE.Vector3(...SUN) }, uTint: { value: TINT }, uDf: { value: df }, uDfOuter: { value: dfOuter } },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    fog: true,
  })
  const LOOK = {
    Terrain_Near: () => keep(unlit({ map: near })),
    Terrain_Mid: () => keep(unlit({ map: mid })),
    Terrain_Far: () => keep(intoRing(unlit({ map: far }), outer)),
    // (the curtain under its edge: see scripts/map/build.mjs)
    Terrain_Edge: () => keep(intoRing(unlit({ map: far, side: THREE.DoubleSide }), outer)),
    // the outer ring: ground only, its buildings painted in (see scripts/map/outer.mjs)
    Terrain_Outer: () => keep(edgeFade(unlit({ map: outer }))),
    Buildings_Near: () => keep(nearBuildings(unlit({ map: lightmap }))),
    Buildings_Far: () => keep(farBuildings(unlit({}))),
    Bridges: () => keep(unlit({ vertexColors: true })),
    Water: () => water,
    Water_Outer: () => water,
    Trees: () => keep(leaves(unlit({ vertexColors: true }))),
  }
  const group = m.scene
  // (the model is y-up; the scene z-up)
  group.rotation.x = Math.PI / 2
  group.traverse((o) => {
    if (!o.isMesh) return
    const look = LOOK[o.name] ?? (o.name.startsWith('Trees') ? LOOK.Trees : null)
    if (look) o.material = look()
    o.matrixAutoUpdate = false
    o.updateMatrix()
  })
  // the ground under the water, the water a touch above it: water first in depth ties
  for (const name of ['Water', 'Water_Outer']) group.getObjectByName(name)?.traverse((o) => o.isMesh && (o.renderOrder = 1))

  // the nearest trees, handed over for leafy models (their crowns' tops give each tree's height)
  const leafy = []
  if (leafyRadius > 0) {
    group.updateMatrixWorld(true)
    const m4 = new THREE.Matrix4()
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const sc = new THREE.Vector3()
    const gone = new THREE.Matrix4().makeScale(0, 0, 0)
    group.traverse((o) => {
      if (!o.isInstancedMesh || !o.name.startsWith('Trees')) return
      const trunk = o.name.includes('Trunks')
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m4)
        m4.premultiply(o.matrixWorld).decompose(p, q, sc)
        if (Math.hypot(p.x, p.y) > leafyRadius) continue
        o.setMatrixAt(i, gone)
        if (trunk) continue
        const z = groundZ(p.x, p.y)
        // (a round crown's height scale reaches from its centre to its top; a cone's from its base)
        const top = p.z + sc.y
        const r = Math.sin(p.x * 12.9898 + p.y * 78.233) * 43758.5453
        const u = r - Math.floor(r)
        leafy.push({ at: [p.x, p.y], z, h: Math.max(6, top - z) * 1.3, rot: u * Math.PI * 2, kind: Math.floor(u * 7) % 3 })
      }
      o.instanceMatrix.needsUpdate = true
    })
  }

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(40000, 32, 16),
    new THREE.ShaderMaterial({ uniforms: { uZenith: { value: SKY.day.zenith.clone() }, uHorizon: { value: SKY.day.horizon.clone() } }, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false }),
  )
  sky.renderOrder = -1
  sky.frustumCulled = false

  return {
    group,
    sky,
    leafy,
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
