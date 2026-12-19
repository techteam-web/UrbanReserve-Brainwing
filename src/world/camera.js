import { gsap, reduced } from '../gsap/gsapConfig'
import { MercatorCoordinate } from './mercator'
import { lerp, turn } from './geo'

const inOut = gsap.parseEase('power2.inOut')
const sineInOut = gsap.parseEase('sine.inOut')
const RAD = Math.PI / 180

// How far the cursor slides the view, as a share of the camera's distance (Rustomjee's map: 35 units
// at some 2 km)
const PARALLAX = 0.017
// a move's smoothing (s): the camera eases towards each new view as Rustomjee's camera-controls do
const GLIDE = 1.2

/*
 * The camera's height above the middle of the view at zoom 0, in metres: at any zoom it is
 * `heightScale(...) / 2 ** zoom`. The stage's camera sits a fixed number of viewport heights from the
 * centre (its lens's), so its distance grows with the viewport.
 */
export function heightScale(map, lat, pitch) {
  return ((map.distanceFactor ?? 1.5) * map.getContainer().clientHeight * 40075016.686 * Math.cos(lat * RAD) * Math.cos(pitch * RAD)) / 512
}

// Unity's SmoothDamp: a critically damped spring from `cur` towards `goal`, its speed kept in `vel[k]`
function damp(cur, goal, vel, k, T, dt) {
  const w = 2 / T
  const x = w * dt
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = cur - goal
  const step = ((vel[k] ?? 0) + w * change) * dt
  vel[k] = ((vel[k] ?? 0) - w * step) * e
  return goal + (change + step) * e
}

// Cubic Hermite from y0 to y1 over s in 0..1, leaving with slope m0 and arriving with m1.
function hermite(s, y0, y1, m0, m1) {
  const s2 = s * s
  const s3 = s2 * s
  return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * m0 + (3 * s2 - 2 * s3) * y1 + (s3 - s2) * m1
}

/*
 * The only camera on the Location map, as Rustomjee's map's: each stop glides it smoothly to its view
 * (eased like camera-controls, which that map uses), a steady orbit keeps it turning at rest, a drag
 * turns it round by hand (the orbit waits, then eases back in), and the cursor slides the view a
 * little after it. All of it is composed into one jumpTo per frame.
 */
