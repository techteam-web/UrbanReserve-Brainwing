import { useEffect, useRef, useState } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { useIntro } from '../hooks/useIntro'
import { useNav } from '../app/nav'
import { decodeImages } from '../app/decode'
import { compareQuery, configOf, MOST_COMPARED, roomsLine, UNITS } from '../data/content'
import { ALL_TOWERS, AREA, areaOf, finder, homesOf, isJodi, sqft } from '../data/finder'
import KeyPlan from '../components/KeyPlan'
import { Mark, Pill } from '../components/Pill'
import Botanical from '../art/Botanical'
import { Icon } from '../components/ui'
import ModeSwitch from './ModeSwitch'
import PlanSheet from './PlanSheet'
import CompareSheet from './CompareSheet'

const where = (u) => (isJodi(u) ? `Flats ${u.flats.join(' + ')}, joined` : `Flat ${u.flats[0]} on every floor`)
const unitById = (id) => UNITS.find((u) => u.id === id)
const kindOf = (id) => configOf(unitById(id))
// Only homes of one kind are compared: the picks a comparison hands back keep to the first one's kind.
const sameKind = (ids) => (ids.length ? ids.filter((id) => kindOf(id) === kindOf(ids[0])) : ids)

// The homes picked to compare, each a chip that takes it out, and the way on once there are two.
function Tray({ picked, onRemove, onClear, onCompare }) {
  const units = picked.map(unitById)
  return (
    <div role="region" aria-label="Homes to compare" className="flex flex-wrap items-center justify-end gap-2">
      {units.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {units.map((u) => (
            <li key={u.id} className="flex items-center gap-0.5 rounded-full bg-white py-0.5 pl-3 pr-0.5 text-forest-900 ring-1 ring-forest-900/15">
              <span className="text-[max(0.7rem,10.5px)]">{u.label}</span>
              <button
                onClick={() => onRemove(u.id)}
                aria-label={`Take ${u.label} out of the comparison`}
                title="Take out"
                className="grid size-7 place-items-center rounded-full transition-colors duration-300 hover:bg-forest-900/10"
              >
                <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </li>
          ))}
          <li>
            <button onClick={onClear} className="h-full px-2 text-[max(0.68rem,10px)] text-ink/55 underline underline-offset-4 transition-colors hover:text-forest-900">
              Clear
            </button>
          </li>
        </ul>
      )}
      <Pill tone={picked.length >= 2 ? 'solid' : 'line'} onClick={onCompare} disabled={picked.length < 2} className="py-2.5">
        {picked.length >= 2 ? 'Compare now' : picked.length ? 'Pick one more' : 'Compare'} · {picked.length}/{MOST_COMPARED}
        {picked.length >= 2 && <span aria-hidden="true">→</span>}
      </Pill>
    </div>
  )
}

