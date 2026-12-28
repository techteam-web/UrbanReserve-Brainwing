import * as THREE from 'three'
import { SITE } from '../../data/content'
import { toLocal } from '../geo'
import { groundZ } from './ground'
import { FADE_GLSL } from './model'

/*
 * The drives from the reserve to each place, on the ground of the map, drawn as the old map's lines
 * were: a constant width on screen (growing with the zoom), round-ended. Every drive faintly in the
 * neighbourhood view (on a white casing), and the chosen ones in full: a glow, a casing, and the
 * orange line drawn out from the reserve (`setReveal`, 0..1).
 */
const ROUTE = new THREE.Color('#e3742c')
const HALO = new THREE.Color('#ffffff')
const MAX = 16

const VERT = `
  attribute vec3 aPrev, aNext; attribute float aSide, aAlong, aRoute;
  uniform vec2 uViewport; uniform float uWidth, uOnly; uniform float uActive[${MAX}];
  varying float vSide, vAlong, vOn;
  vec2 screen(vec4 c){ return c.xy / max(c.w, 1e-4) * uViewport * 0.5; }
  void main(){
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(position, 1.0);
    vec2 d = screen(m * vec4(aNext, 1.0)) - screen(m * vec4(aPrev, 1.0));
    vec2 n = length(d) > 1e-5 ? normalize(vec2(-d.y, d.x)) : vec2(0.0, 1.0);
    // half the width each side, and a pixel more to soften the edge in
    float hw = uWidth * 0.5 + 1.0;
    c.xy += n * aSide * hw / (uViewport * 0.5) * c.w;
    gl_Position = c;
    vSide = aSide * hw / max(uWidth * 0.5, 0.5);
    vAlong = aAlong;
    vOn = uOnly > 0.5 ? uActive[int(aRoute + 0.5)] : 1.0;
  }`
const FRAG = `
  uniform vec3 uColor; uniform float uOpacity, uReveal, uWidth, uGlow;
  varying float vSide, vAlong, vOn;
  void main(){
    float s = abs(vSide);
    float a = uGlow > 0.5 ? pow(max(0.0, 1.0 - s), 1.6) : 1.0 - smoothstep(1.0 - 2.0 / max(uWidth, 1.0), 1.0, s);
    a *= uOpacity * vOn * step(vAlong, uReveal);
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`

// MapLibre's exponential (1.6) zoom curve over [zoom, px] stops
const curve = (stops) => (z) => {
  if (z <= stops[0]) return stops[1]
  for (let i = 2; i < stops.length; i += 2)
    if (z <= stops[i]) {
      const t = (1.6 ** (z - stops[i - 2]) - 1) / (1.6 ** (stops[i] - stops[i - 2]) - 1)
      return stops[i - 1] + (stops[i + 1] - stops[i - 1]) * t
    }
  return stops.at(-1)
}

