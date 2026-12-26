import { lazy, Suspense, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { useIntro } from '../hooks/useIntro'
import { useScrub } from '../hooks/useScrub'
import { useNav } from '../app/nav'
import { facingOf, FLOOR_PLANS, floorName, TOWERS, unitOf, VIEW_LOOK, viewFloor } from '../data/content'
import { BUILDING } from '../data/residences'
import { SCENES } from '../data/scenes'
import { Icon, Segmented, Swap } from '../components/ui'
import ZoomPan from '../components/ZoomPan'
import Botanical from '../art/Botanical'
import ModeSwitch from './ModeSwitch'
import FloorViewsCard, { FloorMenu } from './FloorViewsCard'
import { areasOf } from '../data/rooms'

const PanoramaViewer = lazy(() => import('../components/PanoramaViewer'))

const PLAN_MODES = [
  { id: 'floor', label: 'Floor plan' },
  { id: 'unit', label: 'Unit plan' },
]
// Both towers, as pills: only the one on offer can be picked.
const towerPills = (on) => TOWERS.map((t) => (t.id === on ? t : { ...t, disabled: true, title: `${t.label} is not on offer` }))

// a floor's box on the picture, [left, top, right, bottom]
function boxOf(points) {
  const n = points.split(/[\s,]+/).map(Number)
  const xs = n.filter((_, i) => i % 2 === 0)
  const ys = n.filter((_, i) => i % 2 === 1)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/**
 * The tower, large, cut from the picture of both: every floor of homes traced on it, the open one
 * outlined in white and breathing (no colour of its own, the client asked, Dec 2026).
 * A floor lights under the pointer and its number stands large in the sky beside it (as the Rustomjee
 * app's has it); a click opens it, and from the keyboard the arrows go up and down. The picture is cut
 * to the frame's shape: the tower from its crown to its podium, in the middle of the frame.
 */
function TowerPicker({ tower, floor, onPick, onBack, className = '' }) {
  const frame = useRef(null)
  const [hover, setHover] = useState(null)
  // the viewBox, and the frame's size in pixels
  const [cut, setCut] = useState(null)
  const boxes = useMemo(() => new Map(tower.floors.map((f) => [f.n, boxOf(f.points)])), [tower])
  const [L, T, R, B] = useMemo(() => [...boxes.values()].reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]), [boxes])

  useLayoutEffect(() => {
    const fit = () => {
      const { width: cw, height: ch } = frame.current.getBoundingClientRect()
      if (!cw || !ch) return
      const side = 110
      let y = T - 430
      let h = B + 260 - y
      let w = (h * cw) / ch
      const least = R - L + 2 * side
      let x
      // the tower in the middle of the frame (the client, Dec 2026), its whole width, grey flank and all,
      // and the floor's number in the sky left of it
      const [left, right] = tower.span ?? [L, R]
      if (w >= least) x = (left + right) / 2 - w / 2
      else {
        // a frame narrower than the tower's shape keeps the tower whole, with sky above and ground below
        w = least
        x = L - side
        const tall = (w * ch) / cw
        y -= (tall - h) / 2
        h = tall
      }
      setCut({ x, y, w, h, cw, ch })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(frame.current)
    return () => ro.disconnect()
  }, [L, T, R, B, tower.span])

  // a finger run down the tower shows each floor's number as it passes, and opens the one let go on
  // (landscape, where the tower stands beside the plan; upright, the page scrolls past it and a tap
  // picks)
  const scrub = useScrub({
    onOver: setHover,
    onPick: (n) => {
      setHover(null)
      if (n !== floor.n) onPick(n)
    },
  })
  const index = tower.floors.indexOf(floor)
  const onKey = (e) => {
    const to = {
      ArrowUp: index + 1,
      ArrowRight: index + 1,
      ArrowDown: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: tower.floors.length - 1,
    }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = tower.floors[Math.min(tower.floors.length - 1, Math.max(0, to))]
    if (next !== floor) onPick(next.n)
  }

  // the number of the floor under the pointer, or of the open one, in the sky left of the tower,
  // as large as that strip of sky allows
  const shown = hover ?? floor.n
  const [, top, , bottom] = boxes.get(shown)
  const sky = cut ? ((L - cut.x) / cut.w) * cut.cw : 0
  const size = cut ? Math.min(sky * 0.62, cut.ch * 0.11) : 0
  const [suffix] = floorName(shown).match(/[a-z]+/)

  return (
    <div ref={frame} className={`relative overflow-hidden rounded-[1.25rem] bg-forest-950 shadow-[0_40px_80px_-44px_rgb(20_52_41/0.75)] ring-1 ring-forest-900/10 ${className}`}>
      {cut && (
        <svg
          viewBox={`${cut.x} ${cut.y} ${cut.w} ${cut.h}`}
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 size-full rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold-lit landscape:touch-none"
          role="slider"
          tabIndex={0}
          aria-label={`Floor of ${tower.label}`}
          aria-valuemin={tower.floors[0].n}
          aria-valuemax={tower.floors.at(-1).n}
          aria-valuenow={floor.n}
          aria-valuetext={floorName(floor.n)}
          onKeyDown={onKey}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
          {...scrub}
        >
          <image href={BUILDING.image} width={BUILDING.width} height={BUILDING.height} preserveAspectRatio="none" />
          {tower.floors.map((f) => {
            const on = f === floor
            const lit = f.n === hover && !on
            return (
              <polygon
                key={f.n}
                points={f.points}
                data-floor={f.n}
                vectorEffect="non-scaling-stroke"
                onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(f.n)}
                onClick={() => !on && onPick(f.n)}
                className={on ? 'floor-breathe stroke-2' : `transition-[fill,stroke] duration-300 ${lit ? 'cursor-pointer fill-ivory/30 stroke-ivory/80 stroke-[1.5]' : 'cursor-pointer fill-transparent stroke-transparent'}`}
              />
            )
          })}
        </svg>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-linear-to-b from-forest-950/55 to-transparent" />
      {cut && sky > 56 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-center text-ivory [text-shadow:0_2px_20px_rgb(0_0_0/0.5)]"
          style={{
            left: sky / 2,
            top: `${(((top + bottom) / 2 - cut.y) / cut.h) * 100}%`,
          }}
        >
          <span className="block font-display leading-[0.85] font-light transition-colors duration-300" style={{ fontSize: size }}>
            {shown}
            <span className="align-top text-[0.32em]">{suffix}</span>
          </span>
          <span className="label mt-1 block text-[max(0.55rem,8.5px)] text-gold-lit">{hover && hover !== floor.n ? 'Open' : 'Floor'}</span>
        </div>
      )}

      <button
        onClick={onBack}
        className="label absolute left-3 top-3 flex items-center gap-1.5 rounded-full border border-ivory/15 bg-forest-950/60 px-3 py-2 text-[max(0.55rem,8.5px)] text-ivory backdrop-blur-md transition-colors duration-300 hover:border-gold/60 hover:text-gold-lit"
      >
        <span aria-hidden="true">←</span>
        Towers
      </button>
    </div>
  )
}

function Step({ up = false, disabled, onClick }) {
  const label = up ? 'The floor above' : 'The floor below'
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid size-10 place-items-center rounded-full border border-forest-900/20 transition-colors [@media(max-height:32rem)]:size-8 duration-300 hover:border-forest-900 hover:bg-forest-900 hover:text-ivory active:scale-95 disabled:pointer-events-none disabled:opacity-30"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
      </svg>
    </button>
  )
}

