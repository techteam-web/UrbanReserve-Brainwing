import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { COMPARE_LIFT_LOWER, COMPARE_LOOK, facingOf, floorName, unitOf, VIEW_LIFT, viewFloor } from '../data/content'
import { SCENES } from '../data/scenes'

const PanoramaViewer = lazy(() => import('../components/PanoramaViewer'))

// The line between the two views moves (`min`–`max` of the screen's height, the top view's share),
// opening at the middle (`home`); the arrow keys move it by `step`
const SPLIT = { min: 0.2, max: 0.8, home: 0.5, step: 0.05 }
const clampSplit = (v) => Math.min(SPLIT.max, Math.max(SPLIT.min, v))
// a floor's button (px), and the room kept from the screen's edge and the menu's own gap
const BUTTON = 44
const EDGE = 24
// The views are never resized as the line moves (a 360° view redraws, and blanks, at every change of
// size): each is drawn once at the most its half can take (SPLIT.max of the screen), centred in its
// half, which shows as much of it as the line leaves room for. Its field of view is set so that, at
// the opening half and half, it looks as a view fitted to its half did: the same scale, which is the
// closer of COMPARE_LOOK's (vertically) and the viewer's widest (horizontally), on the half's height.
const H_LIMIT = (120 * Math.PI) / 180
const V_LIMIT = (100 * Math.PI) / 180
function boxedLook(look, width, height) {
  const half = height * SPLIT.home
  const focal = Math.max(half / 2 / Math.tan(look.fov / 2), width / 2 / Math.tan(H_LIMIT / 2))
  const box = height * SPLIT.max
  return { ...look, fov: Math.min(V_LIMIT, 2 * Math.atan(box / 2 / focal)) }
}