/** `places` (each with route.path, [lng, lat]s); build once the ground's heights are in. */
export function createRoutes(places) {
  const P = []
  const A = []
  const B = []
  const side = []
  const along = []
  const route = []
  const idx = []
  places.forEach((place, i) => {
    const path = place.route?.path
    if (!path || path.length < 2) return
    // every 12 m, on the ground
    const pts = []
    const flat = path.map((at) => toLocal(SITE.at, at))
    for (let k = 0; k < flat.length - 1; k++) {
      const [x0, y0] = flat[k]
      const [x1, y1] = flat[k + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 12))
      for (let j = 0; j < n; j++) pts.push([x0 + ((x1 - x0) * j) / n, y0 + ((y1 - y0) * j) / n])
    }
    pts.push(flat.at(-1))
    const cum = [0]
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
    const len = cum.at(-1) || 1
    const at3 = (p) => [p[0], p[1], groundZ(p[0], p[1]) + 3]
    const base = P.length / 3
    pts.forEach((p, k) => {
      const prev = at3(pts[Math.max(0, k - 1)])
      const next = at3(pts[Math.min(pts.length - 1, k + 1)])
      for (const s of [-1, 1]) {
        P.push(...at3(p))
        A.push(...prev)
        B.push(...next)
        side.push(s)
        along.push(cum[k] / len)
        route.push(i)
      }
    })
    for (let k = 0; k < pts.length - 1; k++) {
      const o = base + 2 * k
      idx.push(o, o + 1, o + 3, o, o + 3, o + 2)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
  g.setAttribute('aPrev', new THREE.Float32BufferAttribute(A, 3))
  g.setAttribute('aNext', new THREE.Float32BufferAttribute(B, 3))
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1))
  g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1))
  g.setAttribute('aRoute', new THREE.Float32BufferAttribute(route, 1))
  g.setIndex(idx)

  const active = new Array(MAX).fill(0)
  const layer = (color, opacity, { only = false, glow = false, width }) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uViewport: { value: new THREE.Vector2(1, 1) },
        uWidth: { value: 1 },
        uOnly: { value: only ? 1 : 0 },
        uActive: { value: active },
        uColor: { value: color },
        uOpacity: { value: opacity },
        uReveal: { value: 1 },
        uGlow: { value: glow ? 1 : 0 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      // (a ribbon's triangles turn whichever way its road runs on screen)
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(g, mat)
    mesh.frustumCulled = false
    mesh.userData.width = curve(width)
    return mesh
  }
  // (drawn in this order, after everything solid)
  const layers = {
    casing: layer(HALO, 0, { width: [11, 2, 14, 4.5, 17, 10] }),
    all: layer(ROUTE, 0, { width: [11, 1, 14, 2.4, 17, 5.5] }),
    glow: layer(ROUTE, 0.4, { only: true, glow: true, width: [11, 8, 14, 16, 17, 34] }),
    activeCasing: layer(HALO, 0.75, { only: true, width: [11, 3.5, 14, 7.5, 17, 15] }),
    active: layer(ROUTE, 1, { only: true, width: [11, 2, 14, 4.6, 17, 9.5] }),
  }
  const group = new THREE.Group()
  Object.values(layers).forEach((m, k) => {
    m.renderOrder = 10 + k
    group.add(m)
  })
  // with nothing chosen, the chosen layers stay out
  const setActive = (ids) => {
    active.fill(0)
    ids.forEach((i) => i < MAX && (active[i] = 1))
    for (const k of ['glow', 'activeCasing', 'active']) layers[k].visible = ids.length > 0
  }
  setActive([])

  return {
    group,
    // every drive, at this opacity (0 hides them)
    setAll(opacity) {
      layers.all.material.uniforms.uOpacity.value = opacity
      layers.casing.material.uniforms.uOpacity.value = opacity * 0.9
      layers.all.visible = layers.casing.visible = opacity > 0
    },
    setActive,
    setReveal(p) {
      layers.active.material.uniforms.uReveal.value = p >= 1 ? 1.01 : p
    },
    // each frame: the widths for this zoom, on this viewport (CSS px)
    update(zoom, width, height) {
      for (const m of Object.values(layers)) {
        m.material.uniforms.uWidth.value = m.userData.width(zoom)
        m.material.uniforms.uViewport.value.set(width, height)
      }
    },
  }
}

/*
 * The roads and the metro line the Connectivity view lights (LOCATION.corridors), as Rivali's map lights
 * its roads: each broad, in a colour of its own, over a soft glow of it, with bright pulses running
 * along it away from the reserve's side. `corridors` are { name, color, path: [lng, lat]s }; they fade
 * in and out (`setLit`, indices into them) as the views change.
 */
// The roads, filled from one side to the other (the client, Dec 2026): each a ribbon the road's own
// width on the ground (`aOff`, from its middle to its edge, in metres), never thinner on screen than
// `uMinPx`, so a road far off still reads. `uSpread` widens it, for the glow round it.
const CORRIDOR_VERT = `
  attribute vec3 aOff; attribute float aSide, aAlong, aCorr;
  uniform vec2 uViewport; uniform float uMinPx, uSpread; uniform float uOn[4]; uniform vec3 uColors[4];
  varying float vSide, vAlong, vOn; varying vec3 vColor; varying vec2 vXY;
  #include <fog_pars_vertex>
  void main(){
    vXY = position.xy;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    #include <fog_vertex>
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(position, 1.0);
    vec4 e = m * vec4(position + aOff * uSpread, 1.0);
    vec2 hv = uViewport * 0.5;
    vec2 sc = c.xy / max(c.w, 1e-4) * hv;
    vec2 se = e.xy / max(e.w, 1e-4) * hv;
    vec2 d = se - sc;
    float px = length(d);
    float k = px > 1e-3 ? max(1.0, uMinPx * 0.5 / px) : 1.0;
    gl_Position = vec4((sc + d * k) / hv * c.w, c.z, c.w);
    vSide = aSide;
    vAlong = aAlong;
    int i = int(aCorr + 0.5);
    vOn = uOn[i];
    vColor = uColors[i];
  }`
