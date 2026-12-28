import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { gsap, reduced, lite } from '../gsap/gsapConfig'
import { afterTransition, holdIntro } from '../app/gate'
import { SITE } from '../data/content'
import { createStage } from './stage'
import { FADE, loadMapSurely } from './map/model'
import { createCorridors, createRoutes } from './map/routes'
import { groundZ, heights } from './map/ground'
import { createReserve } from './scene'
import { createClouds } from './clouds'
import { createBirds } from './birds'
import { startMeter } from './meter'
import { gpuName, isTV, MAP_QUALITY } from './quality'
import { createDirector, heightScale } from './camera'
import { SUN } from './light'
import { toLocal } from './geo'
import { CORRIDORS, HOTSPOTS, PLACES, VIEWS, enu, isHood, kindOf, kindView, litCorridors, litPlaces, placeIndex, placeLocal, placeView } from './stops'
import { SOLIDS, TOWER_H } from './site'
import { Anchor, Badge, Hotspot, MapLabel, Pin, RouteLabel, Traveller } from './Markers'

// the numbered points on the towers (see HOTSPOTS) keep the brochure's layout names; the Location page
// leaves them out, and the homes themselves are on the Residences page
const LABELS = { '2bhk': [2, '2 BHK'], '3bhk': [3, '3 BHK'], '3bhk-jodi': [4, '3 BHK Jodi'], interiors: [5, 'Interiors'] }

/*
 * The way in, through one cloud and out beneath it: the camera starts inside the top of the high
 * deck (`inside`, of its half-thickness above its middle), so the white the page opens on is that
 * cloud and it is passed through once (the client, Dec 2026: starting above it, the opening white
 * cleared onto the city and then a second cloud came). `height` is where it starts with no clouds
 * drawn, metres above the reserve; then its pitch, how far round from the first stop's bearing, the
 * deck while it comes through (deeper than at rest, so the camera spends longer in it) and its dive
 * through it (see the director's `descend`).
 */
const ENTRANCE = { height: 5000, inside: 0.8, pitch: 45, turn: 90, duration: 7, deck: { half: 850 }, dive: { at: 0.24, pitch: 32, linger: 1.3 } }

/**
 * The Location world: the 3D model of the neighbourhood (map/model.js, baked as Rivali's map is) with
 * the reserve on it, all in three.js on one stage (stage.js), clouds over it and labels floating in
 * the scene. The camera is never handed to the visitor: `stop` picks the view
 * and clicks on the scene call `onStop`. Places show their road route from the reserve; a kind
 * stop ('kind-<type>') lights every place of that kind, and their routes, together.
 * `hotspots` false leaves out the numbered points on the towers that lead into each home.
 * `inset` ({ top, bottom } as fractions of the height, `left` and `right` of the width) keeps the subject clear
 * of UI covering the map. Nothing is shown until the whole scene is in: `onProgress(fraction, next)` reports loading
 * (`next` names what is still coming). `onState` reports 'clouds' when everything has loaded and
 * the descent through the clouds starts, 'ready' once the camera is through them (the page's own
 * entrance can play), or 'failed' if WebGL is unavailable.
 */
// on the map, roughly (px): a place's pill (its width, unless measured; its height; from its pin's tip
// to its foot, stem and pin, in rem, as the page's type scales with the screen; how far a lift raises
// it, the gap kept round it) and the reserve's card (its size, and the beam it stands on)
const PILL = { w: 150, h: 46, stem: 7.1, step: 52, gap: 6 }
const CARD = { w: 224, h: 72, beam: 56 }

