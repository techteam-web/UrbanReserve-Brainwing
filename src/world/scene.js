import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
// the glTF-only Draco decoder, as URLs Vite can serve in dev and fingerprint in the build
import dracoJs from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'
import dracoWasm from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'
// (its plain-JavaScript build, fetched only where WebAssembly is missing)
import dracoPlain from 'three/examples/jsm/libs/draco/gltf/draco_decoder.js?url'
import { reduced } from '../gsap/gsapConfig'
import { SITE } from '../data/content'
import { forest, PONDS, STRETCH } from './site'
import { duskSky, glassSky, skyEnvironment } from './textures'
import { createBridges } from './bridges'
import { paintFacade, standOut, stretchTowers } from './facade'
import { rotate, toLngLat, toLocal } from './geo'
import { HDRI, SUN, SUN_AZ } from './light'
import { createBoats, createWater, prepareBoat } from './water'
import { HAZE } from './map/model'

const RAD = Math.PI / 180
const SUN_DIR = new THREE.Vector3(...SUN)

// The HDRI is y-up; standing it z-up (x 90°) and turning it about z puts its sun at SUN_AZ.
const ENV_ROTATION = new THREE.Euler(Math.PI / 2, 0, (HDRI.sunAz - SUN_AZ) * RAD)
// the same sun, in the HDRI's own y-up frame, for the stand-in sky
const ENV_SUN = SUN_DIR.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(ENV_ROTATION).invert())

const loader = (() => {
  let l
  return () => {
    if (l) return l
    const draco = new DRACOLoader().setDecoderPath({ js: dracoJs, wasm: dracoWasm })
    // (the loader takes its plain build only by a path of its own: set here, it uses it without WebAssembly)
    draco.decoderPaths.dep_js = dracoPlain
    l = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder)
    return l
  }
})()

// The HDRI as a texture, decoded in a worker (or here, where a worker can't be had).
function loadHdri(url) {
  const here = () => new EXRLoader().loadAsync(url)
  return new Promise((resolve, reject) => {
    let worker
    try {
      worker = new Worker(new URL('./hdri.worker.js', import.meta.url), { type: 'module' })
    } catch {
      here().then(resolve, reject)
      return
    }
    worker.onmessage = ({ data: d }) => {
      worker.terminate()
      if (d.error) return reject(new Error(d.error))
      const tex = new THREE.DataTexture(d.data, d.width, d.height, d.format, d.type)
      tex.colorSpace = d.colorSpace ?? THREE.LinearSRGBColorSpace
      tex.minFilter = tex.magFilter = THREE.LinearFilter
      tex.needsUpdate = true
      resolve(tex)
    }
    worker.onerror = () => {
      worker.terminate()
      here().then(resolve, reject)
    }
    worker.postMessage(new URL(url, location.href).href)
  })
}

// Parsed once and reused on later visits; each scene clones what it changes.
// (the boats only where the scene has its own water)
// (the plot's trees are the map's own round ones, see plantForest: no tree models of their own)
const MODELS = ['urban', 'bird']
const BOATS = ['FishingBoat', 'FishingBoat2', 'low_poly_fishing_boat-v1', 'Yatch1']
const models = new Map()
// `onEach(done, total)` hears about every model as it arrives (at once on later visits)
function loadModels(names, onEach) {
  const jobs = names.map((n) => {
    if (!models.has(n)) {
      const job = loader().loadAsync(`/models/${n}.glb`)
      job.catch(() => models.delete(n))
      models.set(n, job)
    }
    return models.get(n)
  })
  let done = 0
  jobs.forEach((p) => p.then(() => onEach?.(++done, names.length), () => {}))
  return Promise.all(jobs).then((list) => Object.fromEntries(names.map((n, i) => [n, list[i]])))
}

