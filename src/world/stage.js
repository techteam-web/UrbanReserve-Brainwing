import * as THREE from 'three'
import { SITE } from '../data/content'
import { toLngLat, toLocal } from './geo'
import { groundZ } from './map/ground'

/*
 * The Location map's stage: one canvas, one WebGL context, and the camera, placed by a centre on the
 * ground ([lng, lat], at `elevation` m), a zoom (the scale at that centre: as a web map's, so that
 * many metres a pixel there), pitch from straight down, bearing clockwise from north, roll, padding
 * that moves the centre of the view off the middle of the screen, and an offset (m, across and up the
 * screen) that slides the whole view sideways, as the cursor drifts. Its lens is Rustomjee's map's
 * (50°), so the ground recedes as it does there. The scene is in metres, x east, y north, z up, from
 * the reserve.
 *
 * It answers the few calls the camera director (camera.js) and World make of a map: jumpTo, getCenter,
 * getZoom, …, cameraForBounds, setPadding, queryTerrainElevation. Layers (`addLayer`) draw every
 * frame, each handed the view: { view, proj, clip, distance } (THREE.Matrix4s, and the camera's
 * distance from the centre of the view, m).
 */
const FOV = 50 * (Math.PI / 180)
// the camera's distance from the centre of the view, in viewport heights at its metres a pixel
export const DISTANCE = 0.5 / Math.tan(FOV / 2)
const CIRC = 40075016.686
const RAD = Math.PI / 180