// A floor to pick: a button with the floor, and a menu of every floor below it (above it, `up`). Here,
// each half's floor; over the view from a home, the floor it is seen from (`prefix` names which).
// `current` is a floor that can't be picked (the other half's). `room` (px), if given, is the height
// its menu may take, to stay on the screen.
export function FloorMenu({ floors, current, value, onPick, prefix = '', label = 'Floors', up = false, align = 'right', room = null, className = '' }) {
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
        {/* (pointing the way its menu opens: up for one that opens upward; turned over while open) */}
        <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-2.5 transition-transform duration-300 ${open !== up ? 'rotate-180' : ''}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        role="group"
        aria-label={label}
        style={room == null ? undefined : { maxHeight: `${Math.max(112, Math.round(room))}px` }}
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

  // The line between the two: dragged anywhere along it (a mouse, a finger or a pen), or moved with the
  // arrow keys once focused; a double-click on it, Enter, or the reset by its grip glides it back to the
  // middle. Each view takes its share of the screen, showing as much of its picture as that leaves room
  // for (see boxedLook): the pictures themselves never change size, so they stay drawn, and sharp, as it
  // moves.
  const [split, setSplit] = useState(SPLIT.home)
  const [dragging, setDragging] = useState(false)
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const height = size.h
  // (while the line moves, its place goes straight to the page, as --split on the dialog, rather than
  // through React: nothing re-renders until it comes to rest, when `split` takes it)
  const live = useRef(SPLIT.home)
  const drag = useRef(null)
  const glide = useRef(null)
  const frame = useRef(0)
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      glide.current?.kill()
      cancelAnimationFrame(frame.current)
    }
  }, [])
  const place = (v) => {
    live.current = v
    const el = root.current
    if (!el) return
    el.style.setProperty('--split', String(v))
    el.querySelector('[role=separator]')?.setAttribute('aria-valuenow', String(Math.round(v * 100)))
  }
  const settle = (v) => {
    place(v)
    setSplit(v)
  }
  const stopGlide = () => {
    glide.current?.kill()
    glide.current = null
  }
  const reset = () => {
    stopGlide()
    if (reduced()) return settle(SPLIT.home)
    const at = { v: live.current }
    glide.current = gsap.to(at, { v: SPLIT.home, duration: 0.7, ease: 'power3.inOut', onUpdate: () => place(at.v), onComplete: () => settle(SPLIT.home) })
  }
  const onDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    stopGlide()
    const box = root.current.getBoundingClientRect()
    // (held where it was caught, so the line doesn't jump to the pointer)
    drag.current = { id: e.pointerId, top: box.top, h: box.height, off: e.clientY - (box.top + live.current * box.height), y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    e.preventDefault()
  }
  const onMove = (e) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    d.y = e.clientY
    // (at most once a frame)
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const at = drag.current
      if (at) place(clampSplit((at.y - at.off - at.top) / at.h))
    })
  }
  const onUp = (e) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    settle(clampSplit((d.y - d.off - d.top) / d.h))
    setDragging(false)
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const onKey = (e) => {
    const by = { ArrowUp: -SPLIT.step, ArrowDown: SPLIT.step }[e.key]
    if (by) {
      e.preventDefault()
      stopGlide()
      settle(clampSplit(live.current + by))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      reset()
    }
  }
  // (the same object until the window changes: the viewers take it as a prop)
  const boxed = useMemo(() => boxedLook(look, size.w, size.h), [look, size.w, size.h])
  // (the lower view lifted less: COMPARE_LIFT_LOWER in place of VIEW_LIFT; a pitch over 0 looks lower)
  const lower = useMemo(() => ({ ...boxed, pitch: boxed.pitch + VIEW_LIFT - COMPARE_LIFT_LOWER }), [boxed])
  const viewBox = Math.round(size.h * SPLIT.max)
  const centred = Math.abs(split - SPLIT.home) < 0.002

  // Each floor's menu opens the way there's room for it: the top one upward, the lower one downward,
  // unless its view is too small, then over the other one; and it keeps to the room it has.
  const gap = Math.min(16, Math.max(9.6, height * 0.016))
  const line = split * height
  const topUp = line - gap - BUTTON - EDGE
  const topDown = height - (line - gap) - EDGE
  const lowDown = height - (line + gap + BUTTON) - EDGE
  const lowUp = line + gap - EDGE
  const topOpensUp = topUp >= 200 || topUp >= topDown
  const lowOpensDown = lowDown >= 200 || lowDown >= lowUp

  const views = [floor.n, vs].map((n) => ({ n, view: viewFloor(tower.id, n) }))
  const floors = tower.floors.map((f) => f.n)
  const round = 'grid size-11 shrink-0 place-items-center rounded-full border border-ivory/20 bg-forest-950/60 text-ivory backdrop-blur-xl transition-colors duration-300 hover:border-gold hover:bg-gold hover:text-forest-950 active:scale-95'

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`The view from ${unit.label} on the ${floorName(floor.n).toLowerCase()} and the ${floorName(vs).toLowerCase()}`}
      style={{ '--split': split }}
      className={`fixed inset-0 z-[90] flex flex-col bg-forest-950 text-ivory ${dragging ? 'cursor-row-resize select-none' : ''}`}
    >
      {views.map(({ n, view }, i) => (
        <figure key={i} className="relative min-h-0 min-w-0 shrink-0 overflow-hidden" style={{ height: i === 0 ? 'calc(var(--split) * 100%)' : 'calc((1 - var(--split)) * 100%)' }}>
          <div role="img" aria-label={`The outlook from the ${floorName(n).toLowerCase()}`} className="absolute inset-x-0 top-1/2 -translate-y-1/2" style={{ height: viewBox }}>
            <Suspense fallback={null}>
              <PanoramaViewer still scenes={SCENES} active={view.key} autorotate={false} facing={i === 0 ? boxed : lower} />
            </Suspense>
          </div>
        </figure>
      ))}

      {/* the line between the two, to drag: its whole width takes the pointer (a band either side of it,
          for a finger), its grip in the middle, the reset beside the grip */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="The line between the two views: drag it, or use the arrow keys, to give either more of the screen; Enter puts it back in the middle"
        aria-valuemin={SPLIT.min * 100}
        aria-valuemax={SPLIT.max * 100}
        aria-valuenow={Math.round(split * 100)}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onLostPointerCapture={onUp}
        onDoubleClick={reset}
        onKeyDown={onKey}
        style={{ top: 'calc(var(--split) * 100%)' }}
        className="group absolute inset-x-0 z-[2] h-10 -translate-y-1/2 cursor-row-resize touch-none select-none outline-none"
      >
        <span aria-hidden="true" className={`absolute inset-x-0 top-1/2 h-px -translate-y-1/2 transition-colors duration-300 ${dragging ? 'bg-gold' : 'bg-ivory/40 group-hover:bg-ivory/70'}`} />
        <span
          aria-hidden="true"
          className={`absolute left-1/2 top-1/2 grid h-8 w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border backdrop-blur-xl transition-colors duration-300 group-focus-visible:ring-2 group-focus-visible:ring-gold-lit/70 ${
            dragging ? 'border-gold bg-gold text-forest-950' : 'border-ivory/30 bg-forest-950/70 text-ivory group-hover:border-ivory/70'
          }`}
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 9.5 12 5.5l4 4M8 14.5l4 4 4-4" />
          </svg>
        </span>
      </div>
      {/* (beside the grip, but not part of the line's drag) */}
      <button
        onClick={reset}
        disabled={centred && !dragging}
        aria-label="Put the line back in the middle"
        title="Back to the middle"
        style={{ top: 'calc(var(--split) * 100%)' }}
        className="absolute left-[calc(50%+2.25rem)] z-[3] grid size-8 -translate-y-1/2 place-items-center rounded-full border border-ivory/30 bg-forest-950/70 text-ivory backdrop-blur-xl transition-[color,background-color,border-color,opacity] duration-300 hover:border-gold hover:bg-gold hover:text-forest-950 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" />
        </svg>
      </button>

      {/* each half's floor by the line between the two, inside its own half (the top one's just above
          the line, the lower one's just below), following the line as it moves, so both are a short reach
          apart and either can be changed there (the client, Dec 2026). (Each in a box of its own: the
          menu's root is relative, so it can't be placed itself; the box with its menu open comes to the
          front, over the other floor and the line's grip.) */}
      <div className="absolute left-(--gutter) z-[3] has-[[aria-expanded=true]]:z-[5]" style={{ bottom: `calc((1 - var(--split)) * 100% + ${gap}px)` }}>
        <FloorMenu floors={floors} current={vs} value={floor.n} onPick={onFloor} up={topOpensUp} room={topOpensUp ? topUp : topDown} align="left" label="The top view's floor" />
      </div>
      <div className="absolute left-(--gutter) z-[3] has-[[aria-expanded=true]]:z-[5]" style={{ top: `calc(var(--split) * 100% + ${gap}px)` }}>
        <FloorMenu floors={floors} current={floor.n} value={vs} onPick={onPick} up={!lowOpensDown} room={lowOpensDown ? lowDown : lowUp} align="left" label="The lower view's floor" />
      </div>

      {/* over both, the way out */}
      <header data-split-in className="absolute inset-x-(--gutter) top-[calc((var(--chrome-top)-2.75rem)/2)] z-[4] flex items-center justify-between gap-3 pointer-events-none">
        <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-2">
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
