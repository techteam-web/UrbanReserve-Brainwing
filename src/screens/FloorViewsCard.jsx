import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { COMPARE_LOOK, facingOf, floorName, unitOf, viewFloor } from '../data/content'
import { SCENES } from '../data/scenes'
import ViewRadar from '../components/ViewRadar'

const PanoramaViewer = lazy(() => import('../components/PanoramaViewer'))

// Each view's shape, width to height: a picture, not a long slab (the client, Dec 2026); a phone on
// its side, with room for little height, lets them a little wider
const SHORT = 520
const aspectFor = (H) => (H <= SHORT ? 2.4 : 1.9)
const headFor = (H) => (H <= SHORT ? 46 : 56)
const GAP = 12

/*
 * The card's place and size, and its two views', in pixels, for a screen W × H: as large as the
 * screen allows with each view kept to ASPECT, centred, leaving a margin round it (none full screen).
 * On a wide screen a side column beside the views holds the home's plan and the radar.
 */
function layout(W, H, full) {
  const m = full ? 0 : Math.round(Math.max(14, Math.min(W, H) * 0.035))
  const pad = Math.round(Math.min(24, Math.max(H <= SHORT ? 10 : 14, W * 0.014)))
  const side = W > H && H > SHORT ? Math.round(Math.min(290, Math.max(220, W * 0.17))) : 0
  const sideGap = side ? pad : 0
  const [ASPECT, HEAD] = [aspectFor(H), headFor(H)]
  let viewH = (H - 2 * m - 2 * pad - HEAD - 2 * GAP) / 2
  let viewW = viewH * ASPECT
  const room = W - 2 * m - 2 * pad - side - sideGap
  if (viewW > room) {
    viewW = room
    viewH = viewW / ASPECT
  }
  const inner = viewW + side + sideGap
  const width = full ? W : inner + 2 * pad
  const height = full ? H : 2 * viewH + 2 * GAP + HEAD + 2 * pad
  return { left: (W - width) / 2, top: (H - height) / 2, width, height, inner, viewW, viewH, side, sideGap, pad, head: HEAD, radius: full ? 0 : 22 }
}