export function createStage({ container, center, zoom, pitch = 0, bearing = 0, pixelRatio = 1, antialias = true }) {
  const canvas = document.createElement('canvas')
  canvas.className = 'absolute inset-0 h-full w-full outline-none'
  const surface = document.createElement('div')
  surface.className = 'absolute inset-0'
  surface.append(canvas)
  container.append(surface)
  const gl = canvas.getContext('webgl2', { antialias, powerPreference: 'high-performance', alpha: false, stencil: false, preserveDrawingBuffer: false })
  if (!gl) {
    surface.remove()
    throw new Error('WebGL 2 is not available')
  }

  const cam = { center: [...center], zoom, pitch, bearing, roll: 0, elevation: 0 }
  const padding = { top: 0, bottom: 0, left: 0, right: 0 }
  const offset = { x: 0, y: 0 }
  const layers = []
  const handlers = new Map()
  const emit = (type) => handlers.get(type)?.forEach((fn) => fn({ type }))
  let size = [1, 1]
  let frame = 0
  let removed = false

  const view = { view: new THREE.Matrix4(), proj: new THREE.Matrix4(), clip: new THREE.Matrix4(), eye: new THREE.Vector3(), distance: 1 }
  const v3 = { eye: new THREE.Vector3(), c: new THREE.Vector3(), f: new THREE.Vector3(), r: new THREE.Vector3(), u: new THREE.Vector3() }
  const world = new THREE.Matrix4()

  // metres a CSS pixel at the centre of the view, at a zoom
  const mpp = (z, lat = cam.center[1]) => (CIRC * Math.cos(lat * RAD)) / (512 * 2 ** z)

  function place() {
    const [W, H] = size
    const d = DISTANCE * H * mpp(cam.zoom)
    const p = cam.pitch * RAD
    const b = cam.bearing * RAD
    const [cx, cy] = toLocal(SITE.at, cam.center)
    const { c, f, r, u, eye } = v3
    c.set(cx, cy, cam.elevation)
    // looking along the bearing, tipped down by the pitch
    f.set(Math.sin(b) * Math.sin(p), Math.cos(b) * Math.sin(p), -Math.cos(p))
    eye.copy(c).addScaledVector(f, -d)
    r.set(Math.cos(b), -Math.sin(b), 0)
    u.crossVectors(r, f)
    if (cam.roll) {
      r.applyAxisAngle(f, -cam.roll * RAD)
      u.applyAxisAngle(f, -cam.roll * RAD)
    }
    eye.addScaledVector(r, offset.x).addScaledVector(u, offset.y)
    world.makeBasis(r, u, f.clone().negate()).setPosition(eye)
    view.view.copy(world).invert()
    const near = Math.max(1.5, d * 0.02)
    const far = Math.max(60000, d * 12)
    // (three's makePerspective takes the frustum's sides at `near`)
    const top = near * Math.tan(FOV / 2)
    const right = top * (W / H)
    view.proj.makePerspective(-right, right, top, -top, near, far)
    // the padding moves the centre of the view: the point at the centre lands mid-way in what's left
    const sx = (padding.left - padding.right) / W
    const sy = (padding.bottom - padding.top) / H
    const e = view.proj.elements
    for (let col = 0; col < 4; col++) {
      e[col * 4] += sx * e[col * 4 + 3]
      e[col * 4 + 1] += sy * e[col * 4 + 3]
    }
    view.clip.multiplyMatrices(view.proj, view.view)
    view.eye.copy(eye)
    view.distance = d
  }

  function resize() {
    const W = Math.max(1, container.clientWidth)
    const H = Math.max(1, container.clientHeight)
    if (W === size[0] && H === size[1]) return
    size = [W, H]
    canvas.width = Math.round(W * pixelRatio)
    canvas.height = Math.round(H * pixelRatio)
    emit('resize')
  }
  const watcher = new ResizeObserver(resize)
  watcher.observe(container)
  resize()

  function render() {
    if (removed) return
    frame = requestAnimationFrame(render)
    resize()
    place()
    for (const l of layers) l.render?.(gl, view)
  }

  const stage = {
    gl,
    view,
    getCanvas: () => canvas,
    getCanvasContainer: () => surface,
    getContainer: () => container,
    getCenter: () => ({ lng: cam.center[0], lat: cam.center[1], toArray: () => [...cam.center] }),
    getZoom: () => cam.zoom,
    getPitch: () => cam.pitch,
    getBearing: () => cam.bearing,
    getRoll: () => cam.roll,
    getCenterElevation: () => cam.elevation,
    jumpTo(o) {
      if (o.center) cam.center = Array.isArray(o.center) ? [...o.center] : [o.center.lng, o.center.lat]
      for (const k of ['zoom', 'pitch', 'bearing', 'roll', 'elevation']) if (o[k] !== undefined) cam[k] = o[k]
    },
    setPadding(p) {
      Object.assign(padding, p)
    },
    // slides the view across and up the screen (m)
    setOffset(x, y) {
      offset.x = x
      offset.y = y
    },
    distanceFactor: DISTANCE,
    // the zoom and centre that fit a box ([[west, south], [east, north]]) on screen, turned to `bearing`,
    // inside `padding` (as MapLibre's, looking straight down)
    cameraForBounds(bounds, { bearing: br = cam.bearing, padding: pad = {} } = {}) {
      const [[w, s], [e, n]] = bounds
      const corners = [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
      ].map((ll) => toLocal(SITE.at, ll))
      const a = br * RAD
      const rx = (x, y) => x * Math.cos(a) - y * Math.sin(a)
      const ry = (x, y) => x * Math.sin(a) + y * Math.cos(a)
      const xs = corners.map(([x, y]) => rx(x, y))
      const ys = corners.map(([x, y]) => ry(x, y))
      const spanX = Math.max(1, Math.max(...xs) - Math.min(...xs))
      const spanY = Math.max(1, Math.max(...ys) - Math.min(...ys))
      const [W, H] = size
      const availW = W - (pad.left ?? 0) - (pad.right ?? 0) - padding.left - padding.right
      const availH = H - (pad.top ?? 0) - (pad.bottom ?? 0) - padding.top - padding.bottom
      if (availW <= 0 || availH <= 0) return null
      const lat = (s + n) / 2
      const z = Math.log2(Math.min(availW / spanX, availH / spanY) * ((CIRC * Math.cos(lat * RAD)) / 512))
      // the box's middle, shifted by any uneven padding of the fit itself
      const mx = (Math.max(...xs) + Math.min(...xs)) / 2
      const my = (Math.max(...ys) + Math.min(...ys)) / 2
      const m = mpp(z, lat)
      const ox = (((pad.right ?? 0) - (pad.left ?? 0)) / 2) * m
      const oy = (((pad.top ?? 0) - (pad.bottom ?? 0)) / 2) * m
      const [x, y] = [mx + ox, my + oy]
      const back = [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)]
      const c = toLngLat(SITE.at, ...back)
      return { center: { lng: c[0], lat: c[1] }, zoom: z, bearing: br }
    },
    // the ground's height (m) at [lng, lat]: the map model's
    queryTerrainElevation: (at) => groundZ(...toLocal(SITE.at, Array.isArray(at) ? at : [at.lng, at.lat])),
    getTerrain: () => null,
    triggerRepaint() {},
    addLayer(layer) {
      layers.push(layer)
      layer.onAdd?.(stage, gl)
    },
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set())
      handlers.get(type).add(fn)
    },
    off(type, fn) {
      handlers.get(type)?.delete(fn)
    },
    remove() {
      removed = true
      cancelAnimationFrame(frame)
      watcher.disconnect()
      for (const l of layers) l.onRemove?.()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      surface.remove()
    },
  }
  frame = requestAnimationFrame(render)
  return stage
}
