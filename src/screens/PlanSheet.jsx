import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { configOf, floorName, ON_SALE, TOWERS } from '../data/content'
import { ALL_TOWERS, FLOOR_RANGE, HOME_FLOORS } from '../data/finder'
import { areasOf } from '../data/rooms'
import ZoomPan from '../components/ZoomPan'
import KeyPlan from '../components/KeyPlan'
import { Icon } from '../components/ui'
import { CloseButton, Mark, Pill } from '../components/Pill'
import { HomeView } from './FloorPlan'

const TOWER = TOWERS.find((t) => t.id === ON_SALE)
const FLOORS = Array.from({ length: FLOOR_RANGE.max - FLOOR_RANGE.min + 1 }, (_, i) => FLOOR_RANGE.max - i)
// (the lowest first, as the view's floor switch takes them)
const UP = [...FLOORS].reverse()

// Over each balcony and deck on the drawing, a point that opens the view from it: it asks the floor
// first (the team, Dec 2026: "click the deck, pick the floor, and see the view"). It takes a tap a
// little way round it too; on hover it deepens and rings rather than growing (an icon scaled inside the
// zoomed drawing shifted as it went, then snapped back).
function ViewSpots({ unit, onAsk }) {
  // (which balcony, for the view to mark it on the drawing)
  const spots = (areasOf(unit).balcony ?? []).map(([x, y, w, h]) => [x + w / 2, y + h / 2])
  return spots.map(([x, y], i) => (
    <button
      key={i}
      onClick={() => onAsk(i)}
      aria-label="See the view from here"
      title="See the view from here"
      className="group/spot absolute grid size-16 -translate-1/2 place-items-center rounded-full [scale:calc(1/var(--zs,1))]"
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <span aria-hidden="true" className="spot-pulse absolute left-1/2 top-1/2 size-11 -translate-1/2 rounded-full bg-ember/35" />
      <span className="relative grid size-8 place-items-center rounded-full border-2 border-white bg-ember text-white shadow-[0_8px_20px_-6px_rgb(120_45_10/0.6)] transition-[background-color,box-shadow] duration-300 group-hover/spot:bg-ember-deep group-hover/spot:shadow-[0_0_0_6px_rgb(236_102_38/0.3),0_8px_20px_-6px_rgb(120_45_10/0.6)]">
        <Icon name="turn" className="size-4" />
      </span>
    </button>
  ))
}