// The home picked on the plan: what it is, its own plan (which opens large in the plan's place) and
// rooms, and the ways on from it: the view from it, and its view compared from another floor. That
// one opens a floor picker in the room list's place (as the Rustomjee app's floor plans compare); a
// floor picked there opens the comparison over the page. The floor compared with (`vs`) stays picked
// here, whatever the comparison changed it to.
function FlatPanel({ tower, floor, flat, mode, vs, onClose, onView, onMode, onCompare }) {
  const unit = unitOf(flat)
  const view = viewFloor(tower.id, floor.n)
  const [choosing, setChoosing] = useState(vs !== null)

  return (
    // on a short screen the drawing gives way first, then the room list down to a few rows, and past
    // that the panel scrolls, so its buttons are always reachable
    <div
      role="region"
      aria-label={`${unit.label}, ${unit.type}`}
      className="flex h-full flex-col overflow-y-auto rounded-[1.25rem] bg-white p-[clamp(1rem,2.2vh,1.5rem)] shadow-[0_40px_80px_-40px_rgb(20_52_41/0.55)] ring-1 ring-forest-900/10 [scrollbar-width:none]"
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <p className="label text-[max(0.58rem,9px)] text-ink/60">
            {tower.label} · {floorName(floor.n)}
          </p>
          <h3 className="display mt-1.5 text-[clamp(1.6rem,4vh,2.6rem)] text-ember-deep">{unit.label}</h3>
          <p className="label mt-1 text-[max(0.6rem,9px)] text-forest-800">{unit.type}</p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          title="Close"
          className="grid size-10 shrink-0 place-items-center rounded-full border border-forest-900/15 transition-colors duration-300 hover:border-forest-900/45"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <button
        onClick={() => onMode('unit')}
        aria-label={`${unit.label}: open the unit plan large`}
        title="Open the unit plan"
        className="group mt-[1.6vh] shrink-0 [@media(max-height:32rem)]:hidden overflow-hidden rounded-[0.9rem] bg-paper/60 p-2 ring-1 ring-forest-900/10"
      >
        <img
          src={unit.plan}
          alt={`${unit.label} floor plan`}
          draggable="false"
          className="max-h-[22vh] min-h-16 w-full object-contain transition-transform duration-700 ease-[cubic-bezier(.16,1,.3,1)] group-hover:scale-[1.03]"
        />
      </button>

      {/* a short screen (a phone on its side) has no room for the drawing, nor for the switch over the
          plan, so the switch is here */}
      <Segmented items={PLAN_MODES} value={mode} onChange={onMode} size="sm" className="mt-3 hidden shrink-0 [@media(max-height:32rem)]:grid" />

      {choosing ? (
        // the floor to compare this home's view with: every floor of homes, this one marked
        <div role="group" aria-label="Compare the view with another floor" className="mt-[1.6vh] flex min-h-[5.5rem] flex-1 flex-col">
          <div className="flex shrink-0 items-baseline justify-between gap-3">
            <p className="label text-[max(0.56rem,8.5px)] tracking-[0.16em] text-forest-900">Compare with floor</p>
            <button onClick={() => setChoosing(false)} className="text-[max(0.68rem,10px)] text-ink/55 underline underline-offset-4 transition-colors hover:text-forest-900">
              Rooms
            </button>
          </div>
          <div className="paper-scrollbar mt-[1vh] grid min-h-0 grid-cols-6 content-start gap-1.5 overflow-y-auto pr-1">
            {[...tower.floors].reverse().map((f) => {
              const here = f.n === floor.n
              const on = f.n === vs
              return (
                <button
                  key={f.n}
                  disabled={here}
                  onClick={() => onCompare(f.n)}
                  aria-pressed={on}
                  aria-label={here ? `${floorName(f.n)}, this floor` : `Compare with the ${floorName(f.n).toLowerCase()}`}
                  title={here ? 'This floor' : undefined}
                  className={`label grid h-[clamp(1.9rem,4vh,2.4rem)] place-items-center rounded-lg text-[max(0.6rem,9px)] tracking-[0.04em] transition-colors duration-200 active:scale-95 disabled:cursor-default ${
                    on ? 'bg-forest-900 text-ivory' : here ? 'border border-forest-900/30 text-forest-900/35' : 'bg-forest-900/[0.05] text-forest-900 hover:bg-forest-900/15'
                  }`}
                >
                  {f.n}
                </button>
              )
            })}
          </div>
          <p className="mt-[0.8vh] shrink-0 text-[max(0.66rem,10px)] leading-snug text-ink/50">The views are from every fifth floor: each floor shows the nearest.</p>
        </div>
      ) : (
        /* a 3 BHK has more rooms than fit, and touch screens show no scrollbar */
        <div tabIndex={0} role="region" aria-label="Room sizes" className="more-below paper-scrollbar mt-[1.6vh] min-h-[5.5rem] flex-1 overflow-y-auto pr-2">
          <dl className="text-[clamp(0.78rem,1.55vh,0.92rem)]">
            {unit.rooms.map(([name, size]) => (
              <div key={name} className="flex justify-between gap-3 border-t border-forest-900/10 py-[0.55vh] first:border-t-0">
                <dt className="text-ink/70">{name}</dt>
                <dd className="whitespace-pre-line text-right">{size}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <button onClick={onView} className="btn btn-solid mt-[1.6vh] w-full shrink-0 whitespace-nowrap sideways:px-3 sideways:tracking-[0.12em]">
        <Icon name="turn" className="size-4" />
        View from this home
      </button>
      {view.id !== floor.n && (
        <p className="mt-1.5 shrink-0 text-center [@media(max-height:32rem)]:hidden text-[max(0.68rem,10px)] text-ink/55">
          Seen from the {floorName(view.id).toLowerCase()}, the nearest with a 360° view
        </p>
      )}
      <button
        onClick={() => setChoosing((c) => !c)}
        aria-expanded={choosing}
        className={`btn mt-2 w-full shrink-0 whitespace-nowrap sideways:px-3 sideways:tracking-[0.12em] ${choosing ? 'bg-forest-900 text-ivory' : 'text-forest-900'}`}
      >
        <Icon name="compare" className="size-4" />
        {choosing ? 'Pick a floor to compare' : 'Compare views by floor'}
      </button>
    </div>
  )
}

// The home's own drawing, small, at the foot of its view (the client, Dec 2026), and with `radar` (the
// unit finder's only) over it the way the view looks, as Rustomjee's plans draw it: a cone of gold from the middle of the
// home, always the same point, turned to the balcony the view is seen from (the one picked on the
// drawing, or else the largest) and running out through it, past the drawing's edge.
const CONE = { spread: 30, past: 14 }
function PlanCard({ unit, spot, radar }) {
  const id = useId()
  const balconies = areasOf(unit).balcony ?? []
  const at = balconies[spot] ?? balconies.reduce((best, b) => (b[2] * b[3] > (best?.[2] ?? 0) * (best?.[3] ?? 0) ? b : best), null)
  // the drawing's own units: its height is 100
  const W = 100 * unit.aspect
  const cone = useMemo(() => {
    if (!at) return null
    const o = [W / 2, 50]
    const b = [((at[0] + at[2] / 2) / 100) * W, at[1] + at[3] / 2]
    const r = Math.atan2(b[0] - o[0], -(b[1] - o[1]))
    const len = Math.hypot(b[0] - o[0], b[1] - o[1]) + CONE.past
    const ray = (deg) => {
      const a = r + (deg * Math.PI) / 180
      return [o[0] + Math.sin(a) * len, o[1] - Math.cos(a) * len]
    }
    return { o, len, tip: [o[0] + Math.sin(r) * len, o[1] - Math.cos(r) * len], l: ray(-CONE.spread), r: ray(CONE.spread) }
  }, [at, W])
  const size = `min(clamp(7.5rem,26vh,15rem), calc(min(32rem, 100vw - 2 * var(--gutter) - 3rem) / ${unit.aspect}))`

  return (
    <figure data-view-in className="relative mb-2 mr-2 shrink-0 self-end">
      <div className="rounded-xl bg-white/95 p-2 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.7)] ring-1 ring-ivory/20">
        <div className="relative" style={{ height: size, aspectRatio: unit.aspect }}>
          <img src={unit.plan} alt={`${unit.label} floor plan`} draggable="false" className="absolute inset-0 size-full object-contain" />
          {radar && cone && (
            <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
              <defs>
                <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={cone.o[0]} y1={cone.o[1]} x2={cone.tip[0]} y2={cone.tip[1]}>
                  <stop offset="0" stopColor="#c9a24a" stopOpacity="0.75" />
                  <stop offset="0.75" stopColor="#d9b562" stopOpacity="0.4" />
                  <stop offset="1" stopColor="#e6c77c" stopOpacity="0.08" />
                </linearGradient>
              </defs>
              <path d={`M${cone.o[0]} ${cone.o[1]}L${cone.l[0]} ${cone.l[1]}A${cone.len} ${cone.len} 0 0 1 ${cone.r[0]} ${cone.r[1]}Z`} fill={`url(#${id})`} />
              {[cone.l, cone.r].map(([x, y], k) => (
                <line key={k} x1={cone.o[0]} y1={cone.o[1]} x2={x} y2={y} vectorEffect="non-scaling-stroke" className="stroke-[#b8913c] stroke-[1.25]" />
              ))}
              {/* where the view is seen from */}
              <circle cx={cone.o[0]} cy={cone.o[1]} r="5.5" className="view-ping fill-none stroke-[#b8913c]" vectorEffect="non-scaling-stroke" />
              <circle cx={cone.o[0]} cy={cone.o[1]} r="3.6" className="fill-forest-950" />
              <circle cx={cone.o[0]} cy={cone.o[1]} r="1.5" className="fill-[#e6c77c]" />
            </svg>
          )}
        </div>
      </div>
      <figcaption className="sr-only">{unit.label}: the way the view looks out, from the balcony it is seen from</figcaption>
    </figure>
  )
}

const ROUND = 'grid size-11 shrink-0 place-items-center rounded-full border border-ivory/20 bg-forest-950/70 text-ivory shadow-[0_12px_30px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl transition-colors duration-300 hover:border-gold hover:bg-gold hover:text-forest-950 active:scale-95 disabled:pointer-events-none disabled:opacity-35'

/**
 * The view from a home, over the floor's plan rather than off to the Views section: the 360° view from
 * the nearest floor that has one, turned the way the home looks out and held there as a still picture,
 * as the comparison of views shows them. The × (or Esc) closes it, back to the plan as it was. The
 * unit finder's plans open it too, for a home on a floor picked there (`unit`, a home of the finder's,
 * joined flats and all, in place of a flat of the floor's). With `plan`, the home's drawing is at the
 * foot; with `radar` too (the unit finder's only, the client, Dec 2026), the way it looks out drawn
 * over it (`spot`, the balcony it was opened from). With `floors` and `onFloor`, the floor it is
 * seen from can be changed in its head, a step at a time or from the menu (the client, Dec 2026), without
 * going back to the plan.
 */
export function HomeView({ tower, floor, flat, unit: home, onClose, floors, onFloor, plan = false, radar = false, spot }) {
  const root = useRef(null)
  const closer = useRef(null)
  const unit = home ?? unitOf(flat)
  const view = viewFloor(tower.id, floor.n)
  // a still picture, framed as the comparison of views frames them: it can't be dragged or turned
  const [facing] = useState(() => ({ ...facingOf(home ?? flat), ...VIEW_LOOK }))
  const close = useEffectEvent(() => onClose())

  useGSAP(
    () => {
      if (reduced()) return
      gsap.fromTo(
        root.current,
        { clipPath: 'inset(8% 8% 8% 8% round 1.5rem)', autoAlpha: 0 },
        {
          clipPath: 'inset(0% 0% 0% 0% round 0rem)',
          autoAlpha: 1,
          duration: 0.9,
          ease: 'expo.out',
        },
      )
      gsap.from('[data-view-in]', {
        y: 16,
        autoAlpha: 0,
        duration: 0.8,
        stagger: 0.06,
        delay: 0.3,
      })
    },
    { scope: root },
  )

  // Esc closes the view (and only the view); the focus starts on the × and goes back after
  useEffect(() => {
    const back = document.activeElement
    closer.current?.focus()
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      // (the floor menu, open, closes first)
      if (root.current?.querySelector('[aria-haspopup][aria-expanded="true"]')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      back?.focus?.()
    }
  }, [])

  const i = floors?.indexOf(floor.n) ?? -1
  return (
    <div ref={root} role="dialog" aria-modal="true" aria-label={`The view from ${unit.label}`} className="absolute inset-0 z-50 bg-forest-950 text-ivory">
      <Suspense fallback={null}>
        <PanoramaViewer still scenes={SCENES} active={view.key} autorotate={false} facing={facing} />
      </Suspense>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[22vh] bg-linear-to-b from-forest-950/65 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[30vh] bg-linear-to-t from-forest-950/80 to-transparent" />

      <div className="absolute right-(--gutter) top-[calc((var(--chrome-top)-2.75rem)/2)] z-10 flex items-center gap-2">
        {floors && onFloor && (
          <div role="group" aria-label="The floor it is seen from" className="flex items-center gap-1.5">
            <button onClick={() => onFloor(floors[i + 1])} disabled={i < 0 || i >= floors.length - 1} aria-label="The floor above" title="The floor above" className={`${ROUND} [@media(max-height:32rem)]:hidden`}>
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 15l6-6 6 6" />
              </svg>
            </button>
            <FloorMenu floors={floors} value={floor.n} onPick={onFloor} prefix="Seen from" label="Floors to see the view from" />
            <button onClick={() => onFloor(floors[i - 1])} disabled={i <= 0} aria-label="The floor below" title="The floor below" className={`${ROUND} [@media(max-height:32rem)]:hidden`}>
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </div>
        )}
        <button ref={closer} onClick={onClose} aria-label="Close the view" title="Close the view" className={`${ROUND} ml-1`}>
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      {/* what the view is, on the left; the home's drawing, if it has it, on the right */}
      <div className="pointer-events-none absolute inset-x-(--gutter) bottom-[calc(var(--chrome-bot)+var(--watermark-h)+0.75rem)] flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-[30rem] [text-shadow:0_1px_14px_rgb(0_0_0/0.5)]">
          <p data-view-in className="label text-[max(0.6rem,9px)] text-gold-lit">
            {tower.label} · {floorName(floor.n)} · {unit.type}
          </p>
          <h2 data-view-in className="display mt-2 text-[clamp(1.8rem,5vh,3.4rem)] font-light">
            The view from {unit.label}
          </h2>
          <p data-view-in className="mt-2 text-[clamp(0.78rem,1.6vh,0.95rem)] text-ivory/75">
            A drone photograph from {tower.label} at the height of the {floorName(view.id).toLowerCase()}, turned the way this home looks out.
          </p>
        </div>
        {plan && <PlanCard unit={unit} spot={spot} radar={radar} />}
      </div>
    </div>
  )
}

/**
 * Visual Selection's second step, as the Rustomjee app lays its floors out: the tower large on the
 * left, to hover and pick any floor from; the floor's plan large beside it, its six homes outlined. A
 * home opens its details in a panel (beside the plan on a wide screen, a sheet over it on a tall one),
 * its own plan can take the floor plan's place, and the view from it opens over the page and closes
 * back to it.
 */
export default function FloorPlan({ at }) {
  const root = useRef(null)
  const { go, shown } = useNav()
  const [hover, setHover] = useState(null)
  const [mode, setMode] = useState('floor')
  const [viewing, setViewing] = useState(false)
  useIntro(root)

  const { tower, floor, flat } = at
  const plan = FLOOR_PLANS.find((p) => p.id === tower.id)
  const lit = plan.flats.find((f) => f.id === hover)
  // the floors next to this one in the tower, as traced
  const index = tower.floors.indexOf(floor)
  const [below, above] = [tower.floors[index - 1], tower.floors[index + 1]]
  // the floor a home's view is compared with (&vs=34), kept as the floors and homes change, and
  // whether the comparison is open over the page (&views)
  const q = new URLSearchParams(shown.search)
  const vs = tower.floors.some((f) => f.n === Number(q.get('vs'))) ? Number(q.get('vs')) : null
  const comparing = Boolean(flat && vs !== null && q.has('views'))
  // a choice replaces the address, so a reload comes back to it
  const address = (n, home, against, open = false) => `?tower=${tower.id}&floor=${n}${home ? `&flat=${home.id}` : ''}${against ? `&vs=${against}` : ''}${open ? '&views' : ''}`
  const show = (n, home = flat) => go('residences', address(n, home, vs), { replace: true })
  const compare = (n) => go('residences', address(floor.n, flat, n, true), { replace: true })
  const endCompare = () => go('residences', address(floor.n, flat, vs), { replace: true })
  const toTowers = () => go('residences')

  // the panel keeps the home it showed while it slides away
  const [panelFlat, setPanelFlat] = useState(flat)
  if (flat && flat !== panelFlat) setPanelFlat(flat)
  // a home's own plan shows only while a home is picked
  const unit = flat && unitOf(flat)
  const showing = unit ? mode : 'floor'

  // Esc closes the panel before it would leave the page (the view or the comparison, open over it,
  // closes first)
  useEffect(() => {
    if (!flat || viewing || comparing) return
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      go('residences', `?tower=${tower.id}&floor=${floor.n}${vs ? `&vs=${vs}` : ''}`, {
        replace: true,
      })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [flat, viewing, comparing, tower.id, floor.n, vs, go])

  const [number, word] = floorName(floor.n).split(' ')

  return (
    <section ref={root} inert={comparing} className="screen bg-paper text-forest-900 [--panel-w:clamp(19rem,24vw,27rem)] [--tower-w:clamp(10rem,23vw,27rem)] sideways:[--panel-w:clamp(15rem,34vw,19rem)]">
      <Botanical kind="fern" seed={12} depth={14} className="bottom-(--chrome-bot) left-0 w-[12vw] text-forest-700/12" />

      <div className="safe pane h-full">
        {/* landscape (a phone on its side too): the tower down the left, the plan beside it; upright,
            the tower and its pills above the plan */}
        <div className="grid min-h-full grid-rows-[auto_auto_minmax(20rem,1fr)] gap-[2vh] landscape:h-full landscape:grid-cols-[var(--tower-w)_minmax(0,1fr)] landscape:grid-rows-[auto_minmax(0,1fr)] landscape:gap-x-[2vw]">
          {/* the two ways in, at the top, just under the sound switch (it brings itself in) */}
          <div className="w-[min(100%,22rem)] landscape:w-full">
            <ModeSwitch />
          </div>

          {/* the tower to pick floors from: large down the left of a wide screen; on a tall one, beside
              the tower pills */}
          <div className="flex min-h-0 gap-4 landscape:col-start-1 landscape:row-start-2">
            <div data-fade className="h-[clamp(11rem,28vh,21rem)] w-[clamp(7.5rem,30vw,13rem)] shrink-0 landscape:h-full landscape:w-full">
              <TowerPicker tower={tower} floor={floor} onPick={(n) => show(n)} onBack={toTowers} className="size-full" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-end gap-3 landscape:hidden">
              <p className="copy text-ink/70">Six homes on every floor, around a central lobby with six lifts.</p>
              <Segmented items={towerPills(tower.id)} value={tower.id} onChange={() => {}} size="sm" className="w-[min(100%,15rem)]" />
            </div>
          </div>

          {/* the plan, large; on a wide screen it draws back to make room for the panel, and its foot
              keeps the zoom buttons clear of the watermark */}
          <div className="relative mb-[calc(var(--watermark-h)+0.75rem)] min-h-0 landscape:col-start-2 landscape:row-span-2 landscape:row-start-1">
            <div
              data-fade
              className={`absolute inset-y-0 left-0 right-0 flex flex-col overflow-hidden rounded-[1.25rem] bg-white shadow-[0_40px_80px_-48px_rgb(20_52_41/0.55)] ring-1 ring-forest-900/10 transition-[right] duration-700 ease-[cubic-bezier(.16,1,.3,1)] ${flat ? 'landscape:right-[calc(var(--panel-w)+2vw)]' : ''}`}
            >
              <header className="relative z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-[clamp(1rem,1.8vw,1.75rem)] pt-[clamp(0.6rem,2vh,1.4rem)]">
                <div className="flex min-w-0 items-center gap-[clamp(0.75rem,1.2vw,1.25rem)]">
                  <div className="min-w-0">
                    <p className="label truncate text-[max(0.58rem,9px)] text-ink/55 [@media(max-height:32rem)]:hidden">
                      {tower.label} · {lit ? `Flat ${lit.id} · ${lit.type}` : unit ? `${unit.label} · ${unit.type}` : 'Tap a home for its details'}
                    </p>
                    <Swap id={floor.n}>
                      <h2 data-swap className="display mt-1 whitespace-nowrap text-[clamp(1.35rem,4.4vh,3.1rem)] text-forest-800">
                        {number} {word}
                      </h2>
                    </Swap>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Step up disabled={!above} onClick={() => show(above.n)} />
                    <Step disabled={!below} onClick={() => show(below.n)} />
                  </div>
                </div>
                {unit && <Segmented items={PLAN_MODES} value={showing} onChange={setMode} size="sm" className="w-[min(100%,15rem)] [@media(max-height:32rem)]:hidden" />}
              </header>

              <div className="relative mt-1 min-h-0 flex-1">
                <Swap id={showing === 'unit' ? unit.id : plan.id} className="absolute inset-0">
                  <div data-swap className="absolute inset-0">
                    {showing === 'unit' ? (
                      <ZoomPan key={unit.id} src={unit.plan} alt={`${unit.label}, ${unit.type}, floor plan`} aspect={unit.aspect} className="absolute inset-0" />
                    ) : (
                      <ZoomPan key={plan.id} src={plan.plan} alt={`${plan.label} typical floor plan`} aspect={plan.aspect} className="absolute inset-0">
                        {/* the homes, traced on the plan: brighter under the pointer, and each opens its details */}
                        <svg viewBox={plan.viewBox} className="absolute inset-0 size-full" role="group" aria-label={`Homes on the ${floorName(floor.n).toLowerCase()}`}>
                          {plan.flats.map((f) => {
                            const on = flat?.id === f.id
                            const pick = () => show(floor.n, on ? null : f)
                            return (
                              <polygon
                                key={f.id}
                                points={f.shape}
                                role="button"
                                tabIndex={0}
                                aria-pressed={on}
                                aria-label={`Flat ${f.id}, ${f.type}`}
                                onClick={pick}
                                onKeyDown={(e) => {
                                  if (e.key !== 'Enter' && e.key !== ' ') return
                                  e.preventDefault()
                                  pick()
                                }}
                                onPointerEnter={() => setHover(f.id)}
                                onPointerLeave={() => setHover(null)}
                                onFocus={() => setHover(f.id)}
                                onBlur={() => setHover(null)}
                                vectorEffect="non-scaling-stroke"
                                className={`cursor-pointer stroke-2 outline-none transition-[fill,stroke] duration-300 ${
                                  on
                                    ? 'fill-ember-deep/60 stroke-ember-deep'
                                    : 'fill-ember/20 stroke-ember/65 hover:fill-ember/50 hover:stroke-ember-deep focus-visible:fill-ember/50 focus-visible:stroke-ember-deep'
                                }`}
                              />
                            )
                          })}
                        </svg>
                      </ZoomPan>
                    )}
                  </div>
                </Swap>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* landscape: the towers as pills at the foot, centred under the tower's picture, beside the dock
          and as tall as it */}
      <div className="absolute bottom-(--dock-lift) left-(--gutter) z-10 hidden w-(--tower-w) justify-center landscape:flex">
        <div data-in>
          <Segmented
            items={towerPills(tower.id)}
            value={tower.id}
            onChange={() => {}}
            tone="dark"
            size="sm"
            className="h-[calc(var(--dock-item)+0.5rem+2px)] w-[clamp(9rem,14vw,16rem)] border border-ivory/10 bg-forest-950/80! shadow-[0_24px_60px_-24px_rgb(0_0_0/0.8)] backdrop-blur-xl"
          />
        </div>
      </div>

      {/* the home's panel: beside the plan on a landscape screen, a sheet above the dock on a tall one */}
      <div
        inert={!flat}
        className={`absolute inset-x-(--gutter) bottom-[calc(var(--chrome-bot)+var(--watermark-h)+0.75rem)] z-20 h-[min(44rem,64vh)] max-h-[calc(100%-var(--chrome-top)-var(--chrome-bot)-var(--watermark-h)-0.75rem)] transition-[translate,opacity] duration-700 ease-[cubic-bezier(.16,1,.3,1)] landscape:left-auto landscape:top-(--chrome-top) landscape:h-auto landscape:max-h-none landscape:w-(--panel-w) ${
          flat ? '' : 'pointer-events-none translate-y-8 opacity-0 landscape:translate-x-8 landscape:translate-y-0'
        }`}
      >
        {panelFlat && (
          <FlatPanel
            key={panelFlat.id}
            tower={tower}
            floor={floor}
            flat={panelFlat}
            mode={showing}
            vs={vs}
            onClose={() => show(floor.n, null)}
            onView={() => setViewing(true)}
            onMode={setMode}
            onCompare={compare}
          />
        )}
      </div>

      {/* its floor can be changed from the view itself (the plan behind follows) */}
      {viewing && flat && <HomeView tower={tower} floor={floor} flat={flat} plan floors={tower.floors.map((f) => f.n)} onFloor={(n) => show(n)} onClose={() => setViewing(false)} />}
      {comparing && <FloorViewsCard tower={tower} floor={floor} flat={flat} vs={vs} onPick={compare} onFloor={(n) => go('residences', address(n, flat, vs, true), { replace: true })} onClose={endCompare} />}
    </section>
  )
}
