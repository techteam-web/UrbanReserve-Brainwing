import * as THREE from 'three'
import { SITE } from '../../data/content'
import { toLocal } from '../geo'
import { groundZ } from './ground'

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
const CORRIDOR_VERT = `
  attribute vec3 aPrev, aNext; attribute float aSide, aDist, aCorr;
  uniform vec2 uViewport; uniform float uWidth; uniform float uOn[4]; uniform vec3 uColors[4];
  varying float vSide, vDist, vOn; varying vec3 vColor;
  vec2 screen(vec4 c){ return c.xy / max(c.w, 1e-4) * uViewport * 0.5; }
  void main(){
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(position, 1.0);
    vec2 d = screen(m * vec4(aNext, 1.0)) - screen(m * vec4(aPrev, 1.0));
    vec2 n = length(d) > 1e-5 ? normalize(vec2(-d.y, d.x)) : vec2(0.0, 1.0);
    float hw = uWidth * 0.5 + 1.0;
    c.xy += n * aSide * hw / (uViewport * 0.5) * c.w;
    gl_Position = c;
    vSide = aSide * hw / max(uWidth * 0.5, 0.5);
    vDist = aDist;
    int k = int(aCorr + 0.5);
    vOn = uOn[k];
    vColor = uColors[k];
  }`
const CORRIDOR_FRAG = `
  uniform float uWidth, uGlow, uTime, uOpacity;
  varying float vSide, vDist, vOn; varying vec3 vColor;
  void main(){
    float s = abs(vSide);
    // a pulse every 700 m, running along at 260 m a second, a bright head with a short tail behind it
    float ph = fract(vDist / 700.0 - uTime * 0.37);
    float pulse = smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.05, 0.32, ph));
    float a;
    vec3 col;
    if (uGlow > 0.5) {
      a = pow(max(0.0, 1.0 - s), 1.8) * (0.45 + 0.55 * pulse);
      col = vColor;
    } else {
      a = 1.0 - smoothstep(1.0 - 2.0 / max(uWidth, 1.0), 1.0, s);
      // its edges a shade deeper, its middle lit by the pulse
      col = mix(vColor * 0.78, vColor, 1.0 - s * s);
      col = mix(col, vec3(1.0, 0.98, 0.92), pulse * 0.65 * (1.0 - s));
    }
    a *= uOpacity * vOn;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }`

export function createCorridors(corridors) {
  const P = []
  const A = []
  const B = []
  const side = []
  const dist = []
  const corr = []
  const idx = []
  corridors.forEach((c, i) => {
    if (!c.path || c.path.length < 2) return
    const flat = c.path.map((at) => toLocal(SITE.at, at))
    const pts = []
    for (let k = 0; k < flat.length - 1; k++) {
      const [x0, y0] = flat[k]
      const [x1, y1] = flat[k + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 12))
      for (let j = 0; j < n; j++) pts.push([x0 + ((x1 - x0) * j) / n, y0 + ((y1 - y0) * j) / n])
    }
    pts.push(flat.at(-1))
    // (the pulses run away from the reserve: from the end of the path nearer it)
    if (Math.hypot(...pts[0]) > Math.hypot(...pts.at(-1))) pts.reverse()
    const cum = [0]
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
    const at3 = (p) => [p[0], p[1], groundZ(p[0], p[1]) + 4]
    const base = P.length / 3
    pts.forEach((p, k) => {
      const prev = at3(pts[Math.max(0, k - 1)])
      const next = at3(pts[Math.min(pts.length - 1, k + 1)])
      for (const s of [-1, 1]) {
        P.push(...at3(p))
        A.push(...prev)
        B.push(...next)
        side.push(s)
        dist.push(cum[k])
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
  g.setAttribute('aPrev', new THREE.Float32BufferAttribute(A, 3))
  g.setAttribute('aNext', new THREE.Float32BufferAttribute(B, 3))
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1))
  g.setAttribute('aDist', new THREE.Float32BufferAttribute(dist, 1))
  g.setAttribute('aCorr', new THREE.Float32BufferAttribute(corr, 1))
  g.setIndex(idx)

  const on = [0, 0, 0, 0]
  const target = [0, 0, 0, 0]
  const colors = [0, 1, 2, 3].map((i) => new THREE.Color(corridors[i]?.color ?? '#ffffff'))
  const layer = (glow, width, opacity) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uViewport: { value: new THREE.Vector2(1, 1) },
        uWidth: { value: 1 },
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
    mesh.userData.width = curve(width)
    return mesh
  }
  // broader than a drive's line: the roads read as roads, the drives over them
  // (close in, over the reserve, they keep slimmer: the roads there lie right by the towers)
  const layers = [layer(true, [11, 22, 13, 30, 14, 36, 17, 44], 0.5), layer(false, [11, 5, 13, 7.5, 14, 9, 17, 11], 0.95)]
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
        m.material.uniforms.uWidth.value = m.userData.width(zoom)
        m.material.uniforms.uViewport.value.set(width, height)
        m.material.uniforms.uTime.value = time
      }
    },
  }
}