// Which floor the view is seen from: every floor of homes, the highest first, over the drawing
function FloorAsk({ onPick, onClose }) {
  return (
    <div role="dialog" aria-label="The floor to see the view from" className="absolute inset-0 z-20 grid place-items-center bg-forest-950/35 p-[clamp(0.5rem,2vh,1rem)] backdrop-blur-[2px]" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-full w-[min(100%,26rem)] overflow-y-auto rounded-[1.2rem] bg-paper p-[clamp(0.8rem,2.4vh,1.5rem)] shadow-[0_40px_90px_-30px_rgb(0_0_0/0.7)] ring-1 ring-forest-900/10 [scrollbar-width:none] [@media(max-height:32rem)]:w-[min(100%,34rem)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="label text-[max(0.56rem,8.5px)] tracking-[0.16em] text-ember-deep">The view from this home</p>
            <h4 className="display mt-1 text-[clamp(1.3rem,3vh,1.9rem)] text-forest-900">Which floor?</h4>
          </div>
          <CloseButton onClick={onClose} label="Not now" />
        </div>
        <div className="mt-[1.6vh] grid grid-cols-6 gap-1.5 [@media(max-height:32rem)]:mt-2 [@media(max-height:32rem)]:grid-cols-9">
          {FLOORS.map((n) => (
            <button
              key={n}
              onClick={() => onPick(n)}
              aria-label={floorName(n)}
              className="label grid h-9 place-items-center rounded-lg bg-forest-900/[0.05] text-[max(0.66rem,10px)] tracking-[0.04em] text-forest-900 transition-colors duration-200 hover:bg-ember hover:text-white active:scale-95"
            >
              {n}
            </button>
          ))}
        </div>
        <p className="mt-[1.4vh] text-[max(0.7rem,10.5px)] leading-snug text-ink/55">The views are from every fifth floor: each floor shows the nearest.</p>
      </div>
    </div>
  )
}

/**
 * A home's plan, large, over the screen it opens from: the drawing (it zooms with the wheel, a pinch or
 * its buttons), what the home is, where it sits on the floor and its rooms, and, from the finder, a way
 * to add it to the comparison or take it out (not a jodi's: there is no other to set beside it), and
 * the view from it: its balconies and decks, or the button, ask the floor and open the view from there. Esc, the × or a click outside closes it, Tab stays inside
 * it, and the focus goes back to what opened it.
 */
export default function PlanSheet({ unit, picked = false, canPick = true, onPick, onClose, views = false, asking = false }) {
  const root = useRef(null)
  const box = useRef(null)
  const closer = useRef(null)
  const title = useId()
  // with `views` (from the finder), its balconies and decks open the view from them, asking the floor
  // first; `asking` opens on that question
  const [ask, setAsk] = useState(asking)
  const [seen, setSeen] = useState(null)
  // the balcony the view was asked from (none from the button: the drawing marks the largest)
  const [spot, setSpot] = useState(undefined)
  const close = useEffectEvent(() => (seen ? setSeen(null) : ask ? setAsk(false) : onClose()))

  // opacity only (not autoAlpha), as a hidden close button couldn't take the focus as it opens
  useGSAP(
    () => {
      if (reduced()) return
      gsap.fromTo(root.current, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'sine.out' })
      gsap.fromTo(box.current, { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'power3.out' })
    },
    { scope: root },
  )

  useEffect(() => {
    const back = document.activeElement
    closer.current?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
        return
      }
      if (e.key !== 'Tab') return
      const stops = [...box.current.querySelectorAll('button:not(:disabled), [tabindex="0"]')]
      const [first, last] = [stops[0], stops.at(-1)]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      back?.focus?.()
    }
  }, [])

  const joined = unit.flats.length > 1
  return (
    <div ref={root} className="absolute inset-0 z-40 bg-forest-950/45 backdrop-blur-[3px]" onClick={onClose}>
      {/* between the chrome bars, and above the watermark */}
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-x-(--gutter) bottom-[calc(var(--chrome-bot)+var(--watermark-h)+0.5rem)] top-(--chrome-top) grid grid-rows-[minmax(12rem,1fr)_auto] overflow-hidden rounded-[1.4rem] bg-paper shadow-[0_50px_120px_-40px_rgb(0_0_0/0.65)] landscape:grid-cols-[minmax(0,1fr)_minmax(17rem,30%)] landscape:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,27%)]"
      >
        <div className="relative bg-white">
          <ZoomPan key={unit.id} src={unit.plan} alt={`${unit.label}, ${configOf(unit).label}, floor plan`} aspect={unit.aspect} className="absolute inset-0">
            {views && (
              <ViewSpots
                unit={unit}
                onAsk={(i) => {
                  setSpot(i)
                  setAsk(true)
                }}
              />
            )}
          </ZoomPan>
        </div>

        {/* on a tall screen the details sit below the drawing, and scroll if they must */}
        <div className="flex max-h-[48vh] min-h-0 flex-col overflow-y-auto border-forest-900/10 p-[clamp(1rem,2.4vh,1.75rem)] scrollbar-none portrait:border-t landscape:max-h-none landscape:border-l">
          <div className="flex shrink-0 items-start justify-between gap-3">
            <div>
              <p className="label text-[max(0.56rem,8.5px)] tracking-[0.16em] text-ink/55">
                Floors {HOME_FLOORS} · {ALL_TOWERS}
              </p>
              <h3 id={title} className="display mt-1.5 text-[clamp(1.7rem,4.2vh,2.8rem)] text-ember-deep">
                {unit.label}
              </h3>
              <p className="label mt-1 text-[max(0.6rem,9px)] text-forest-800">{configOf(unit).label}</p>
            </div>
            <CloseButton ref={closer} onClick={onClose} label="Close the plan" />
          </div>

          <div className="mt-[2vh] flex shrink-0 items-center gap-4">
            <KeyPlan lit={unit.flats} label={`${unit.label} on the floor`} className="h-[clamp(4.5rem,11vh,7rem)] w-auto shrink-0" />
            <p className="text-[clamp(0.78rem,1.5vh,0.92rem)] leading-snug text-ink/70">
              {joined ? `Flats ${unit.flats.join(' and ')}, joined into one home` : `Flat ${unit.flats[0]} on each typical floor`}
            </p>
          </div>

          {/* the jodis have more rooms than fit, and touch screens show no scrollbar */}
          <div tabIndex={0} role="region" aria-label="Room sizes" className="more-below paper-scrollbar mt-[2vh] min-h-24 flex-1 overflow-y-auto pr-2">
            <dl className="text-[clamp(0.8rem,1.55vh,0.94rem)]">
              {unit.rooms.map(([name, size]) => (
                <div key={name} className="flex justify-between gap-3 border-t border-forest-900/10 py-[0.6vh] first:border-t-0">
                  <dt className="text-ink/70">{name}</dt>
                  <dd className="whitespace-pre-line text-right">{size}</dd>
                </div>
              ))}
            </dl>
          </div>

          {views && (
            <Pill
              tone="solid"
              onClick={() => {
                setSpot(undefined)
                setAsk(true)
              }}
              className="mt-[2vh] w-full shrink-0"
            >
              <Icon name="turn" className="size-4" />
              View from this home
            </Pill>
          )}
          {onPick && (
            <Pill tone={picked ? 'on' : views ? 'line' : 'solid'} onClick={onPick} disabled={!picked && !canPick} aria-pressed={picked} className="mt-2 w-full shrink-0">
              <Mark check={picked} />
              {picked ? 'Added to compare' : canPick ? 'Add to compare' : 'Three already picked'}
            </Pill>
          )}
        </div>
        {views && ask && (
          <FloorAsk
            onPick={(n) => {
              setAsk(false)
              setSeen(n)
            }}
            onClose={() => setAsk(false)}
          />
        )}
      </div>
      {seen && (
        <div className="absolute inset-0 z-50" onClick={(e) => e.stopPropagation()}>
          <HomeView tower={TOWER} floor={{ n: seen }} unit={unit} plan radar spot={spot} floors={UP} onFloor={setSeen} onClose={() => setSeen(null)} />
        </div>
      )}
    </div>
  )
}