const CORRIDOR_FRAG = `
  uniform float uGlow, uTime, uOpacity;
  varying float vSide, vAlong, vOn; varying vec3 vColor; varying vec2 vXY;
  #include <fog_pars_fragment>
  ${FADE_GLSL}
  void main(){
    float s = abs(vSide);
    // one pulse to a road (the client, Dec 2026), running its whole length from the end by the reserve
    // to the far one every 6 s: a bright head and a long tail behind it, coming in at the start and
    // going out past the end whole
    float head = fract(uTime / 6.0) * 1.4 - 0.1;
    float d = head - vAlong;
    float pulse = d < 0.0 ? smoothstep(-0.012, 0.0, d) : 1.0 - smoothstep(0.0, 0.25, d);
    float a;
    vec3 col = vColor;
    if (uGlow > 0.5) {
      a = pow(max(0.0, 1.0 - s), 1.6) * (0.4 + 0.6 * pulse);
    } else {
      // the whole road in its colour, its edges softened, a shade deeper at the kerbs, lit by the pulse
      a = 1.0 - smoothstep(0.9, 1.0, s);
      col = mix(vColor * 0.82, vColor, 1.0 - s * s * 0.6);
      col = mix(col, vec3(1.0, 0.98, 0.92), pulse * 0.55);
    }
    // (it goes into the map's haze with the ground it runs over: model.js, FADE)
    a *= uOpacity * vOn * (1.0 - hazeAt(vXY));
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
    // (and the haze with the distance, as the ground under it has it: far off it stood out of it)
    #include <fog_fragment>
    #ifdef USE_FOG
    gl_FragColor.a *= 1.0 - fogFactor;
    #endif
  }`

export function createCorridors(corridors) {
  const P = []
  const off = []
  const side = []
  const along = []
  const corr = []
  const idx = []
  corridors.forEach((c, i) => {
    if (!c.path || c.path.length < 2) return
    // (the routes script has the path every 10 m, each point with the road's width there)
    let pts = c.path.map((at) => toLocal(SITE.at, at))
    let widths = c.width ?? pts.map(() => c.lane * 1.7)
    // (the pulses run away from the reserve: from the end of the path nearer it)
    if (Math.hypot(...pts[0]) > Math.hypot(...pts.at(-1))) {
      pts = [...pts].reverse()
      widths = [...widths].reverse()
    }
    const cum = [0]
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
    const base = P.length / 3
    pts.forEach((p, k) => {
      const [a, b] = [pts[Math.max(0, k - 1)], pts[Math.min(pts.length - 1, k + 1)]]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const half = widths[k] / 2
      const [nx, ny] = [(-(b[1] - a[1]) / len) * half, ((b[0] - a[0]) / len) * half]
      const z = groundZ(p[0], p[1]) + 3
      for (const s of [-1, 1]) {
        P.push(p[0], p[1], z)
        off.push(nx * s, ny * s, 0)
        side.push(s)
        along.push(cum[k] / cum.at(-1))
        corr.push(i)
      }
    })
    for (let k = 0; k < pts.length - 1; k++) {
      const o = base + 2 * k
      idx.push(o, o + 1, o + 3, o, o + 3, o + 2)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
  g.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 3))
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1))
  g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1))
  g.setAttribute('aCorr', new THREE.Float32BufferAttribute(corr, 1))
  g.setIndex(idx)

  const on = [0, 0, 0, 0]
  const target = [0, 0, 0, 0]
  const colors = [0, 1, 2, 3].map((i) => new THREE.Color(corridors[i]?.color ?? '#ffffff'))
  const layer = (glow, spread, minPx, opacity) => {
    const mat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uViewport: { value: new THREE.Vector2(1, 1) },
        uMinPx: { value: 1 },
        uSpread: { value: spread },
        uOn: { value: on },
        uColors: { value: colors },
        uGlow: { value: glow ? 1 : 0 },
        uTime: { value: 0 },
        uOpacity: { value: opacity },
      },
      vertexShader: CORRIDOR_VERT,
      fragmentShader: CORRIDOR_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(g, mat)
    mesh.frustumCulled = false
    mesh.userData.minPx = curve(minPx)
    return mesh
  }
  // a soft glow round each road, and the road itself, filled; far off, at least a few pixels across
  const layers = [layer(true, 2.2, [11, 16, 13, 22, 15, 28], 0.45), layer(false, 1, [11, 5, 13, 7, 15, 8], 0.9)]
  const group = new THREE.Group()
  layers.forEach((m, k) => {
    m.renderOrder = 8 + k
    group.add(m)
  })
  group.visible = false

  return {
    group,
    // which corridors are lit (indices); they fade to it
    setLit(ids) {
      target.fill(0)
      ids.forEach((i) => i < 4 && (target[i] = 1))
    },
    update(zoom, width, height, time, dt) {
      let any = false
      for (let i = 0; i < 4; i++) {
        on[i] += (target[i] - on[i]) * Math.min(1, dt * 2.5)
        if (on[i] < 0.002 && !target[i]) on[i] = 0
        if (on[i] > 0) any = true
      }
      group.visible = any
      if (!any) return
      for (const m of layers) {
        m.material.uniforms.uMinPx.value = m.userData.minPx(zoom)
        m.material.uniforms.uViewport.value.set(width, height)
        m.material.uniforms.uTime.value = time
      }
    },
  }
}
