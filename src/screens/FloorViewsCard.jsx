import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { COMPARE_LOOK, facingOf, floorName, unitOf, viewFloor } from '../data/content'
import { SCENES } from '../data/scenes'

const PanoramaViewer = lazy(() => import('../components/PanoramaViewer'))

// A floor to pick: a button with the floor, and a menu of every floor below it (above it, `up`). Here,
// each half's floor; over the view from a home, the floor it is seen from (`prefix` names which).
// `current` is a floor that can't be picked (the other half's).
export function FloorMenu({ floors, current, value, onPick, prefix = '', label = 'Floors', up = false, align = 'right', className = '' }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  useEffect(() => {
    if (!open) return
    const out = (e) => !root.current?.contains(e.target) && setOpen(false)
    const key = (e) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', out)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', out)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])
  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        className={`label flex h-11 items-center gap-2 rounded-full border px-4 text-[max(0.58rem,9px)] tracking-[0.16em] backdrop-blur-xl transition-colors duration-300 ${open ? 'border-gold bg-gold text-forest-950' : 'border-ivory/20 bg-forest-950/60 text-ivory hover:border-ivory/60'}`}
      >
        {prefix && <span className={`max-sm:hidden ${open ? 'text-forest-950/70' : 'text-ivory/60'}`}>{prefix}</span>}
        {floorName(value)}
        <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-2.5 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        role="group"
        aria-label={label}
        className={`absolute z-10 w-[17rem] rounded-2xl ${up ? 'bottom-full mb-2' : 'top-full mt-2'} ${align === 'left' ? 'left-0' : 'right-0'} ${up ? (align === 'left' ? 'origin-bottom-left' : 'origin-bottom-right') : align === 'left' ? 'origin-top-left' : 'origin-top-right'} max-h-[calc(50dvh-4rem)] overflow-y-auto overscroll-contain border border-ivory/10 bg-forest-950/95 p-3 [scrollbar-width:none] shadow-[0_30px_60px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl transition-[opacity,transform] duration-200 ${
          open ? 'scale-100 opacity-100' : 'pointer-events-none -translate-y-1 scale-[0.98] opacity-0'
        }`}
      >
        <p className="label mb-2 text-[max(0.52rem,8px)] tracking-[0.18em] text-ivory/50">Floor</p>
        <div className="grid grid-cols-6 gap-1.5">
          {[...floors].reverse().map((n) => {
            const here = n === current
            const on = n === value
            return (
              <button
                key={n}
                disabled={here}
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  onPick(n)
                  setOpen(false)
                }}
                aria-pressed={on}
                aria-label={here ? `${floorName(n)}, the other view's` : floorName(n)}
                title={here ? 'The other view' : undefined}
                className={`label grid h-8 place-items-center rounded-lg text-[max(0.6rem,9px)] tracking-[0.04em] transition-colors duration-200 disabled:cursor-default ${
                  on ? 'bg-gold text-forest-950' : here ? 'border border-ivory/30 text-ivory/40' : 'bg-ivory/[0.06] text-ivory hover:bg-ivory/20'
                }`}
              >
                {n}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/**
 * One home's view from two floors, the whole screen split between them (the team, Dec 2026: "full
 * screen, the 35th floor's view and the 17th's, divided in two"; no plan, the floor's is behind it),
 * one above the other: this floor's on top, the floor picked to compare with below. Either can be
 * changed from its floor by the line between them (`onFloor` the top one, `onPick` the lower); the
 * floor plan behind follows (both read the address). Esc or the × closes it.
 */
export default function FloorViewsCard({ tower, floor, flat, vs, onPick, onFloor, onClose }) {
  const root = useRef(null)
  const closer = useRef(null)
  const unit = unitOf(flat)
  const [look] = useState(() => ({ ...facingOf(flat), ...COMPARE_LOOK }))
  const close = useEffectEvent(() => onClose())

  useGSAP(
    () => {
      if (reduced()) return
      gsap.fromTo(root.current, { clipPath: 'inset(6% 6% 6% 6% round 1.5rem)', autoAlpha: 0 }, { clipPath: 'inset(0% 0% 0% 0% round 0rem)', autoAlpha: 1, duration: 0.9, ease: 'expo.out' })
      gsap.from('[data-split-in]', { y: 14, autoAlpha: 0, duration: 0.8, stagger: 0.06, delay: 0.3 })
    },
    { scope: root },
  )

  // Esc closes it (and only it); the focus starts on the × and goes back after
  useEffect(() => {
    const back = document.activeElement
    closer.current?.focus()
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      // (a floor menu, open, closes first)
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

  const views = [floor.n, vs].map((n) => ({ n, view: viewFloor(tower.id, n) }))
  const floors = tower.floors.map((f) => f.n)
  const round = 'grid size-11 shrink-0 place-items-center rounded-full border border-ivory/20 bg-forest-950/60 text-ivory backdrop-blur-xl transition-colors duration-300 hover:border-gold hover:bg-gold hover:text-forest-950 active:scale-95'

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`The view from ${unit.label} on the ${floorName(floor.n).toLowerCase()} and the ${floorName(vs).toLowerCase()}`}
      className="fixed inset-0 z-[90] flex flex-col bg-forest-950 text-ivory"
    >
      {views.map(({ n, view }, i) => (
        <figure key={i} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div role="img" aria-label={`The outlook from the ${floorName(n).toLowerCase()}`} className="absolute inset-0">
            <Suspense fallback={null}>
              <PanoramaViewer still scenes={SCENES} active={view.key} autorotate={false} facing={look} />
            </Suspense>
          </div>
          {/* (the line between the two) */}
          {i === 0 && <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-ivory/40" />}
        </figure>
      ))}

      {/* each half's floor, by the line between the two (the top one's just above it, the lower one's
          just below, so they read together), and either can be changed there (the client, Dec 2026):
          the top one's menu opens upward, the lower one's downward, each over its own half */}
      <div className="pointer-events-none absolute inset-x-(--gutter) top-1/2">
        <FloorMenu
          floors={floors}
          current={vs}
          value={floor.n}
          onPick={onFloor}
          up
          align="left"
          label="The top view's floor"
          className="pointer-events-auto absolute bottom-[clamp(0.6rem,1.6vh,1rem)] left-0"
        />
        <FloorMenu
          floors={floors}
          current={floor.n}
          value={vs}
          onPick={onPick}
          align="left"
          label="The lower view's floor"
          className="pointer-events-auto absolute left-0 top-[clamp(0.6rem,1.6vh,1rem)]"
        />
      </div>

      {/* over both, the way out */}
      <header data-split-in className="absolute inset-x-(--gutter) top-[calc((var(--chrome-top)-2.75rem)/2)] flex items-center justify-between gap-3">
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button ref={closer} onClick={onClose} aria-label="Close the comparison" title="Close" className={round}>
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </header>
    </div>,
    document.body,
  )
}