// A home as a plan card: the tick to compare it, its drawing (which opens it large) and what it is. A
// jodi is the only one of its kind, with nothing to set beside it (the team, Dec 2026): in place of the
// tick, the way to its view.
function HomeCard({ unit, picked, full, onPick, onOpen, onView }) {
  const label = picked ? `Take ${unit.label} out of the comparison` : full ? 'Three homes are picked: take one out first' : `Add ${unit.label} to compare`
  return (
    <article
      data-card
      className={`group relative flex flex-col overflow-hidden rounded-[1.1rem] bg-white ring-1 transition-[box-shadow] duration-300 ${picked ? 'ring-2 ring-ember' : 'ring-forest-900/10 hover:shadow-[0_26px_50px_-30px_rgb(20_52_41/0.55)] hover:ring-forest-900/25'}`}
    >
      {isJodi(unit) ? (
        <button
          onClick={onView}
          aria-label={`See the view from ${unit.label}`}
          title="See the view from this home"
          className="label absolute left-2.5 top-2.5 z-10 flex h-8 items-center gap-1.5 rounded-lg border border-ember bg-ember px-2.5 text-[max(0.52rem,8.5px)] tracking-[0.12em] text-white transition-transform duration-300 active:scale-95"
        >
          <Icon name="turn" className="size-3.5" />
          View
        </button>
      ) : (
        <button
          onClick={onPick}
          aria-pressed={picked}
          aria-label={label}
          title={label}
          disabled={full && !picked}
          className={`absolute left-2.5 top-2.5 z-10 grid size-8 place-items-center rounded-lg border transition-colors duration-300 enabled:active:scale-90 disabled:cursor-not-allowed disabled:opacity-35 ${
            picked ? 'border-ember bg-ember text-white' : 'border-forest-900/25 bg-white/95 text-transparent enabled:hover:border-forest-900 enabled:hover:text-forest-900/40'
          }`}
        >
          <Mark check className="size-4" />
        </button>
      )}

      <button
        onClick={onOpen}
        aria-label={`Open ${unit.label}'s plan`}
        className="relative block aspect-[4/3] w-full overflow-hidden bg-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ember [@media(max-height:32rem)]:aspect-[16/9]"
      >
        <img
          src={unit.plan}
          alt={`${unit.label}, ${configOf(unit).label}, floor plan`}
          loading="lazy"
          draggable="false"
          className="size-full object-contain p-[clamp(0.6rem,1.6vh,1.1rem)] transition-transform duration-500 group-hover:scale-[1.03]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid place-items-center bg-forest-950/0 opacity-0 transition-all duration-300 group-hover:bg-forest-950/15 group-hover:opacity-100"
        >
          <span className="grid size-10 place-items-center rounded-full bg-white text-forest-900 shadow-[0_10px_24px_-10px_rgb(0_0_0/0.5)]">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" />
              <path d="M20 20l-4.35-4.35M11 8.5v5M8.5 11h5" />
            </svg>
          </span>
        </span>
      </button>

      <div className="flex flex-1 items-end justify-between gap-3 border-t border-forest-900/10 px-[clamp(0.75rem,1.2vw,1.1rem)] py-[clamp(0.55rem,1.4vh,0.9rem)]">
        <div className="min-w-0">
          {/* a jodi goes by what it is, "6 BHK + study", as its name (the client, Dec 2026), not by its flats */}
          <p className="flex items-baseline gap-2">
            <span className="display truncate text-[clamp(1.05rem,2.4vh,1.45rem)] text-forest-900">{unit.flats.length > 1 ? configOf(unit).label : unit.label}</span>
            {unit.flats.length === 1 && <span className="label shrink-0 text-[max(0.52rem,8.5px)] tracking-[0.12em] text-ember-deep">{configOf(unit).label}</span>}
          </p>
          <p className="mt-0.5 truncate text-[max(0.7rem,10.5px)] text-ink/55">
            <span className="text-forest-900">
              {sqft(areaOf(unit))} {AREA.unit}
            </span>{' '}
            · {roomsLine(unit)}
          </p>
        </div>
        <KeyPlan lit={unit.flats} label={where(unit)} className="h-[clamp(1.8rem,4.4vh,2.6rem)] w-auto shrink-0 [@media(max-height:32rem)]:hidden" />
      </div>
    </article>
  )
}

/**
 * Unit Comparison's first step: every home as a plan card, nothing to filter (the client, Dec 2026). A
 * card's drawing opens it large; its tick puts it in the comparison, and from the first tick only the
 * homes of the same kind stay (a 3 BHK leaves the 3 BHKs to set beside it, a 2 BHK the 2 BHKs). Two or
 * three picked open the comparison over the finder.
 */