// The building's looks, by the material names scripts/building.mjs gives it (its export has no
// textures). The metal ones (glass and frames) reflect a sky of their own (glassSky). Walls and
// glass are two-sided, as in the export, whose panes don't all face out.
// It wears the renders' colours: its walls in their sand, orange and charcoal (painted part by part,
// facade.js), a little lit from within so the sides the sun misses don't go muddy, the frames that
// outline the towers in cream, and the glass the renders' pale aqua.
// The export lays its trim strips (the tall bands down the towers' faces and edges) right on the
// walls, millimetres apart: drawn as they are, the two took the same pixels by turns, in wavy
// blotches that crawled as the camera turned. The trim is drawn a hair in front of the walls with a
// small constant depth offset (about a centimetre at the Reserve view, whatever the angle), so it
// settles those near-ties and nothing else. A slope-scaled offset must not be used: pushing the
// walls back that way let the panes and frames recessed behind them poke through every window's
// edge, in ragged teeth. (The streaks all over the towers were their own shadow: see build().)
const WALL_GLOW = 0.26
// how far the trim stands off the walls (m): see standOut in facade.js
const TRIM_OUT = 0.03
// the building's flat, plain parts, the only ones that take its shadow (see build())
const FLAT = ['roof', 'paving', 'green']
const LOOKS = {
  wall: { color: '#ffffff', vertexColors: true, roughness: 0.75, emissive: '#ffffff', emissiveIntensity: WALL_GLOW, side: THREE.DoubleSide },
  trim: { color: '#efe4c4', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -8 },
  frame: { color: '#4a4036', roughness: 0.4, metalness: 0.7, envMapIntensity: 1.1 },
  glass: { color: '#8cc6d6', roughness: 0.08, metalness: 0.9, envMapIntensity: 1.25, side: THREE.DoubleSide },
  roof: { color: '#b9bcb3', roughness: 0.9 },
  green: { color: '#6f9d5c', roughness: 0.95 },
  paving: { color: '#ddd2bb', roughness: 0.85 },
}

// Beams keep a radius of at least `uPx` screen pixels however far away they are: each vertex is
// rebuilt from the centre line, pushed out by the larger of the real radius and a distance-scaled one.
const BEAM_VERT = `
  uniform float uR; uniform float uPx;
  varying vec2 vUv; varying vec3 vN; varying vec3 vV;
  void main() {
    vUv = uv;
    vec3 c = position - normal * uR;
    float d = length((modelViewMatrix * vec4(c, 1.0)).xyz);
    vec4 mv = modelViewMatrix * vec4(c + normal * max(uR, d * uPx * 0.00062), 1.0);
    vV = -mv.xyz; vN = normalMatrix * normal;
    gl_Position = projectionMatrix * mv;
  }`
const BEAM_FRAG = `
  uniform vec3 uColor; uniform float uOpacity; uniform float uTime;
  varying vec2 vUv; varying vec3 vN; varying vec3 vV;
  void main() {
    float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float fall = pow(1.0 - vUv.y, 2.2);
    float shimmer = 0.85 + 0.15 * sin(uTime * 1.7 + vUv.y * 40.0);
    gl_FragColor = vec4(uColor, uOpacity * fall * (0.2 + rim * rim) * shimmer);
  }`

function beam(radius, height, color, opacity, px = 3) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uTime: { value: 0 }, uR: { value: radius }, uPx: { value: px } },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 40, 1, true).rotateX(Math.PI / 2).translate(0, 0, height / 2), mat)
  mesh.userData.base = opacity
  return mesh
}

/*
 * The reserve as a MapLibre custom layer: three.js draws into the map's own WebGL context using a
 * camera rebuilt from MapLibre's matrices each frame. Scene units are metres, x east, y north,
 * z up, with the origin on the ground at SITE.at. Lit by the HDRI plus a matching sun.
 * `onProgress(part, fraction)` reports loading: 'models', then 'light' when the HDRI is in. `sea`
 * false leaves out the scene's own water, bridges and boats, where the map draws its own (the city);
 * `ground` false leaves out the ground the towers' shadow falls on, where the map casts it (the city's
 * shadows, which a building in front of it hides: this scene's showed through them).
 */