// The floor picked to set against this one: a button with the floor, and a menu of every floor below it.
function FloorMenu({ floors, current, value, onPick }) {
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
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        className={`label flex h-10 items-center gap-2 rounded-full border px-4 text-[max(0.58rem,9px)] tracking-[0.16em] transition-colors duration-300 ${open ? 'border-gold bg-gold text-forest-950' : 'border-ivory/20 text-ivory hover:border-ivory/60'}`}
      >
        <span className={open ? 'text-forest-950/70' : 'text-ivory/60'}>Compare with</span>
        {floorName(value)}
        <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-2.5 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        role="group"
        aria-label="Floors to compare with"
        className={`absolute right-0 top-full z-10 mt-2 w-[17rem] origin-top-right rounded-2xl border border-ivory/10 bg-forest-950/95 p-3 shadow-[0_30px_60px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl transition-[opacity,transform] duration-200 ${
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
                aria-label={here ? `${floorName(n)}, this floor` : floorName(n)}
                title={here ? 'This floor' : undefined}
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
 * One home's view from two floors, one above the other, in a card over the floor plan: this floor's
 * on top, the floor picked to compare with below. The card can go full screen (the button beside the
 * ×), and the floor compared with can be changed from the menu in its head; the floor plan's picker
 * follows it (both read the address). Esc, the × or a click outside the card closes it.
 */
export default function FloorViewsCard({ tower, floor, flat, vs, onPick, onClose }) {
  const root = useRef(null)
  const card = useRef(null)
  const closer = useRef(null)
  const unit = unitOf(flat)
  // a phone on its side has no room for a card round the views: it opens full screen
  const [full, setFull] = useState(() => window.innerHeight <= SHORT)
  const [box, setBox] = useState(() => layout(window.innerWidth, window.innerHeight, full))
  const [look] = useState(() => ({ ...facingOf(flat), ...COMPARE_LOOK }))
  const close = useEffectEvent(() => onClose())

  useLayoutEffect(() => {
    const fit = () => setBox(layout(window.innerWidth, window.innerHeight, full))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [full])

  useGSAP(
    () => {
      if (reduced()) return
      gsap.fromTo('[data-backdrop]', { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'sine.out' })
      gsap.fromTo(card.current, { opacity: 0, y: 28, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: 0.8, ease: 'expo.out' })
    },
    { scope: root },
  )

  // Esc closes the card (and only the card); the focus starts on the × and goes back after
  useEffect(() => {
    const back = document.activeElement
    closer.current?.focus()
    const onKey = (e) => {
      if (e.key !== 'Escape') return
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

  const views = [
    { n: floor.n, tag: 'This floor' },
    { n: vs, tag: 'Compared with' },
  ].map((v) => ({ ...v, view: viewFloor(tower.id, v.n) }))
  const ease = 'duration-700 ease-[cubic-bezier(.16,1,.3,1)]'
  const round = 'grid size-10 shrink-0 place-items-center rounded-full border border-ivory/20 text-ivory transition-colors duration-300 hover:border-gold hover:bg-gold hover:text-forest-950 active:scale-95'

  return createPortal(
    <div ref={root} className="fixed inset-0 z-[90]">
      <div data-backdrop aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-forest-950/60 backdrop-blur-[3px]" />
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={`The view from ${unit.label} on the ${floorName(floor.n).toLowerCase()} and the ${floorName(vs).toLowerCase()}`}
        className={`absolute flex overflow-hidden bg-forest-950 text-ivory shadow-[0_50px_120px_-40px_rgb(0_0_0/0.8)] ring-1 ring-ivory/10 transition-[left,top,width,height,border-radius] ${ease}`}
        style={{ left: box.left, top: box.top, width: box.width, height: box.height, borderRadius: box.radius }}
      >
        {/* the content keeps its size and stays centred as the card grows full screen around it */}
        <div className={`m-auto flex shrink-0 flex-col transition-[width] ${ease}`} style={{ width: box.inner, padding: `${box.pad}px 0` }}>
          <header className="flex shrink-0 items-center justify-between gap-3 short:justify-end" style={{ height: box.head }}>
            <div className="min-w-0 short:hidden">
              <p className="label truncate text-[max(0.56rem,8.5px)] tracking-[0.18em] text-gold-lit">
                {tower.label} · {unit.label} · {unit.type}
              </p>
              <h2 className="display mt-1 truncate text-[clamp(1.2rem,3vh,1.9rem)] font-light">Views from two floors</h2>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <FloorMenu floors={tower.floors.map((f) => f.n)} current={floor.n} value={vs} onPick={onPick} />
              <button onClick={() => setFull((f) => !f)} aria-pressed={full} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'} className={round}>
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={full ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} />
                </svg>
              </button>
              <button ref={closer} onClick={onClose} aria-label="Close the comparison" title="Close" className={round}>
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </header>

          <div className="flex" style={{ marginTop: GAP, gap: box.sideGap }}>
            {/* (the views stand one above the other: this floor's, then the one compared with) */}
            <div className="flex shrink-0 flex-col" style={{ gap: GAP }}>
              {views.map(({ n, tag, view }, i) => (
                <figure key={i} className={`relative shrink-0 overflow-hidden rounded-[0.9rem] bg-forest-900 ring-1 ring-ivory/10 transition-[width,height] ${ease}`} style={{ width: box.viewW, height: box.viewH }}>
                  <div role="img" aria-label={`The outlook from the ${floorName(n).toLowerCase()}`} className="absolute inset-0">
                    <Suspense fallback={null}>
                      <PanoramaViewer still scenes={SCENES} active={view.key} autorotate={false} facing={look} />
                    </Suspense>
                  </div>
                  <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(110%_90%_at_0%_0%,rgb(9_26_20/0.6),transparent_55%)]" />
                  <figcaption className="pointer-events-none absolute left-[clamp(0.7rem,1.2vw,1.1rem)] top-[clamp(0.6rem,1.2vh,0.9rem)] [text-shadow:0_1px_12px_rgb(0_0_0/0.55)]">
                    <p className="label text-[max(0.52rem,8px)] tracking-[0.18em] text-gold-lit">{tag}</p>
                    <p className="display mt-0.5 text-[clamp(1.1rem,2.6vh,1.7rem)]">{floorName(n)}</p>
                    <p className="label mt-0.5 text-[max(0.5rem,8px)] tracking-[0.14em] text-ivory/70">
                      {view.height} m up{view.id !== n ? ` · seen from the ${floorName(view.id).toLowerCase()}` : ''}
                    </p>
                  </figcaption>
                  {!box.side && <ViewRadar unit={unit} className="pointer-events-none absolute bottom-2.5 right-2.5 size-[clamp(3rem,9vh,4.5rem)] drop-shadow-[0_10px_22px_rgb(0_0_0/0.45)] short:hidden" />}
                </figure>
              ))}
            </div>

            {box.side > 0 && (
              <aside className="flex shrink-0 flex-col gap-4" style={{ width: box.side }}>
                <figure className="overflow-hidden rounded-[0.9rem] bg-white p-2 ring-1 ring-ivory/10">
                  <img src={unit.plan} alt={`${unit.label} floor plan`} draggable="false" className="aspect-[4/3] w-full object-contain" />
                  <figcaption className="label border-t border-forest-900/10 pt-1.5 text-center text-[max(0.52rem,8px)] tracking-[0.14em] text-forest-900">
                    {unit.label} · {unit.type}
                  </figcaption>
                </figure>
                <figure className="flex items-center gap-3">
                  <ViewRadar unit={unit} className="size-[clamp(4.5rem,11vh,6.5rem)] shrink-0" />
                  <figcaption className="text-[max(0.7rem,10.5px)] leading-snug text-ivory/65">
                    <span className="label mb-1 block text-[max(0.52rem,8px)] tracking-[0.18em] text-gold-lit">Facing</span>
                    The way {unit.label} looks out across the floor.
                  </figcaption>
                </figure>
                <p className="mt-auto text-[max(0.68rem,10px)] leading-relaxed text-ivory/50">
                  Drone photographs from {tower.label}, taken every fifth floor: each floor is seen from the nearest. They show the home&apos;s outlook, not the exact view from inside it.
                </p>
              </aside>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