export default function UnitFinder() {
  const root = useRef(null)
  const grid = useRef(null)
  const { go } = useNav()
  const [picked, setPicked] = useState(() => sameKind(finder.picked))
  const [sheet, setSheet] = useState(null)
  const [comparing, setComparing] = useState(false)
  useIntro(root)

  const kind = picked.length ? kindOf(picked[0]) : null
  const results = kind ? UNITS.filter((u) => configOf(u) === kind) : UNITS
  const full = picked.length >= MOST_COMPARED
  const canPick = (id) => !kind || kindOf(id) === kind
  const pick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MOST_COMPARED && canPick(id) ? [...p, id] : p))
  const shown = results.map((u) => u.id).join()
  const first = kind && unitById(picked[0])

  // the plans are a tap away, and the homes picked stay for coming back
  useEffect(() => {
    decodeImages(UNITS.map((u) => u.plan))
  }, [])
  useEffect(() => {
    finder.picked = picked
  }, [picked])

  // a change of the homes shown settles the cards in again
  const firstRun = useRef(true)
  useGSAP(
    () => {
      if (firstRun.current) {
        firstRun.current = false
        return
      }
      if (reduced()) return
      gsap.fromTo(
        '[data-card]',
        { autoAlpha: 0, y: 14 },
        {
          autoAlpha: 1,
          y: 0,
          duration: 0.55,
          stagger: 0.035,
          ease: 'power3.out',
          overwrite: true,
        },
      )
    },
    { scope: grid, dependencies: [shown] },
  )

  return (
    <section ref={root} className="screen bg-paper text-forest-900">
      <Botanical kind="fern" seed={21} depth={14} className="bottom-(--chrome-bot) left-0 w-[10vw] text-forest-700/10" />

      <div className="safe pane h-full">
        <div className="flex min-h-full flex-col gap-[clamp(0.8rem,2vh,1.4rem)] landscape:h-full">
          {/* the two ways in, at the top, just under the sound switch (it brings itself in) */}
          <div className="w-[min(100%,22rem)]">
            <ModeSwitch />
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <header data-in className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                <p className="label flex items-center gap-2 text-[max(0.56rem,8.5px)] tracking-[0.18em] text-ember-deep short:hidden before:h-px before:w-4 before:bg-ember before:content-['']">
                  Search by unit · {ALL_TOWERS}
                </p>
                <h2 className="display mt-1 text-[clamp(1.7rem,4.6vh,3.1rem)] text-forest-800">{kind ? `${kind.label} residences` : `${results.length} residences`}</h2>
                <p aria-live="polite" className="mt-1 text-[max(0.74rem,11px)] text-ink/60">
                  {!kind
                    ? 'Tick a home to compare it: the others of its kind stay to pick from.'
                    : results.length === 1
                      ? `${first.label} is the only ${kind.label}: there is no other to set beside it.`
                      : full
                        ? `${picked.length} ${kind.label} homes picked: compare them now.`
                        : `The ${kind.label} homes to set beside ${first.label}: tick up to ${MOST_COMPARED - picked.length} more.`}
                </p>
              </div>
              <Tray picked={picked} onRemove={pick} onClear={() => setPicked([])} onCompare={() => setComparing(true)} />
            </header>

            <div ref={grid} className="paper-scrollbar mt-[1.8vh] min-h-0 flex-1 landscape:-mr-2 landscape:overflow-y-auto landscape:pr-2">
              <div className="grid grid-cols-1 gap-[clamp(0.7rem,1.2vw,1.1rem)] pb-[calc(var(--watermark-h)+0.75rem)] roomy:grid-cols-2 sideways:grid-cols-3 lg:grid-cols-4">
                {results.map((u) => (
                  <HomeCard key={u.id} unit={u} picked={picked.includes(u.id)} full={full} onPick={() => pick(u.id)} onOpen={() => setSheet(u)} onView={() => setSheet({ ...u, asking: true })} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {comparing && (
        <CompareSheet ids={picked} paused={!!sheet} onRemove={pick} onOpen={setSheet} onViews={() => go('residences', compareQuery(homesOf(picked), true))} onClose={() => setComparing(false)} />
      )}
      {sheet && (
        <PlanSheet
          key={sheet.id}
          unit={sheet}
          views
          asking={!!sheet.asking}
          picked={picked.includes(sheet.id)}
          canPick={!full && canPick(sheet.id)}
          onPick={isJodi(sheet) ? undefined : () => pick(sheet.id)}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  )
}