export function createReserve({ places, shadows = true, sea = true, ground: catches = true, onFrame, onProgress }) {
  const scene = new THREE.Scene()
  scene.environmentRotation.copy(ENV_ROTATION)
  const camera = new THREE.PerspectiveCamera()
  camera.matrixAutoUpdate = false
  camera.matrixWorldAutoUpdate = false
  const clip = new THREE.Matrix4()
  // the stage's frame stands on sea level; this scene's on the ground at the reserve
  const lift = new THREE.Matrix4()
  const pose = { clip, inverse: new THREE.Matrix4(), eye: camera.position, camera, time: 0 }
  const state = { landmarks: [], beacon: 0, beaconTarget: 0 }
  // `sky` asks for the stand-in sky, needed only if the HDRI can't be had; `pmrem` prefilters them
  // all, once `filtering` (its shader compiled)
  const env = { target: null, sky: false, hdr: null, water: null, glass: null, pmrem: null, filtering: false }
  let map, renderer, boats, ground = 0, last = performance.now(), disposed = false
  // the building's metal materials, which reflect env.glass
  const metals = []
  // the building's materials by look (LOOKS), for the night: its glass lit from within
  const looked = {}
  // resolves once the HDRI lights the scene (or has failed, leaving the stand-in sky)
  let lightUp
  const lit = new Promise((r) => (lightUp = r))
  // the shader warm-up the preloader asks for: compiled from inside a render call, then the scene
  // goes live and a few frames are drawn
  const warming = { waiting: [], started: false, live: false, frames: 0 }
  // downloads start straight away, alongside the map's own start-up
  const assets = loadModels(sea ? [...MODELS, ...BOATS] : MODELS, (done, total) => onProgress?.('models', done / total))
  assets.catch(() => {}) // a failure surfaces through build(); this only stops an unhandled warning
  loadHdri(HDRI.url)
    .then((tex) => (disposed ? tex.dispose() : (env.hdr = tex)))
    .catch(() => (env.sky = true))
  // far water and towers fade into the same golden haze as the map
  scene.fog = new THREE.Fog(HAZE, 14000, 60000)
  const water = sea ? createWater() : { mesh: null, ready: Promise.resolve(), update() {}, settle() {}, setNight() {}, levelAt: () => 0 }
  if (water.mesh) scene.add(water.mesh)
  // the bridges over it, which the map's own roads went under
  const bridges = sea ? createBridges() : { group: null, update() {}, settle() {}, setNight() {} }
  if (bridges.group) scene.add(bridges.group)
  const mixers = []
  const flocks = []
  // every bird of every flock in one mesh (see drawFlocks)
  let birds = null

  const site = new THREE.Group()
  site.rotation.z = -SITE.heading * RAD
  scene.add(site)

  // light: the HDRI does the soft fill and reflections, the sun the modelling and the shadows, and a
  // faint cool light from the other side keeps the faces the sun misses from going flat
  const hemi = new THREE.HemisphereLight('#e6f0fa', '#a7ae9f', 0.4)
  hemi.position.set(0, 0, 1)
  const sun = new THREE.DirectionalLight('#fff3e2', 3)
  sun.position.copy(SUN_DIR).multiplyScalar(700)
  const fill = new THREE.DirectionalLight('#d2e2f5', 0.5)
  fill.position.set(-SUN[0], -SUN[1], 0.8).multiplyScalar(700)
  scene.add(hemi, sun, sun.target, fill)
  if (shadows) {
    sun.castShadow = true
    // seen from the sun the towers' long shadows fall behind them, so this covers the whole plot
    Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 50, far: 1600 })
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.5
    sun.shadow.radius = 2.5
  }
  // the ground for the shadows: wide enough for the towers' (about 280 m long in this low sun), as soft
  // as the city's own around them
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.ShadowMaterial({ opacity: 0.42, color: '#07120c' }))
  shadowCatcher.receiveShadow = true
  if (catches) scene.add(shadowCatcher)

  // fx: a beam of light over the reserve, and a pulse at each chosen place
  const beacon = new THREE.Group()
  beacon.add(beam(5, 900, '#ffd58a', 0.9, 3), beam(16, 700, '#f0b46a', 0.45, 10))
  beacon.visible = false
  scene.add(beacon)

  // the pulses are made as they are needed: one per place lit at once, a thin beam of light over it
  // (the marker over it is the pin's own, on the page: Markers.jsx)
  const pulses = []
  const makePulse = () => {
    const g = new THREE.Group()
    g.add(beam(2.2, 160, '#ffb36b', 0.9, 2.5))
    g.visible = false
    scene.add(g)
    pulses.push(g)
    return g
  }
  // sits a pulse on the ground at each chosen place and parks the rest
  const placePulses = () => {
    state.landmarks.forEach((i, k) => {
      const g = pulses[k] ?? makePulse()
      const [x, y] = toLocal(SITE.at, places[i].at)
      g.position.set(x, y, (map?.queryTerrainElevation(places[i].at) ?? ground) - ground + 0.5)
      g.visible = true
    })
    for (const g of pulses.slice(state.landmarks.length)) g.visible = false
  }

  // birds circle the towers in two loose flocks
  function addFlock(gltf, { radius, height, period, dir, scale, phase }) {
    const root = gltf.scene.clone()
    const gold = new THREE.MeshStandardMaterial({ color: '#d8b36c', metalness: 0.65, roughness: 0.35, emissive: '#6b4a14', emissiveIntensity: 0.35, side: THREE.DoubleSide })
    root.traverse((o) => o.isMesh && (o.material = gold))
    // (the flock's own meshes only move: drawFlocks draws them all as one)
    root.traverse((o) => o.isMesh && (o.visible = false))
    root.position.set(-30, 0, 55) // formation centre to the origin
    const holder = new THREE.Group()
    holder.rotation.x = Math.PI / 2 // glTF y-up to z-up; the flock flies along -y
    holder.scale.setScalar(scale)
    holder.add(root)
    const pivot = new THREE.Group()
    pivot.add(holder)
    pivot.userData = { radius, height, period, dir, phase }
    scene.add(pivot)
    const mixer = new THREE.AnimationMixer(root)
    gltf.animations.forEach((clip) => mixer.clipAction(clip).play())
    mixer.setTime(phase * 4)
    mixers.push(mixer)
    flocks.push(pivot)
  }

  // The birds, 13 to a flock, each a body and two wings that flap (the model's own animation), were
  // 78 meshes, so 78 draws a frame: over half the scene's (measured, Dec 2026), and a draw costs a
  // TV's processor dearly. Their meshes still move as before, hidden; each frame their corners, a
  // couple of thousand, are copied where they now are into one mesh, drawn once.
  function drawFlocks() {
    if (!flocks.length) return
    if (!birds) {
      const parts = []
      for (const f of flocks) f.traverse((o) => o.isMesh && parts.push(o))
      if (!parts.length) return
      const geos = parts.map((o) => (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry))
      const count = geos.reduce((n, g) => n + g.attributes.position.count, 0)
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage))
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage))
      const mesh = new THREE.Mesh(geometry, parts[0].material)
      // (it moves everywhere round the towers: never culled)
      mesh.frustumCulled = false
      mesh.castShadow = parts[0].castShadow
      scene.add(mesh)
      birds = { mesh, parts, geos, v: new THREE.Vector3(), n: new THREE.Matrix3() }
    }
    const { mesh, parts, geos, v, n } = birds
    const pos = mesh.geometry.attributes.position
    const nor = mesh.geometry.attributes.normal
    let k = 0
    for (const f of flocks) f.updateMatrixWorld(true)
    parts.forEach((o, i) => {
      const src = geos[i].attributes
      n.getNormalMatrix(o.matrixWorld)
      for (let j = 0; j < src.position.count; j++, k++) {
        v.fromBufferAttribute(src.position, j).applyMatrix4(o.matrixWorld)
        pos.setXYZ(k, v.x, v.y, v.z)
        if (src.normal) {
          v.fromBufferAttribute(src.normal, j).applyMatrix3(n).normalize()
          nor.setXYZ(k, v.x, v.y, v.z)
        }
      }
    })
    pos.needsUpdate = true
    nor.needsUpdate = true
  }

  function updateFlocks(t) {
    for (const f of flocks) {
      const { radius, height, period, dir, phase } = f.userData
      const a = dir * (t / period) * Math.PI * 2 + phase
      const r = radius * (1 + 0.18 * Math.sin(a * 2 + phase))
      f.position.set(Math.cos(a) * r, Math.sin(a) * r, height + 12 * Math.sin(a * 1.5))
      const heading = Math.atan2(Math.cos(a) * dir, -Math.sin(a) * dir) // tangent direction
      f.rotation.set(0, 0, heading + Math.PI / 2)
    }
  }

  async function build() {
    const pondWater = new THREE.MeshStandardMaterial({ color: '#2a9fb0', roughness: 0.04, metalness: 0.2, envMapIntensity: 1.4 })
    for (const p of PONDS) {
      const pond = new THREE.Mesh(new THREE.CircleGeometry(1, 40), pondWater)
      pond.scale.set(p.r[0], p.r[1], 1)
      pond.rotation.z = -p.rot * RAD
      pond.position.set(p.at[0], p.at[1], 0.35)
      site.add(pond)
    }

    const gltf = await assets
    if (disposed) return

    // the towers on their podium, in plan metres but y-up, stood up
    const building = gltf.urban.scene.clone()
    // (its parts in place, in its own metres, for painting the walls)
    building.updateMatrixWorld(true)
    building.traverse((o) => {
      if (!o.isMesh) return
      const look = o.material.name
      if (look === 'wall') o.geometry = paintFacade(o.geometry, o.matrixWorld)
      // (the towers taller on the map: see site.js. A copy, so the model kept for later visits is as it was)
      o.geometry = stretchTowers(o.geometry, o.matrixWorld, STRETCH)
      // (the trim stood 3 cm off the walls it lies on: see standOut)
      if (look === 'trim') o.geometry = standOut(o.geometry, o.matrixWorld, TRIM_OUT)
      o.material = new THREE.MeshStandardMaterial(LOOKS[look])
      // the walls in two groups (paintFacade): their body, and the panels and dark ends that lie on it,
      // drawn a hair in front (a constant offset, as the trim's, half its size)
      if (look === 'wall') o.material = [o.material, new THREE.MeshStandardMaterial({ ...LOOKS.wall, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4 })]
      for (const m of [o.material].flat()) {
        // the walls' glow is their own colour's, not a white wash over it
        if (look === 'wall') m.onBeforeCompile = (sh) => (sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;'))
        if (LOOKS[look]?.metalness) metals.push(m)
        ;(looked[look] ??= []).push(m)
      }
      // It casts its shadow, but only its flat parts take one. The sun's shadow map is spread over
      // the whole plot (some 15 cm a texel), coarser than the balconies, fins and frames are deep:
      // on the facade they shadowed it in streaks that crawled as the camera circled, which read as
      // z-fighting all over the towers. The faces the sun misses still go darker with its light.
      o.castShadow = true
      o.receiveShadow = FLAT.includes(look)
    })
    building.rotation.x = Math.PI / 2
    site.add(building)
    dressMetals()

    addFlock(gltf.bird, { radius: 150, height: 120, period: 46, dir: 1, scale: 0.42, phase: 0 })
    addFlock(gltf.bird, { radius: 95, height: 72, period: 34, dir: -1, scale: 0.34, phase: 2.1 })

    // fishing boats on the creek and the sea, sized up a little so they read from the air
    if (!sea) return map?.triggerRepaint()
    boats = createBoats({
      fishing: [prepareBoat(gltf.FishingBoat, 34), prepareBoat(gltf.FishingBoat2, 30), prepareBoat(gltf['low_poly_fishing_boat-v1'], 26)],
      yacht: [prepareBoat(gltf.Yatch1, 38, { draft: 0.25 })],
    })
    scene.add(boats.group)
    boats.settle(water.levelAt)
    map?.triggerRepaint()
  }

  // The building's metal reflects a sky of its own (glassSky) once it is prefiltered.
  function dressMetals() {
    if (!env.glass) return
    for (const m of metals) {
      m.envMap = env.glass.texture
      m.needsUpdate = true
    }
  }

  /*
   * Prefiltering an environment (PMREM) compiles a heavy filter shader the first time, which can
   * hold the page for a second. So the scene keeps one generator, and its filter is compiled in
   * the background first (in parallel where the browser can). That reaches into the generator's
   * internals (three r186): should they change, the filter just compiles on first use as before.
   * It needs the render target the filter draws into, so the program matches; hence it runs
   * inside a render call too.
   */
  function warmPrefilter() {
    try {
      env.pmrem._setSize(256)
      env.pmrem._allocateTargets().dispose()
      const filter = new THREE.Mesh(env.pmrem._lodMeshes[0].geometry, env.pmrem._ggxMaterial)
      renderer.setRenderTarget(env.pmrem._pingPongRenderTarget)
      const compiled = renderer.compileAsync(filter, camera)
      renderer.setRenderTarget(null)
      return compiled
    } catch {
      return Promise.resolve()
    }
  }

  // Environment maps are prefiltered here, inside the map's render call, where MapLibre expects the
  // GL state to change, one a frame so no single frame does it all: the water's golden sky first,
  // then the building's glass sky, then the HDRI once it has decoded (or a stand-in sky if it can't be
  // had).
  function updateEnvironment() {
    if (!env.pmrem) {
      env.pmrem = new THREE.PMREMGenerator(renderer)
      renderer.resetState()
      warmPrefilter().then(() => (env.filtering = true))
      return
    }
    if (!env.filtering) return
    if (!env.water && water.mesh) {
      renderer.resetState()
      env.water = duskSky(env.pmrem, SUN_DIR)
      water.mesh.material.envMap = env.water.texture
      water.mesh.material.needsUpdate = true
      return
    }
    if (!env.glass) {
      renderer.resetState()
      env.glass = glassSky(env.pmrem, SUN_DIR)
      dressMetals()
      return
    }
    if (!env.sky && !env.hdr) return
    renderer.resetState()
    let next
    if (env.hdr) {
      env.hdr.mapping = THREE.EquirectangularReflectionMapping
      next = env.pmrem.fromEquirectangular(env.hdr)
      env.hdr.dispose()
      env.hdr = null
      onProgress?.('light', 1)
    } else {
      next = skyEnvironment(env.pmrem, ENV_SUN)
    }
    lightUp()
    env.sky = false
    env.target?.dispose()
    env.target = next
    scene.environment = next.texture
  }

  // Sits the scene on the terrain once elevation tiles arrive; re-run as finer tiles load.
  function settle() {
    if (!map) return
    // (a flat map, without the map's own terrain, stands the scene on the ground at 0)
    const e0 = map.queryTerrainElevation(SITE.at)
    if (e0 == null && map.getTerrain()) return
    ground = e0 ?? 0
    lift.makeTranslation(0, 0, ground)
    if (held) held.position.z = -ground
    const plan = (x, y) => toLngLat(SITE.at, ...rotate([x, y], SITE.heading))
    let top = 0
    for (const mesh of state.trees ?? []) {
      const m4 = new THREE.Matrix4()
      mesh.userData.items.forEach((t, i) => {
        const e = (map.queryTerrainElevation(plan(...t.at)) ?? ground) - ground
        top = Math.max(top, e)
        mesh.setMatrixAt(i, mesh.userData.pose(t, e - 0.3, m4))
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
    shadowCatcher.position.z = top + 0.3
    water.settle(ground, (at) => map.queryTerrainElevation(at))
    bridges.settle(water.levelAt)
    boats?.settle(water.levelAt)
    placePulses()
  }

  // the stage's camera (stage.js), moved onto this scene's ground; the haze, as over Rustomjee's map,
  // clears the first couple of kilometres (or the view's own middle, from further off) and thickens
  // over the next eight or nine
  function syncCamera(args) {
    camera.matrixWorldInverse.copy(args.view).multiply(lift)
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert()
    camera.position.setFromMatrixPosition(camera.matrixWorld)
    camera.projectionMatrix.copy(args.proj)
    camera.projectionMatrixInverse.copy(args.proj).invert()
    clip.multiplyMatrices(args.proj, camera.matrixWorldInverse)
    pose.inverse.copy(clip).invert()
    // (from high up, as over the airport's route, the haze sets back further, or the far end of the
    // route would be lost in it; the views over the neighbourhood keep theirs as they were)
    scene.fog.near = Math.max(1800, args.distance * 1.1 + Math.max(0, args.distance - 6000) * 0.4)
    scene.fog.far = scene.fog.near + Math.max(8500, args.distance)
    // (the map's own edge fades into the haze where it lies: model.js, edgeFade, and the water's)
  }

  const approach = (key, target, dt, rate = 3) => (state[key] += (target - state[key]) * Math.min(1, dt * rate))

  function animate(dt, t) {
    for (const m of mixers) m.update(reduced() ? 0 : dt)
    updateFlocks(t)
    drawFlocks()
    water.update(t)
    boats?.update(t)

    approach('beacon', state.beaconTarget, dt, 2)
    beacon.visible = state.beacon > 0.01
    beacon.children.forEach((b) => {
      b.material.uniforms.uOpacity.value = b.userData.base * state.beacon
      b.material.uniforms.uTime.value = t
    })

    for (const g of pulses) {
      if (!g.visible) continue
      for (const b of g.children) b.material.uniforms.uTime.value = t
    }
  }

  const layer = {
    id: 'reserve-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      map = m
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true })
      renderer.autoClear = false
      renderer.toneMapping = THREE.NeutralToneMapping
      renderer.toneMappingExposure = 1
      renderer.shadowMap.enabled = shadows
      renderer.shadowMap.type = THREE.PCFShadowMap
      layer.ready = build()
      settle()
    },
    render(gl, args) {
      if (!renderer) return
      const now = performance.now()
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!reduced()) pose.time += dt
      syncCamera(args)
      bridges.update(map)
      animate(dt, pose.time)
      updateEnvironment()
      renderer.resetState()
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
      // (the stage leaves the clearing to the scene: the haze's colour, behind the sky)
      renderer.setClearColor(scene.fog.color, 1)
      renderer.clear()
      if (warming.waiting.length && !warming.started) {
        // Every material's program at once, behind the preloader. Where the browser can, the
        // driver compiles them in parallel off the main thread.
        warming.started = true
        renderer.compileAsync(scene, camera).then(() => (warming.live = true))
      }
      // Nothing is drawn until then: drawing with a program that is still compiling waits for
      // it, which froze the page. The camera still moves, so clouds and labels keep up.
      if (warming.live) renderer.render(scene, camera)
      onFrame?.(pose)
      if (warming.live && warming.waiting.length && ++warming.frames > 2) warming.waiting.splice(0).forEach((done) => done())
      map.triggerRepaint()
    },
    onRemove() {
      disposed = true
      scene.traverse((o) => {
        o.geometry?.dispose()
        ;[o.material].flat().forEach((m) => {
          if (!m) return
          Object.values(m).forEach((v) => v?.isTexture && v.dispose())
          m.dispose()
        })
      })
      env.target?.dispose()
      env.water?.dispose()
      env.glass?.dispose()
      env.hdr?.dispose()
      env.pmrem?.dispose()
      renderer?.dispose()
    },
  }

  // what is added to the scene from outside it (the map, its routes, the sky), held on sea level
  let held = null
  return {
    layer,
    settle,
    // the last frame's draws and triangles (the ?fps meter: see meter.js)
    stats: () => (renderer ? { calls: renderer.info.render.calls, tris: renderer.info.render.triangles } : null),
    add(...objects) {
      if (!held) {
        held = new THREE.Group()
        held.position.z = -ground
        scene.add(held)
      }
      held.add(...objects)
    },
    // The plot's trees, as the map's own round ones (the client, Dec 2026: no leafy models, the round
    // trees of the hills all about): `tree` is the map's crown and trunk, z up, each a unit across,
    // with its colours. A crown is about a third the tree's height, over a trunk.
    plantForest(tree) {
      if (disposed || !tree || state.trees) return
      const items = forest()
      const q = new THREE.Quaternion()
      const up = new THREE.Vector3(0, 0, 1)
      const make = ({ geometry, material, colors }, pose) => {
        const mesh = new THREE.InstancedMesh(geometry, material, items.length)
        mesh.userData = { items, pose }
        items.forEach((t, i) => {
          mesh.setMatrixAt(i, pose(t, 0, new THREE.Matrix4()))
          if (colors.length) mesh.setColorAt(i, colors[Math.floor(Math.abs(Math.sin(i * 12.9898 + t.at[0]) * 43758.5453) % colors.length)])
        })
        mesh.castShadow = true
        site.add(mesh)
        return mesh
      }
      const crown = (t) => ({ r: t.h * 0.3, v: t.h * 0.34 })
      state.trees = [
        make(tree.crown, (t, e, m4) => {
          const { r, v } = crown(t)
          return m4.compose(new THREE.Vector3(t.at[0], t.at[1], e + t.h - v), q.setFromAxisAngle(up, t.rot), new THREE.Vector3(r, r, v))
        }),
        make(tree.trunk, (t, e, m4) => {
          const h = t.h - crown(t).v
          return m4.compose(new THREE.Vector3(t.at[0], t.at[1], e + h / 2), q.setFromAxisAngle(up, t.rot), new THREE.Vector3(0.35, 0.35, h))
        }),
      ]
      settle()
      map?.triggerRepaint()
    },
    // the HDRI and the water's ripples are in
    lit: Promise.all([lit, water.ready]),
    // compiles every shader, then shows the scene; resolves once a few frames have been drawn
    warm: () => new Promise((done) => warming.waiting.push(done)),
    setBeacon: (on) => (state.beaconTarget = on ? 1 : 0),
    // lights the places at these indices (into `places`), with a pulse on the ground at each
    setLandmarks(ids) {
      state.landmarks = ids
      placePulses()
    },
    groundAt: (at) => (map?.queryTerrainElevation(at) ?? ground) - ground,
    // How far into the night (0 day, 1 night): the sun gives way to a cool moon, the HDRI's light and
    // the haze go down, and the towers' glass glows warm, as lit windows do.
    setNight(k) {
      const mix = (a, b) => a + (b - a) * k
      hemi.intensity = mix(0.4, 0.07)
      sun.intensity = mix(3, 0.5)
      sun.color.copy(DAY.sun).lerp(NIGHT.sun, k)
      fill.intensity = mix(0.5, 0.12)
      scene.environmentIntensity = mix(1, 0.2)
      scene.fog.color.copy(DAY.fog).lerp(NIGHT.fog, k)
      water.setNight(k)
      bridges.setNight(k)
      for (const m of looked.glass ?? []) {
        m.emissive.copy(NIGHT.window)
        m.emissiveIntensity = mix(0, 0.85)
      }
      for (const m of looked.wall ?? []) m.emissiveIntensity = mix(WALL_GLOW, 0.03)
      map?.triggerRepaint()
    },
  }
}

// The haze comes in as the air's does, over Rustomjee's map: a little from the start, thickening
// steadily into the distance (three's own fog starts slowly and closes in all at once near its end,
// which left the far ground clear up to a band of flat haze, its edge a line), and whole a little
// before its end: all that lies near the horizon then is the one colour, the sky's there too (the far
// sea, whole, stood out as a pale line over land still a shade short of it). Every material's.
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  'float fogFactor = 1.0 - pow( 1.0 - clamp( ( vFogDepth - fogNear ) / ( ( fogFar - fogNear ) * 0.85 ), 0.0, 1.0 ), 1.8 );',
)

const DAY = { sun: new THREE.Color('#fff3e2'), fog: new THREE.Color(HAZE) }
const NIGHT = { sun: new THREE.Color('#9fb4ff'), fog: new THREE.Color('#0b1a21'), window: new THREE.Color('#ffb766') }