export function createDirector(map) {
  const cam = {
    center: map.getCenter().toArray(),
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    roll: map.getRoll(),
    elevation: map.getCenterElevation(),
  }
  const look = { x: 0, y: 0, tx: 0, ty: 0 }
  // a drag turning the view: where it started, and whether it has moved far enough to not be a click
  let drag = null
  let dragged = false
  let flight = null
  let orbit = 0
  let orbitAge = 0
  let last = ''

  const leans = !reduced() && window.matchMedia('(pointer: fine)').matches
  // off until the scene is on show, so the cursor can't hold the map busy while it loads
  let leaning = false
  const onMove = (e) => {
    if (!leaning) return
    look.tx = (e.clientX / window.innerWidth) * 2 - 1
    look.ty = (e.clientY / window.innerHeight) * 2 - 1
  }
  const onLeave = () => {
    look.tx = 0
    look.ty = 0
  }
  if (leans) {
    window.addEventListener('pointermove', onMove, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
  }

  // Dragging across the map turns the view round its centre (degrees per pixel); not mid-flight,
  // and not before the scene is on show.
  const TURN = 0.28
  const surface = map.getCanvasContainer()
  surface.style.touchAction = 'none'
  const onDown = (e) => {
    if (!leaning || flight || (e.pointerType === 'mouse' && e.button !== 0)) return
    drag = { x: e.clientX, bearing: cam.bearing, id: e.pointerId }
    dragged = false
    surface.setPointerCapture?.(e.pointerId)
  }
  const onDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const dx = e.clientX - drag.x
    if (Math.abs(dx) > 4) dragged = true
    cam.bearing = drag.bearing - dx * TURN
  }
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    drag = null
    orbitAge = 0
    surface.style.cursor = ''
  }
  // the click that ends a drag picks nothing
  const onClick = (e) => {
    if (!dragged) return
    dragged = false
    e.stopPropagation()
    e.preventDefault()
  }
  surface.addEventListener('pointerdown', onDown)
  surface.addEventListener('pointermove', onDrag)
  surface.addEventListener('pointerup', onUp)
  surface.addEventListener('pointercancel', onUp)
  surface.addEventListener('click', onClick, true)

  const tick = (time, deltaMs) => {
    const dt = Math.min(0.05, deltaMs / 1000)
    const ease = Math.min(1, dt * 3)
    look.x += (look.tx - look.x) * ease
    look.y += (look.ty - look.y) * ease
    if (glide) glideStep(dt)
    if (orbit && !flight && !drag) {
      orbitAge += dt
      const k = Math.min(1, orbitAge / 3) // ease into the orbit
      cam.bearing += orbit * dt * k * k
    }
    apply()
  }

  function apply() {
    const view = {
      center: cam.center,
      zoom: cam.zoom,
      pitch: Math.max(0, Math.min(82, cam.pitch)),
      bearing: cam.bearing,
      roll: cam.roll,
      elevation: cam.elevation,
    }
    // the cursor's slide, in metres at the camera's distance
    const d = map.view?.distance ?? 0
    map.setOffset?.(look.x * PARALLAX * d, look.y * PARALLAX * d)
    const key = `${view.center}|${view.zoom.toFixed(5)}|${view.pitch.toFixed(4)}|${view.bearing.toFixed(4)}|${view.roll.toFixed(4)}|${view.elevation.toFixed(2)}`
    if (key === last) return
    last = key
    map.jumpTo(view)
  }
  gsap.ticker.add(tick)

  /*
   * A glide to `to`: the centre (across the map's plane), zoom, pitch, bearing (the short way round,
   * plus `spin`) and height each ease towards it as a critically damped spring, so it sets off
   * briskly and settles softly, never overshooting. Done when it has all but arrived.
   */
  let glide = null
  function fly(to, { spin = 0, onDone } = {}) {
    flight?.kill()
    flight = null
    drag = null
    orbit = 0
    if (reduced()) {
      place(to)
      settled(to, onDone)()
      return
    }
    const m = MercatorCoordinate.fromLngLat(to.center)
    const c = MercatorCoordinate.fromLngLat(cam.center)
    glide = {
      to,
      onDone,
      goal: { x: m.x, y: m.y, zoom: to.zoom, pitch: to.pitch, bearing: cam.bearing + turn(cam.bearing, to.bearing) + spin, roll: 0, elevation: to.elevation ?? 0 },
      at: { x: c.x, y: c.y },
      vel: {},
    }
    // (a stand-in for the flight while it glides: drags wait for it)
    flight = { kill: () => (glide = null) }
  }
  function glideStep(dt) {
    const { goal, at, vel } = glide
    at.x = damp(at.x, goal.x, vel, 'x', GLIDE, dt)
    at.y = damp(at.y, goal.y, vel, 'y', GLIDE, dt)
    for (const k of ['zoom', 'pitch', 'bearing', 'roll', 'elevation']) cam[k] = damp(cam[k], goal[k], vel, k, GLIDE, dt)
    cam.center = new MercatorCoordinate(at.x, at.y, 0).toLngLat().toArray()
    // arrived: within a few centimetres of the centre and a hair of the rest
    const metres = Math.hypot(at.x - goal.x, at.y - goal.y) / MercatorCoordinate.fromLngLat(cam.center).meterInMercatorCoordinateUnits()
    if (metres < 0.3 && Math.abs(cam.zoom - goal.zoom) < 0.002 && Math.abs(cam.pitch - goal.pitch) < 0.05 && Math.abs(cam.bearing - goal.bearing) < 0.05) {
      const { to, onDone } = glide
      glide = null
      flight = null
      settled(to, onDone)()
    }
  }

  /*
   * The way in from high over the clouds: already falling as the view comes out of the white (so
   * its start is never seen to ease off a standstill), a dive nose down to `dive.pitch` through
   * the deck at `dive.height` metres, then a settle on `to`. The camera reaches the deck `dive.at`
   * of the way in and takes about `dive.linger` seconds to fall `dive.depth` metres either side of
   * it. Height is eased in log space, apart from the pitch, so the nose can drop without the
   * camera climbing.
   */
  function descend(to, { duration, dive, onDone }) {
    flight?.kill()
    orbit = 0
    const settle = settled(to, onDone)
    if (reduced()) {
      place(to)
      settle()
      return
    }

    const from = { ...cam }
    const m0 = MercatorCoordinate.fromLngLat(from.center)
    const m1 = MercatorCoordinate.fromLngLat(to.center)
    const h0 = heightScale(map, from.center[1], from.pitch) / 2 ** from.zoom
    const h1 = heightScale(map, to.center[1], to.pitch) / 2 ** to.zoom
    const fall = Math.log2(h0 / h1)
    // The share of the fall (in log height) above the deck, and how steeply it falls through it.
    // It sets off at its average pace down to the deck; the limits keep the fall monotonic.
    const { at } = dive
    const e = Math.min(0.9, Math.max(0.05, Math.log2(h0 / dive.height) / fall))
    const band = Math.log2((dive.height + dive.depth) / Math.max(1, dive.height - dive.depth)) / fall
    const slope = Math.min(2.8 * (e / at), 3 * ((1 - e) / (1 - at)), Math.max(e / at, (band * duration) / dive.linger))
    const fallen = (t) => (t < at ? hermite(t / at, 0, e, e, slope * at) : hermite((t - at) / (1 - at), e, 1, slope * (1 - at), 0))
    const pitchAt = (t) => (t < at ? lerp(from.pitch, dive.pitch, sineInOut(t / at)) : lerp(dive.pitch, to.pitch, inOut((t - at) / (1 - at))))
    const tilt = (p) => Math.log2(Math.cos(p * RAD))
    const db = turn(from.bearing, to.bearing)

    const s = { t: 0 }
    flight = gsap.to(s, {
      t: 1,
      duration,
      ease: 'none',
      onUpdate() {
        const f = fallen(s.t)
        const b = inOut(s.t)
        cam.pitch = pitchAt(s.t)
        // the zoom that keeps the camera at this height whatever the pitch
        cam.zoom = from.zoom + tilt(cam.pitch) - tilt(from.pitch) + f * (to.zoom - from.zoom + tilt(from.pitch) - tilt(to.pitch))
        cam.center = new MercatorCoordinate(lerp(m0.x, m1.x, b), lerp(m0.y, m1.y, b), 0).toLngLat().toArray()
        cam.bearing = from.bearing + db * b
        cam.roll = lerp(from.roll, 0, b) + Math.sign(db) * Math.min(7, Math.abs(db) / 14) * Math.sin(Math.PI * b)
        cam.elevation = lerp(from.elevation, to.elevation ?? 0, f)
      },
      onComplete: settle,
    })
  }

  // Cuts straight to a view (used to set up the intro before anything is visible).
  function jump(to) {
    flight?.kill()
    flight = null
    orbit = 0
    place(to)
    apply()
  }

  function place(to) {
    Object.assign(cam, { center: to.center, zoom: to.zoom, pitch: to.pitch, bearing: to.bearing, roll: 0, elevation: to.elevation ?? 0 })
  }

  // Once at `to`: the flight is over and the stop's slow orbit takes over.
  function settled(to, onDone) {
    return () => {
      flight = null
      orbit = to.orbit ?? 0
      orbitAge = 0
      onDone?.()
    }
  }

  return {
    fly,
    descend,
    jump,
    // whether a drag is turning the view (a stop's own move waits for it to end)
    dragging: () => Boolean(drag),
    lean(on) {
      leaning = on
      if (!on) onLeave()
    },
    dispose() {
      flight?.kill()
      gsap.ticker.remove(tick)
      surface.removeEventListener('pointerdown', onDown)
      surface.removeEventListener('pointermove', onDrag)
      surface.removeEventListener('pointerup', onUp)
      surface.removeEventListener('pointercancel', onUp)
      surface.removeEventListener('click', onClick, true)
      window.removeEventListener('pointermove', onMove)
      document.documentElement.removeEventListener('pointerleave', onLeave)
    },
  }
}