export default function World({ stop, inset, night = false, hotspots = true, onStop, onState, onProgress }) {
  const host = useRef(null)
  const overlay = useRef(null)
  const veil = useRef(null)
  const els = useRef(new Map())
  const anchors = useRef(new Map())
  const live = useRef(null)
  const stopRef = useRef(stop)
  const nightRef = useRef(night)
  // labels stay out of sight until the scene is on show
  const [shown, setShown] = useState(false)
  // the localities' names (public/map/labels.json, from the map's data), and how much each matters
  const [labels, setLabels] = useState([])
  const labelRank = useRef([])
  // where each name stands: a little over the ground at its locality
  const placeLabels = useCallback((list) => list.forEach((l, i) => anchors.current.set(`label-${i}`, [l.x, l.y, groundZ(l.x, l.y) - groundZ(0, 0) + 12])), [])
  const report = useRef(onState)
  const reportProgress = useRef(onProgress)
  const insetRef = useRef(inset)
  useLayoutEffect(() => {
    report.current = onState
    reportProgress.current = onProgress
    insetRef.current = inset
  })

  const register = useCallback((id, el) => {
    if (el) els.current.set(id, el)
    else els.current.delete(id)
  }, [])

  useEffect(() => {
    // The world starts once any page transition has finished: creating the map, the scene and
    // their shaders would otherwise stall the curtain mid-fade.
    let stop = null
    let cancelled = false
    fetch('/map/labels.json')
      .then((r) => r.json())
      .then((list) => {
        if (cancelled) return
        // (not over the reserve, nor out in the map's haze)
        const shown = list.filter((l) => Math.hypot(l.x, l.y) > 400 && Math.hypot(l.x, l.y) < FADE.from - FADE.wander)
        labelRank.current = shown.map((l) => ({ city: 4, town: 3, suburb: 2 })[l.cls] ?? 1)
        placeLabels(shown)
        heights.then(() => placeLabels(shown))
        setLabels(shown)
      })
      .catch(() => {})
    // (a moment after it, so the curtain's last frame is painted first)
    afterTransition()
      .then(() => new Promise((r) => setTimeout(r, 80)))
      .then(() => {
        if (!cancelled) stop = begin()
      })
    return () => {
      cancelled = true
      stop?.()
    }

    // Builds the world and returns its cleanup.
    function begin() {
      // The map and the tower are packed (meshopt) and the map's textures compressed (KTX2), and both
      // decoders need WebAssembly, which has no stand-in: without it (only the oldest browsers, which
      // lack WebGL 2 as well), the page's picture of the map straight away, not after retries.
      if (typeof WebAssembly !== 'object') {
        report.current?.('failed')
        return
      }
      let map
      try {
        map = createStage({
          container: host.current,
          center: VIEWS.reserve.center,
          zoom: VIEWS.reserve.zoom,
          pitch: VIEWS.reserve.pitch,
          bearing: VIEWS.reserve.bearing,
          // (a TV draws at its screen's own pixels, unsmoothed: see quality.js)
          pixelRatio: isTV ? 1 : Math.min(window.devicePixelRatio || 1, 2),
          antialias: !isTV,
        })
      } catch {
        report.current?.('failed')
        return
      }
      // (should the GPU give up, as a weak one can, the page's picture of the map stands in)
      map.getCanvas().addEventListener('webglcontextlost', () => report.current?.('failed'))
      let gone = false
      let intro = null
      // how far into the night the world is (0 day, 1 night)
      const dusk = { k: 0 }

      const cloudCanvas = document.createElement('canvas')
      cloudCanvas.className = 'pointer-events-none absolute inset-0 h-full w-full'
      map.getCanvas().after(cloudCanvas)
      // (the building, in scene metres, so the clouds and their shadows never show through it)
      const solids = SOLIDS.map((s) => ({ ...s, outline: s.outline.map((p) => enu(...p)) }))
      const clouds = createClouds(cloudCanvas, { scale: isTV ? 0.3 : lite() ? 0.4 : 0.5, solids })
      // birds over the neighbourhood fly low among the clouds, on a layer of their own beneath them
      const birdCanvas = document.createElement('canvas')
      birdCanvas.className = 'pointer-events-none absolute inset-0 h-full w-full'
      cloudCanvas.before(birdCanvas)
      const birds = reduced() || isTV ? null : createBirds(birdCanvas, { sun: SUN })

      let size = [0, 0]
      // the pins' and the sign's scale (--pin, on the overlay), and the type's: the room they take
      let pin = 1
      let rem = 16
      const measure = () => {
        // (none once the page has gone: the stage can report a last resize as it is taken down)
        if (!overlay.current) return
        size = [overlay.current.clientWidth, overlay.current.clientHeight]
        pin = parseFloat(getComputedStyle(overlay.current).getPropertyValue('--pin')) || 1
        rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
        // (the pills are measured afresh: turned on its side, a phone's lose their names)
        for (const el of els.current.values()) delete el.dataset.pw
        const { top = 0, bottom = 0, left = 0, right = 0 } = insetRef.current ?? {}
        map.setPadding({ top: size[1] * top, bottom: size[1] * bottom, left: size[0] * left, right: size[0] * right })
      }
      measure()
      map.on('resize', measure)

      // The drive on show: the route in scene metres (with running lengths), its middle for the
      // label, and when the traveller set off along it.
      const route = { track: null, mid: null, reveal: { p: 0 }, tween: null, since: null }
      // the entrance's cues as the camera comes down through the clouds: [height, fn], highest first
      const cues = []

      // project the floating labels with the exact camera the scene was drawn with
      let drawn = false
      const onFrame = (pose) => {
        // the veil stays until real clouds are drawn (their shader may still be compiling)
        const clouded = clouds ? clouds.draw(pose, SUN) : true
        if (!drawn && clouded) {
          drawn = true
          veil.current?.classList.add('opacity-0')
        }
        while (cues.length && pose.eye.z < cues[0][0]) cues.shift()[1]()
        if (route.track) {
          // the time and distance show once the line has drawn out to them
          anchors.current.set('route-label', [...route.mid, unit((route.reveal.p - 0.4) / 0.2)])
          if (route.reveal.p >= 1) {
            // then the traveller runs it from the reserve, again and again, fading in and out at the ends
            route.since ??= pose.time
            const t = (pose.time - route.since) % 6
            anchors.current.set('traveller', [...along(route.track, (t / 5) * route.track.len), unit(Math.min(t / 0.4, (6 - t) / 0.5))])
          }
        }
        const e = pose.clip.elements
        const [W, H] = size
        // What the places' pills must keep clear of this frame, as screen boxes: the reserve's card
        // (over the neighbourhood), then each pill as it is placed. A pin whose pill would land on
        // one of them (two places a street apart, or one right beside the reserve) has its stem
        // drawn longer, its pill standing clear above; if that is not enough, only its dot shows.
        const taken = []
        const places = []
        const names = []
        const badge = anchors.current.get('badge')
        if (badge && isHood(stopRef.current)) {
          const [x, y, z] = badge
          const cw = e[3] * x + e[7] * y + e[11] * z + e[15]
          if (cw > 0.01) {
            const bx = (((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw) * 0.5 + 0.5) * W
            const by = (0.5 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) * 0.5) * H
            taken.push({ card: true, l: bx - (CARD.w / 2) * pin, r: bx + (CARD.w / 2) * pin, t: by - (CARD.beam + CARD.h) * pin, b: by - CARD.beam * pin })
          }
        }
        for (const [id, el] of els.current) {
          const p = anchors.current.get(id)
          // nothing to show here (a route being swapped for another): never leave it where it was
          if (!p) {
            el.style.visibility = 'hidden'
            continue
          }
          const [x, y, z, alpha] = p
          const cw = e[3] * x + e[7] * y + e[11] * z + e[15]
          if (cw <= 0.01 || alpha === 0) {
            el.style.visibility = 'hidden'
            continue
          }
          const sx = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw) * 0.5 + 0.5
          const sy = 0.5 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) * 0.5
          el.style.visibility = sx < -0.2 || sx > 1.2 || sy < -0.2 || sy > 1.2 ? 'hidden' : 'visible'
          el.style.transform = `translate3d(${(sx * W).toFixed(1)}px, ${(sy * H).toFixed(1)}px, 0)`
          if (alpha !== undefined) el.style.opacity = alpha.toFixed(3)
          // (only the places on show take room: the hidden ones' pins are on the page too, and held room
          // for nothing, pushing those shown up and away)
          if (id.startsWith('place-') && el.style.visibility === 'visible' && el.dataset.shown === 'true') places.push({ el, px: sx * W, py: sy * H, lit: Boolean(el.querySelector('[data-lit="true"]')) })
          // (a name more than 7 km off is left out: along the horizon they only crowd each other)
          if (id.startsWith('label-') && el.style.visibility === 'visible') {
            if (Math.hypot(x - pose.eye.x, y - pose.eye.y) > 7000) el.style.visibility = 'hidden'
            else names.push({ el, px: sx * W, py: sy * H, rank: labelRank.current[id.slice(6)] ?? 0 })
          }
        }
        // the lit places first, then the rest nearest first (PLACES runs from 5 min to 15)
        places.sort((a, b) => b.lit - a.lit)
        const stem = PILL.stem * rem * pin
        const [ph, step, gap] = [PILL.h * pin, PILL.step * pin, PILL.gap * pin]
        // (nor up under what stands over the top of the map: a phone's title and switches)
        const top = Math.max(64, H * 0.1, H * (insetRef.current?.top ?? 0))
        for (const { el, px, py, lit } of places) {
          // (each pill as wide as it is, its name and all: measured once)
          const w = Number((el.dataset.pw ||= el.querySelector('button > span')?.offsetWidth || PILL.w)) * pin
          const box = (lift) => ({ l: px - w / 2, r: px + w / 2, t: py - stem - lift - ph, b: py - stem - lift })
          const clear = (lift) => !taken.some((o) => box(lift).l < o.r + gap && box(lift).r > o.l - gap && box(lift).t < o.b + gap && box(lift).b > o.t - gap)
          // a single short lift at most (a pill far from its place reads as another's), or for one of
          // those lit, up to six, on a longer stem (a stop's places can crowd round the reserve, as
          // Connectivity's do); a pill that still has no room keeps only its stem and dot, unless lit
          // (never up past the top of the screen, under the logo: on a short or upright screen the
          // places crowd near its top, and a pill lifted off it was lost)
          const lifts = (lit ? [0, 1, 2, 3, 4, 5, 6] : [0, 1]).map((k) => k * step).filter((l, i) => !i || box(l).t >= top)
          const lift = lifts.find(clear)
          const shown = lift !== undefined || lit
          if (shown) taken.push(box(lift ?? 0))
          const key = shown ? String(lift ?? 0) : 'dot'
          if (el.dataset.lift !== key) {
            el.dataset.lift = key
            // (a dot alone stands on a short stem)
            // (in the pin's own pixels: it is drawn at --pin's scale)
            el.style.setProperty('--lift', shown ? `${(lift ?? 0) / pin}px` : '-1.5rem')
            el.toggleAttribute('data-compact', !shown)
          }
        }
        // the localities' names, the bigger places first, each only where it has room
        names.sort((a, b) => b.rank - a.rank)
        for (const { el, px, py } of names) {
          const w = Number((el.dataset.w ||= el.firstElementChild?.offsetWidth || 80))
          const box = { l: px - w / 2, r: px + w / 2, t: py - 10, b: py + 10 }
          if (taken.some((o) => box.l < o.r + 6 && box.r > o.l - 6 && box.t < o.b + 6 && box.b > o.t - 6)) el.style.visibility = 'hidden'
          else taken.push(box)
        }
        birds?.draw(pose)
        overlay.current?.style.setProperty('--fog', clouds ? clouds.fog(pose.eye).toFixed(3) : 0)
      }

      // Loading, in weighted parts. The intro starts only once every part is in.
      const PARTS = { map: 50, models: 25, light: 10, sky: 10, warm: 5 }
      const got = {}
      // the last moment anything arrived: a model, the HDRI, a map tile
      let active = performance.now()
      const progress = (part, f = 1) => {
        active = performance.now()
        got[part] = Math.max(got[part] ?? 0, f)
        const sum = Object.entries(PARTS).reduce((s, [k, w]) => s + w * (got[k] ?? 0), 0)
        const next = Object.keys(PARTS).find((k) => (got[k] ?? 0) < 1) ?? 'ready'
        reportProgress.current?.(Math.min(1, sum / 100), next)
      }

      // the reserve, on the map's model, whose water and ground stand in for the scene's own
      const reserve = createReserve({ places: PLACES, shadows: !lite() && !isTV, sea: false, ground: false, onFrame, onProgress: progress })
      // TV mode: no frosted glass over the map while it is on show (a blur behind a panel is worked out
      // afresh every frame the map moves under it); the panels keep their tint (index.css, .tier-tv)
      if (isTV) document.documentElement.classList.add('tier-tv')
      // ?fps in the address: a meter in the corner, for trying the map on a TV (see meter.js)
      const stopMeter = new URLSearchParams(window.location.search).has('fps') ? startMeter({ stats: reserve.stats, scale: map.getScale, tier: `${isTV ? 'tv' : 'high'} / map ${MAP_QUALITY}`, gpu: gpuName(map.gl) }) : null
      // The map itself, downloading now: the model, its baked textures, its ground's heights; the
      // drives to each place go on it once the heights are in. Each frame the sky follows the camera,
      // the water moves and the drives' lines take the zoom's widths.
      let model = null
      let routes = null
      // the roads and metro line Connectivity lights (their own layer: see map/routes.js)
      let corridors = null
      let lastFrame = null
      const routeState = { all: 0, lit: [], reveal: 0, corridors: [] }
      // (every tree is the map's own round one, the plot's too: the client, Dec 2026)
      const mapReady = Promise.all([loadMapSurely(map.gl, { onProgress: (f) => progress('map', f), quality: MAP_QUALITY, gone: () => gone }), heights]).then(([m]) => {
        if (gone) return
        model = m
        reserve.add(m.group, m.sky)
        m.setNight(dusk.k)
        reserve.plantForest(m.tree)
      })
      // (with no map even after its retries, the page shows its picture of the landmarks instead,
      // never the bare haze with the drives' lines over it)
      mapReady.catch((e) => {
        console.error('[map]', e)
        if (!gone) report.current?.('failed')
      })
      const ground0 = heights.then(() => {
        if (gone) return
        routes = createRoutes(PLACES)
        reserve.add(routes.group)
        corridors = createCorridors(CORRIDORS)
        reserve.add(corridors.group)
        corridors.setLit(routeState.corridors)
        routes.setAll(routeState.all)
        routes.setActive(routeState.lit)
        routes.setReveal(routeState.reveal)
        reserve.settle()
        placeAnchors()
      })
      ground0.catch((e) => console.error('[map]', e))
      const start = performance.now()
      map.addLayer({
        render(gl, v) {
          model?.update(v.eye, (performance.now() - start) / 1000)
          routes?.update(map.getZoom(), map.getContainer().clientWidth, map.getContainer().clientHeight)
          const now = (performance.now() - start) / 1000
          corridors?.update(map.getZoom(), map.getContainer().clientWidth, map.getContainer().clientHeight, now, Math.min(0.1, now - (lastFrame ?? now)))
          lastFrame = now
        },
      })
      map.addLayer(reserve.layer)
      // the ground's height (m) at a place: from the reserve's own ground (for what floats in the scene),
      // and above sea level (for the camera, which the stage places in its own frame)
      const groundAt = (at) => reserve.groundAt(at)
      const ground = (at = SITE.at) => map.queryTerrainElevation(at)

      const placeAnchors = () => {
        HOTSPOTS.forEach((h) => anchors.current.set(`hot-${h.id}`, [h.at[0], h.at[1], h.z]))
        anchors.current.set('badge', [0, 0, TOWER_H + 14])
        PLACES.forEach((p, i) => anchors.current.set(`place-${i}`, [...placeLocal(p), groundAt(p.at)]))
      }
      placeAnchors()

      // `closer` brings a wide screen's camera in (by zoom levels); a narrower one keeps the plain fit,
      // or the places at its edges run under the card
      function fit(bounds, bearing, pitch, closer = 0, far = false, card = false) {
        const { width, height } = map.getContainer().getBoundingClientRect()
        const stacked = Boolean(insetRef.current)
        // leave room for the rail and the card either side. A stacked layout's map is padded for its
        // title and sheet already (the fit adds to that), so it only keeps a margin: the full margins
        // on top of it left no height at all on a phone, and MapLibre answered with a view of the globe
        // (a wide screen keeps the card's side clear, and little more: the camera comes in close and low,
        // as Rustomjee's does over its places)
        const side = width * (stacked ? 0.06 : 0.3)
        // (a far drive keeps tight margins, but with its card in, the card's side clear, or the card
        // came in over its end)
        const padding = stacked
          ? { top: height * 0.03, bottom: height * 0.03, left: side, right: side }
          : far
            ? { top: height * 0.1, bottom: height * 0.18, left: width * 0.08, right: card ? side : width * 0.1 }
            : { top: height * 0.12, bottom: height * 0.16, left: width * 0.1, right: side }
        // (and room above the highest place for its pill, stem and all: on a short screen the places
        // were framed so near the top that their pills ran off it)
        // (at the pins' own scale: smaller on a phone)
        const pill = (PILL.stem * rem + PILL.h) * pin + 12
        // (a short screen, a phone on its side, spares it a fifth of its height at most: more, and the
        // places were framed so small they ran together)
        padding.top = Math.max(padding.top, Math.min(pill, height * (height < 520 ? 0.2 : 0.4)))
        const cam = map.cameraForBounds(bounds, { bearing, padding })
        const ok = cam && Number.isFinite(cam.zoom) && cam.zoom > 8
        const c = ok ? cam.center : null
        // a tilted camera sees more ground than the flat fit assumes; ease back a little
        return { center: c ? [c.lng ?? c[0], c.lat ?? c[1]] : SITE.at, zoom: (ok ? cam.zoom : 13) - pitch / 140 + (width >= 1280 ? closer : 0), pitch, bearing, fitted: true }
      }

      function viewFor(id) {
        // the overview keeps circling, as the Rustomjee app's opening view does
        if (id === 'neighbourhood') return VIEWS.overview
        const kind = kindOf(id)
        if (kind) {
          const v = kindView(kind, { lines: map.getContainer().clientHeight >= 520 })
          return { ...v, ...fit(v.bounds, v.bearing, v.pitch, 0, v.far) }
        }
        const i = placeIndex(id)
        if (i >= 0) {
          const v = placeView(PLACES[i])
          return { ...v, ...fit(v.bounds, v.bearing, v.pitch, 0, v.far, true) }
        }
        return VIEWS[id] ?? VIEWS.reserve
      }

      /*
       * MapLibre's camera distance grows with the viewport's height, so stops are tuned at 1080px
       * and rescaled to keep the same framing (narrow portrait screens back off a little more).
       * A resting camera is then nudged out of the cloud decks so the view never parks in haze.
       */
      function framed(v) {
        const { clientWidth: W, clientHeight: H } = map.getContainer()
        const { top = 0, bottom = 0, left = 0, right = 0 } = insetRef.current ?? {}
        const band = H * (1 - top - bottom)
        let scale = Math.min(band / 1080, (W * (1 - left - right)) / 900)
        // The overview: the towers rise from the middle of the room left to the map, and the reserve's
        // sign over them keeps its size (on its beam, at --pin's scale), so on a short screen (a phone
        // on its side) the two ran up under the top bar. There the towers are drawn smaller, so tower
        // and sign stand in the upper half of the room (the towers some 276 px tall at 1080).
        if (v === VIEWS.overview) scale = Math.min(scale, Math.max(0.05, (band / 2 - (CARD.beam + CARD.h) * pin - 10) / 276))
        let zoom = v.fitted ? v.zoom : v.zoom + Math.log2(scale)
        const k = heightScale(map, v.center[1], v.pitch)
        const altAt = (z) => k / 2 ** z + v.lift // above the ground at the stop
        const zoomAt = (alt) => Math.log2(k / Math.max(1, alt - v.lift))
        for (const [lo, hi] of clouds?.bands() ?? []) {
          const alt = altAt(zoom)
          if (alt > lo && alt < hi) zoom = alt - lo < hi - alt ? zoomAt(lo - 1) : zoomAt(hi + 1)
        }
        return { ...v, zoom }
      }

      // Draws the chosen drives (one place's, or every place's of a kind) out from the reserve
      // together; the overview, over the towers, shows none.
      function showRoutes(hood, lit) {
        const all = 0
        Object.assign(routeState, { all, lit, reveal: 0 })
        routes?.setAll(all)
        routes?.setActive(lit)
        route.tween?.kill()
        route.reveal.p = 0
        route.since = null
        routes?.setReveal(0)
        // the traveller and its label run one drive at a time
        const path = lit.length === 1 ? PLACES[lit[0]].route?.path : null
        route.track = path ? trackOf(path) : null
        // the old route's markers go with its line, before the camera moves off
        anchors.current.delete('traveller')
        anchors.current.delete('route-label')
        if (!lit.some((i) => PLACES[i].route)) return
        if (route.track) route.mid = along(route.track, route.track.len * 0.5, 0)
        route.tween = gsap.to(route.reveal, {
          p: 1,
          duration: reduced() ? 0.01 : 1.8,
          delay: reduced() ? 0 : 0.8,
          ease: 'power2.inOut',
          onUpdate: () => {
            routeState.reveal = route.reveal.p
            routes?.setReveal(route.reveal.p)
          },
        })
      }

      // A route in scene metres, sat on the terrain, with running lengths along it.
      function trackOf(path) {
        const pts = path.map((at) => [...toLocal(SITE.at, at), groundAt(at)])
        const cum = [0]
        for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
        return { pts, cum, len: cum.at(-1) }
      }

      // the decks thin out over the neighbourhood, so its places show between them
      // One deck only, the high one the way in comes down through; the low deck among the towers is
      // gone (a: 0). At rest the air is clear, as in the Rustomjee app, a few clouds drifting over.
      const covers = (hood) => ({ a: 0, b: hood ? 0.3 : 0.34 })

      // Flies to a stop, or with `entrance` ({ duration, dive }) comes down to it through the clouds.
      function goTo(id, entrance) {
        const hood = isHood(id)
        const i = placeIndex(id)
        const lit = litPlaces(id)
        reserve.setBeacon(hood)
        reserve.setLandmarks(lit)
        showRoutes(hood, lit)
        routeState.corridors = litCorridors(id)
        corridors?.setLit(routeState.corridors)
        // (the entrance settles the decks itself, once the camera is through them)
        if (clouds && !entrance) {
          gsap.to(clouds.params.a, { cover: covers(hood).a, duration: 3, overwrite: true })
          gsap.to(clouds.params.b, { cover: covers(hood).b, duration: 3, overwrite: true })
        }
        const base = ground(i >= 0 ? PLACES[i].at : SITE.at)
        const v = framed(viewFor(id))
        const to = { ...v, elevation: base + v.lift }
        // birds cross the neighbourhood's sky once the camera has come to rest there
        birds?.setActive(false)
        if (entrance) live.current.director.descend(to, entrance)
        else live.current.director.fly(to, { spin: v.spin ?? 0, onDone: () => birds?.setActive(hood) })
      }

      ;(async () => {
        const director = createDirector(map)
        // Night falls, or the day comes back, over 1.6 s: the map's moonlight, the 3D scene's light
        // and the clouds' haze together, every frame.
        const HAZE = [[0.71, 0.79, 0.86], [0.09, 0.13, 0.17]]
        const setNight = (on) => {
          gsap.to(dusk, {
            k: on ? 1 : 0,
            duration: reduced() ? 0.01 : 1.6,
            ease: 'sine.inOut',
            overwrite: true,
            onUpdate: () => {
              reserve.setNight(dusk.k)
              model?.setNight(dusk.k)
              if (!clouds) return
              clouds.params.haze = HAZE[0].map((d, i) => d + (HAZE[1][i] - d) * dusk.k)
              clouds.params.night = dusk.k
            },
          })
        }
        live.current = { map, director, goTo, measure, setNight, introduced: false }
        if (nightRef.current) setNight(true)
        const wait = (ms) => new Promise((r) => setTimeout(r, ms))
        // Waits are capped by a stall, not a clock: a slow connection keeps loading as long as data
        // is still arriving, and only a dead one (nothing for STALL ms) lets the page start without it.
        const STALL = 20000
        const until = async (work, cap) => {
          let id
          const stall = new Promise((r) => (id = setInterval(() => (gone || performance.now() - active > STALL) && r(), 500)))
          try {
            await Promise.race([Promise.resolve(work).catch(() => {}), stall, wait(cap)])
          } finally {
            clearInterval(id)
          }
        }
        // Everything under the clouds first: the map, its ground and every model. A part that fails
        // (a model that won't download, say) is skipped rather than holding the page.
        const soft = (p) => Promise.resolve(p).catch(() => {})
        await until(Promise.all([soft(reserve.layer.ready), soft(mapReady), soft(ground0)]), 120000)
        if (gone) return
        for (const part of ['map', 'models']) progress(part)
        reserve.settle()
        placeAnchors()
        // then rise high above the clouds and load the start of the descent, while the HDRI
        // lighting is prepared alongside
        const first = viewFor(stopRef.current)
        const deck = clouds?.params.b ?? { alt: 4200, half: 380 }
        const rest = { ...deck, clear: clouds?.params.clear }
        if (!reduced()) {
          // a deeper deck below, that only parts once the camera is inside it
          if (clouds) {
            Object.assign(deck, ENTRANCE.deck)
            clouds.params.clear = 0
          }
          const { pitch, turn } = ENTRANCE
          const height = clouds ? deck.alt + deck.half * ENTRANCE.inside : ENTRANCE.height
          director.jump({ center: SITE.at, zoom: Math.log2(heightScale(map, SITE.at[1], pitch) / height), pitch, bearing: first.bearing - turn, elevation: ground() })
        }
        await until(soft(reserve.lit), 60000)
        if (gone) return
        for (const part of ['light', 'sky']) progress(part)
        // compile every shader, the clouds' too (in the background, where the browser can), and
        // draw a few frames before anything is seen; a slow GPU can take a while, without
        // holding up the page
        await Promise.race([Promise.all([soft(reserve.warm()), clouds?.compiled]), wait(15000)])
        if (gone) return
        progress('warm')

        /*
         * The entrance. Out of the white, which is the high cloud the camera starts in, and down
         * through it: the view clears as the camera comes out beneath it, and the page comes in.
         * Its cues are heights, so they keep time with the camera whatever the viewport.
         */
        report.current?.('clouds')
        const through = () => {
          // the deck eases to its resting shape: it thins and draws up away from the camera over a few
          // seconds (set at once, it vanished in a frame just as the page came in)
          if (clouds) gsap.to(deck, { half: rest.half, cover: covers(isHood(stopRef.current)).b, duration: reduced() ? 0.01 : 5, ease: 'sine.inOut', overwrite: true })
          director.lean(true)
          report.current?.('ready')
        }
        const { duration } = ENTRANCE
        intro = gsap.timeline()
        intro.add(() => {
          if (gone) return
          live.current.introduced = true
          cues.push(
            // deep in the deck: open the view onto the reserve below, unseen in the white
            [deck.alt, () => clouds && gsap.to(clouds.params, { clear: rest.clear, duration: 1.6, ease: 'sine.inOut' })],
            [deck.alt - deck.half, through],
          )
          goTo(stopRef.current, reduced() ? undefined : { duration, dive: { ...ENTRANCE.dive, height: deck.alt, depth: deck.half } })
        }, 0)
        if (clouds) intro.to(clouds.params, { mist: 0, duration: reduced() ? 0.01 : 2, ease: 'sine.inOut' }, reduced() ? 0 : 0.4)
        // the labels come in as the camera settles; whatever wasn't cued by now (no motion, say) runs
        intro.add(() => setShown(true), reduced() ? 0 : duration - 2.5)
        intro.add(() => cues.splice(0).forEach(([, cue]) => cue()), reduced() ? 0 : duration)
        // the birds' models load once the camera has arrived, so they never slow the way in
        intro.add(() => birds?.load(), reduced() ? 0 : duration)
        // it plays under the page's cover: the page holds its own entrance until the camera is through
        holdIntro(intro, ['world'])
      })()

      return () => {
        gone = true
        intro?.kill()
        route.tween?.kill()
        gsap.killTweensOf(dusk)
        if (clouds) gsap.killTweensOf([clouds.params, clouds.params.a, clouds.params.b])
        live.current?.director.dispose()
        live.current = null
        map.remove()
        clouds?.dispose()
        cloudCanvas.remove()
        birds?.dispose()
        birdCanvas.remove()
        stopMeter?.()
        document.documentElement.classList.remove('tier-tv')
      }
    }
  }, [placeLabels])

  // (a frame later: the page may measure the room it leaves the map anew for this stop first, a card
  // coming in, and the camera should frame the stop in that)
  useEffect(() => {
    stopRef.current = stop
    if (!live.current?.introduced) return
    const id = requestAnimationFrame(() => live.current?.goTo(stopRef.current))
    return () => cancelAnimationFrame(id)
  }, [stop])

  useEffect(() => {
    live.current?.measure()
  }, [inset])

  useEffect(() => {
    if (nightRef.current === night) return
    nightRef.current = night
    live.current?.setNight(night)
  }, [night])

  const hood = isHood(stop)
  const active = placeIndex(stop)
  // the places lit up: one, or every one of a kind
  const lit = litPlaces(stop)
  const drive = PLACES[active]

  return (
    <div className="absolute inset-0">
      <div ref={host} className="relative h-full w-full" />
      {/* cloud-coloured until the first frame of real clouds is drawn */}
      <div ref={veil} className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,#f1e9de,#d8d3c9_55%,#aeb3ab)] transition-opacity duration-1000" />
      {/* (--pin: how large the pins and the reserve's sign are drawn; smaller on a tablet, smaller still
          on a phone either way up) */}
      <div
        ref={overlay}
        inert={!shown}
        className={`pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-1000 [--pin:1] max-lg:[--pin:0.85] max-sm:[--pin:0.68] [@media(max-height:32rem)]:[--pin:0.68] ${shown ? 'opacity-100' : 'opacity-0'}`}
      >
        {labels.map((l, i) => (
          <Anchor key={l.name} id={`label-${i}`} register={register} show={hood && lit.length > 0}>
            <MapLabel name={l.name} big={['city', 'town', 'suburb'].includes(l.cls)} night={night} />
          </Anchor>
        ))}
        {hotspots && HOTSPOTS.map((h) => (
          <Anchor key={h.id} id={`hot-${h.id}`} register={register} show={!hood && stop !== h.id}>
            <Hotspot index={String(LABELS[h.id][0]).padStart(2, '0')} label={LABELS[h.id][1]} left={h.tower === 0} onClick={() => onStop(h.id)} />
          </Anchor>
        ))}
        {PLACES.map((p, i) => (
          <Anchor key={p.name} id={`place-${i}`} register={register} show={lit.includes(i)}>
            <Pin place={p} active onClick={() => onStop(`place-${i}`)} />
          </Anchor>
        ))}
        {/* drawn over the pins: the nearest places stand right around the reserve */}
        <Anchor id="badge" register={register} show>
          <Badge />
        </Anchor>
        <Anchor id="route-label" register={register} show={Boolean(drive?.route)}>
          {drive?.route && <RouteLabel mins={drive.mins} km={drive.route.km} />}
        </Anchor>
        <Anchor id="traveller" register={register} show={Boolean(drive?.route)}>
          <Traveller />
        </Anchor>
      </div>
      {/* the map's data, as its licence asks */}
      <p className="map-credit pointer-events-none absolute">© OpenStreetMap contributors</p>
    </div>
  )
}

const unit = (v) => Math.min(1, Math.max(0, v))

// The point `s` metres along a track, lifted `up` metres off the road.
function along({ pts, cum }, s, up = 2) {
  let k = 1
  while (k < pts.length - 1 && cum[k] < s) k++
  const span = cum[k] - cum[k - 1] || 1
  const t = Math.min(1, Math.max(0, (s - cum[k - 1]) / span))
  const [a, b] = [pts[k - 1], pts[k]]
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t + up]
}
