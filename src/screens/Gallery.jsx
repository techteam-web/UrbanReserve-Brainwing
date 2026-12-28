import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Observer } from 'gsap/Observer'
import { CustomEase } from 'gsap/CustomEase'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { useIntro, playIn } from '../hooks/useIntro'
import { useNav } from '../app/nav'
import { decodeImages } from '../app/decode'
import { AMENITY_LEVELS, GALLERY, galleryShot, SITE_PLAN } from '../data/content'
import { Segmented } from '../components/ui'

gsap.registerPlugin(Observer)
// the Rivali app's slide ease: quick off the mark, a long soft landing
CustomEase.create('hop', 'M0,0 C0.083,0.294 0.117,0.767 0.413,0.908 0.606,1 0.752,1 1,1')

/*
 * The Gallery, beside Amenities, as the Rivali Park app shows its clubs: a tab for each set of renders,
 * each opening straight onto its renders, one to the screen, wiping up from one to the next, and the
 * Site Plan, the levels' plans, a point on each place there is a render of; a point opens that render.
 * Each view is its own address, so Back, a reload and the dock's tab return to it:
 *   /gallery                    the first tab, on its first render
 *   /gallery?tab=indoor&see=3   a tab's renders, on the fourth
 *   /gallery?level=edeck        the Site Plan, on a level
 * The dock goes out of the way on this page (see Dock).
 */
const LEVELS = AMENITY_LEVELS.filter((l) => l.plan)
const PLAN = { id: 'plan', label: SITE_PLAN.title }
const TABS = [...GALLERY, PLAN]
// the Site Plan opens on a level with points to tap
const FIRST_LEVEL = LEVELS.find((l) => l.spots.length) ?? LEVELS[0]

function read(search) {
  const q = new URLSearchParams(search)
  const level = LEVELS.find((l) => l.id === q.get('level')) ?? null
  if (level) return { tab: PLAN, level, see: 0 }
  const tab = GALLERY.find((t) => t.id === q.get('tab')) ?? GALLERY[0]
  const n = Number(q.get('see'))
  return { tab, level: null, see: Number.isInteger(n) && tab.photos[n] ? n : 0 }
}
const address = (tab, n = 0) => (tab === GALLERY[0] && !n ? '' : `?tab=${tab.id}${n ? `&see=${n}` : ''}`)

// A picture fitting inside its frame in its own shape, so points set in % of the picture stay on
// their spots at any size. Its frame must be a size container.
function Stage({ aspect, className = '', children }) {
  return (
    <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${className}`} style={{ width: `min(100cqw, 100cqh * ${aspect})`, aspectRatio: aspect }}>
      {children}
    </div>
  )
}

const Plus = () => (
  <svg viewBox="0 0 12 12" className="size-[55%]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M6 2.5v7M2.5 6h7" />
  </svg>
)

// An orange point breathing softly: a soft ring swells out of it and fades
function Dot({ className = '' }) {
  return (
    <span className={`relative grid place-items-center ${className}`}>
      <span className="spot-pulse absolute inset-0 rounded-full bg-ember/45" />
      <span className="relative grid size-[62%] place-items-center rounded-full bg-ember text-ivory shadow-[0_2px_8px_rgb(13_35_29/0.45)] ring-2 ring-ivory transition-transform duration-300 group-hover:scale-110 group-focus-visible:scale-110">
        <Plus />
      </span>
    </span>
  )
}

/* ---------- the tabs ---------- */

// The tabs, in a glass pill: beside the sound switch, short of the logo in the middle, on a screen
// held sideways; on one held upright, a row of their own under the top bar (--tabs is its room). Where
// they don't fit, they scroll sideways, keeping the tab on show in sight. Short names below a wide screen.
function Tabs({ value, onPick }) {
  const ref = useRef(null)
  useEffect(() => {
    const row = ref.current
    const on = row?.querySelector('[aria-selected="true"]')
    if (!on) return
    // (by hand: scrollIntoView would move the page's own boxes too)
    const left = on.offsetLeft - 4
    const right = on.offsetLeft + on.offsetWidth + 4 - row.clientWidth
    if (row.scrollLeft > left) row.scrollLeft = left
    else if (row.scrollLeft < right) row.scrollLeft = right
  }, [value])
  return (
    <div data-in className="absolute inset-x-(--gutter) top-[calc(var(--chrome-top)-0.25rem)] z-[5] flex landscape:left-[calc(var(--gutter)+3.25rem)] landscape:right-[calc(50%+2rem)] landscape:top-[calc((var(--chrome-top)-2.5rem)/2)]">
      <div
        ref={ref}
        role="tablist"
        aria-label="Gallery"
        className="flex max-w-full overflow-x-auto rounded-full border border-ivory/15 bg-forest-950/60 p-1 shadow-[0_12px_30px_-12px_rgb(0_0_0/0.6)] backdrop-blur-xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map((t) => {
          const on = t.id === value
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              onClick={() => !on && onPick(t)}
              className={`label h-8 shrink-0 whitespace-nowrap rounded-full px-3.5 text-[max(0.6rem,9px)] tracking-[0.16em] transition-colors duration-300 active:scale-95 sm:px-4 ${on ? 'bg-gold text-forest-950' : 'text-ivory/70 hover:text-ivory'}`}
            >
              <span className="2xl:hidden">{t.short ?? t.label}</span>
              <span className="max-2xl:hidden">{t.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ---------- the renders ---------- */

const Arrow = ({ flip = false }) => (
  <svg viewBox="0 0 24 24" className={`size-4 ${flip ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
)
const two = (n) => String(n).padStart(2, '0')
const ROUND = 'grid size-11 place-items-center rounded-full border border-ivory/30 bg-forest-950/40 backdrop-blur-md transition-colors duration-300 hover:border-ivory/70 active:scale-95'

// A render shown entire sits in the middle of the screen, as much room above it as below (object-fit
// keeps to the padding), clear of the tabs: the homes' cut-aways always, an upright render only on a
// screen wider than tall (on a phone held upright it fills the screen). Its name and the counter sit
// in the corners either side of it.
const FIT = {
  whole: 'object-contain px-(--gutter) py-[calc(var(--chrome-top)+var(--tabs)+0.75rem)]',
  tall: 'object-cover wide:object-contain wide:px-(--gutter) wide:py-[calc(var(--chrome-top)+var(--tabs)+0.75rem)]',
}

// The slides whose pictures are fetched: the one on show and those either side (one back, two on),
// and any already seen, which stay. Not every picture at once (the page used to fetch them all, some
// 14 MB, on arriving, which a TV's link and memory paid for).
const around = (seen, n, count) => new Set([...seen, ...[-1, 0, 1, 2].map((d) => (n + d + count) % count)])

function Slides({ tab, start, onShow }) {
  const ref = useRef(null)
  const cur = useRef(start)
  const busy = useRef(false)
  const [idx, setIdx] = useState(start)
  // the name on show, which trades over halfway through a turn (the counter moves at once)
  const [shown, setShown] = useState(start)
  const photos = tab.photos
  const [near, setNear] = useState(() => around([], start, photos.length))
  const nav = useRef({ next: () => {}, prev: () => {} })

  useGSAP(
    (context, contextSafe) => {
      const slides = gsap.utils.toArray('[data-slide]')
      slides.forEach((s, i) => gsap.set(s, { autoAlpha: i === cur.current ? 1 : 0, zIndex: i === cur.current ? 1 : 0 }))
      const pic = (s) => s.querySelector('[data-pic]')

      const go = contextSafe((n, dir) => {
        if (busy.current || n === cur.current) return
        const from = slides[cur.current]
        const to = slides[n]
        cur.current = n
        setIdx(n)
        setNear((seen) => around(seen, n, photos.length))
        onShow(n)
        if (reduced()) {
          gsap.set(from, { autoAlpha: 0, zIndex: 0 })
          gsap.set(to, { autoAlpha: 1, zIndex: 1 })
          setShown(n)
          return
        }
        busy.current = true
        const full = 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)'
        const foot = 'polygon(0% 100%, 100% 100%, 100% 100%, 0% 100%)'
        const tl = gsap.timeline({
          defaults: { duration: 1.5, ease: 'hop' },
          onComplete: () => {
            gsap.set(from, { autoAlpha: 0, zIndex: 0, clearProps: 'clipPath' })
            gsap.set(to, { zIndex: 1, clearProps: 'clipPath' })
            gsap.set([pic(from), pic(to)], { yPercent: 0 })
            busy.current = false
          },
        })
        if (dir > 0) {
          // the next one rises over this one from the foot of the screen
          gsap.set(to, { autoAlpha: 1, zIndex: 2, clipPath: foot })
          gsap.set(from, { zIndex: 1 })
          tl.fromTo(pic(to), { yPercent: 30 }, { yPercent: 0 }, 0)
            .to(pic(from), { yPercent: -30 }, 0)
            .to(to, { clipPath: full }, 0)
        } else {
          // the one before is uncovered as this one sinks away to the foot
          gsap.set(to, { autoAlpha: 1, zIndex: 1 })
          gsap.set(from, { zIndex: 2, clipPath: full })
          tl.fromTo(pic(to), { yPercent: -30 }, { yPercent: 0 }, 0)
            .to(pic(from), { yPercent: 30 }, 0)
            .to(from, { clipPath: foot }, 0)
        }
        // The name trades places as the picture turns over: the old one slides away through its line's
        // mask the way the pictures go, the new one is set and slides in after it (it used to change
        // first, so the new name went out and came back in: a blink)
        tl.to('[data-name]', { yPercent: -dir * 105, duration: 0.5, ease: 'power2.in', stagger: 0.04 }, 0.05)
          // (set once both lines are out of sight, and at once, before the new one comes in)
          .call(() => flushSync(() => setShown(n)), null, 0.62)
          .fromTo('[data-name]', { yPercent: dir * 105 }, { yPercent: 0, duration: 0.85, ease: 'power3.out', stagger: 0.06, immediateRender: false }, 0.64)
      })
      const next = () => go((cur.current + 1) % photos.length, 1)
      const prev = () => go((cur.current - 1 + photos.length) % photos.length, -1)
      nav.current = { next, prev }

      // a turn of the wheel, a swipe or the arrow keys move on, one picture at a time
      let wheelAt = 0
      const el = ref.current
      const onWheel = (e) => {
        const now = performance.now()
        if (Math.abs(e.deltaY) < 8 || now - wheelAt < 900) return
        wheelAt = now
        if (e.deltaY > 0) next()
        else prev()
      }
      el.addEventListener('wheel', onWheel, { passive: true })
      Observer.create({ target: el, type: 'touch', tolerance: 40, onUp: next, onDown: prev, onLeft: next, onRight: prev })
      const onKey = (e) => {
        if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)) next()
        else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) prev()
      }
      window.addEventListener('keydown', onKey)
      return () => {
        window.removeEventListener('keydown', onKey)
        el.removeEventListener('wheel', onWheel)
      }
    },
    { scope: ref },
  )

  // the pictures either side of the one on show start on their way
  useEffect(() => {
    decodeImages([1, 2, -1].map((d) => photos[(idx + d + photos.length) % photos.length].image))
  }, [idx, photos])

  const named = photos[shown]
  return (
    <div ref={ref} className="absolute inset-0 overflow-hidden bg-forest-950 text-ivory">
      <div data-stage className="absolute inset-0">
        {photos.map((ph, i) => (
          <div key={ph.image} data-slide className="invisible absolute inset-0 overflow-hidden">
            <div data-pic className="absolute inset-0 will-change-transform">
              {ph.blur && near.has(i) && <img src={ph.blur} alt="" aria-hidden="true" decoding="async" className="absolute inset-0 size-full scale-110 object-cover blur-2xl brightness-[0.7]" />}
              <img src={near.has(i) ? ph.image : undefined} alt={ph.label} fetchPriority={i === start ? 'high' : 'low'} decoding="async" className={`absolute inset-0 size-full ${FIT[ph.fit] ?? 'object-cover'}`} />
            </div>
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-[max(42vh,15rem)] bg-linear-to-t from-forest-950/90 via-forest-950/45 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[3] h-[22vh] bg-linear-to-b from-forest-950/55 to-transparent" />

      {/* top right on a wide screen; beside the tab's name on others, where the tabs reach across */}
      <p data-in className="label absolute right-(--gutter) top-[calc(var(--chrome-top)/2)] z-[4] -translate-y-1/2 text-[max(0.55rem,8.5px)] tracking-[0.2em] text-ivory/70 max-xl:hidden">
        Artist’s impression
      </p>

      <div className="absolute inset-x-(--gutter) bottom-(--chrome-bot) z-[4] mb-[calc(var(--watermark-h)+0.5rem)] flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div data-in className="min-w-0">
          {/* each line in a mask of its own, for its name to slide through */}
          <div className="overflow-hidden">
            <p data-name className="label text-[max(0.58rem,9px)] tracking-[0.2em] text-ivory/65">
              {tab.label}
              <span className="xl:hidden">
                {' '}
                <span className="text-ivory/35">·</span> Artist’s impression
              </span>
            </p>
          </div>
          <div className="mt-[1vh] -mb-[0.16em] overflow-hidden pb-[0.16em]">
            <h2 data-name className="display text-[clamp(1.7rem,min(6vh,9vw),4.4rem)] font-normal leading-[1.02]">
              {named.label}
            </h2>
          </div>
        </div>
        <div data-in className="flex items-center gap-4">
          <p className="label tabular-nums text-[max(0.6rem,9px)] tracking-[0.2em]" aria-live="polite">
            {two(idx + 1)} <span className="text-ivory/45">/ {two(photos.length)}</span>
          </p>
          <span className="relative h-0.5 w-[clamp(4rem,9vw,8rem)] bg-ivory/20" aria-hidden="true">
            <span className="absolute inset-y-0 left-0 bg-ember transition-[width] duration-700" style={{ width: `${((idx + 1) / photos.length) * 100}%` }} />
          </span>
          <div className="flex gap-2">
            <button onClick={() => nav.current.prev()} aria-label="The one before" className={ROUND}>
              <Arrow flip />
            </button>
            <button onClick={() => nav.current.next()} aria-label="The next one" className={ROUND}>
              <Arrow />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------- the Site Plan ---------- */

// A place on the plan with a render to open; its name shows above it on hover or focus
function Spot({ spot, onOpen }) {
  const [x, y] = spot.at
  return (
    <button
      data-pop
      onClick={onOpen}
      style={{ left: `${x}%`, top: `${y}%` }}
      className="group absolute z-[1] size-[clamp(1.7rem,3.6vh,2.4rem)] -translate-x-1/2 -translate-y-1/2 outline-none"
      aria-label={`See the ${spot.label.toLowerCase()}`}
    >
      <Dot className="size-full" />
      <span className={`label pointer-events-none absolute bottom-full mb-1.5 -translate-y-1 ${x > 72 ? 'right-0' : x < 28 ? 'left-0' : 'left-1/2 -translate-x-1/2'} whitespace-nowrap rounded-full bg-forest-950/85 px-2.5 py-1 text-[max(0.58rem,9px)] text-ivory opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 roomy:pointer-coarse:translate-y-0 roomy:pointer-coarse:opacity-100 lg:pointer-coarse:translate-y-0 lg:pointer-coarse:opacity-100`}>
        {spot.label}
      </span>
    </button>
  )
}

function Plans({ level, onLevel, onSee }) {
  return (
    <div className="absolute inset-0 overflow-hidden bg-paper text-forest-900">
      {/* the level switch and heading along the top, or down the left on a short screen (a phone on its side) */}
      <div className="absolute inset-x-(--gutter) top-[calc(var(--chrome-top)+var(--tabs))] flex flex-wrap items-center gap-x-6 gap-y-2 [@media(max-height:32rem)]:right-auto [@media(max-height:32rem)]:top-[calc(var(--chrome-top)+0.25rem)] [@media(max-height:32rem)]:w-[11rem] [@media(max-height:32rem)]:flex-col [@media(max-height:32rem)]:items-start [@media(max-height:32rem)]:gap-y-3">
        <div data-in className="w-[13rem] max-w-full">
          <Segmented items={LEVELS.map((l) => ({ id: l.id, label: l.label, short: l.label.replace(/ Level$/, '') }))} value={level.id} onChange={(id) => onLevel(LEVELS.find((l) => l.id === id))} size="sm" />
        </div>
        <p data-in className="flex items-baseline gap-3 [@media(max-height:32rem)]:flex-col [@media(max-height:32rem)]:gap-1">
          <span className="display text-[clamp(1.4rem,3.8vh,2.6rem)] text-forest-800">{level.heading}</span>
          {level.spots.length > 0 && <span className="label text-[max(0.55rem,8.5px)] tracking-[0.2em] text-ink/55 max-md:hidden">Tap a point to see it</span>}
        </p>
      </div>
      {/* the plan as large as the space under the heading allows */}
      <div className="absolute inset-x-(--gutter) top-[calc(var(--chrome-top)+var(--tabs)+clamp(3.4rem,8vh,4.75rem))] bottom-[calc(var(--chrome-bot)+0.5rem)] @container-size max-sm:top-[calc(var(--chrome-top)+var(--tabs)+6.5rem)] [@media(max-height:32rem)]:bottom-[calc(var(--dock-band)+0.25rem)] [@media(max-height:32rem)]:left-[calc(var(--gutter)+12rem)] [@media(max-height:32rem)]:top-[calc(var(--chrome-top)-0.4rem)]">
        <div data-stage className="absolute inset-0">
          {/* the plan as the brochure prints it, on a card of its own */}
          <Stage aspect={level.aspect} className="rounded-[1.1rem] bg-white shadow-[0_40px_80px_-46px_rgb(20_52_41/0.6)] ring-1 ring-forest-900/10">
            <img src={level.plan} alt={`${level.label} plan`} className="absolute inset-0 size-full rounded-[1.1rem]" />
            {level.spots.map((spot) => (
              <Spot key={spot.shot} spot={spot} onOpen={() => onSee(spot.shot)} />
            ))}
          </Stage>
        </div>
      </div>
    </div>
  )
}

/* ---------- the page ---------- */

// A view's entrance: the picture comes into focus and its points pop up
function enter(el, tl, at = 0) {
  if (!el || reduced()) return
  const stage = el.querySelector('[data-stage]')
  if (stage) tl.fromTo(stage, { autoAlpha: 0, scale: 1.03, filter: 'blur(8px)' }, { autoAlpha: 1, scale: 1, filter: 'blur(0px)', duration: 1.3, ease: 'power2.out', clearProps: 'filter,transform' }, at)
  const pops = el.querySelectorAll('[data-pop]')
  if (pops.length) tl.fromTo(pops, { scale: 0.55, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.6, ease: 'power3.out', stagger: 0.06, clearProps: 'transform' }, at + 0.55)
}

export default function Gallery() {
  const root = useRef(null)
  const step = useRef(null)
  const leaving = useRef(false)
  const { shown, go } = useNav()
  const { tab, level, see } = read(shown.search)
  // the level the Site Plan was last on, for coming back to it
  const lastLevel = useRef(level ?? FIRST_LEVEL)
  useEffect(() => {
    if (level) lastLevel.current = level
  }, [level])
  const key = level ? PLAN.id : tab.id
  // the view whose entrance last played: the first is the page's own (useIntro); a later one plays
  // its own as the view changes. (Kept by view, not as a once-only flag: React runs effects twice in
  // development, and a flag spent on the first run let the second play the entrance over the page's.)
  const played = useRef(key)

  useIntro(root, (tl) => enter(step.current, tl))

  // a later view plays its own entrance (the first one's is the page's, above: see `played`)
  useGSAP(
    () => {
      if (played.current === key) return
      played.current = key
      leaving.current = false
      const tl = gsap.timeline()
      enter(step.current, tl)
      tl.add(playIn(step.current), 0.2)
    },
    { scope: root, dependencies: [key] },
  )

  // leaving a view: it blurs away, then the address moves on
  const leaveTo = useCallback(
    (search) => {
      if (leaving.current) return
      if (reduced() || !step.current) return go('gallery', search)
      leaving.current = true
      gsap.to(step.current, {
        autoAlpha: 0,
        scale: 1.04,
        filter: 'blur(8px)',
        duration: 0.6,
        ease: 'power2.inOut',
        // the next view is a new element (keyed), so this one's styles go with it
        onComplete: () => go('gallery', search),
      })
    },
    [go],
  )
  const pick = (t) => leaveTo(t === PLAN ? `?level=${lastLevel.current.id}` : address(t))
  // a point on the Site Plan opens its render, in its tab
  const open = (id) => {
    const at = galleryShot(id)
    if (at) leaveTo(address(at.tab, at.n))
  }

  // once the page is in, every tab's first render and the plans start on their way
  useEffect(() => {
    const t = setTimeout(() => decodeImages([...GALLERY.map((g) => g.photos[0].image), ...LEVELS.map((l) => l.plan)]), 1800)
    return () => clearTimeout(t)
  }, [])

  return (
    <section ref={root} className="screen bg-forest-950 [--tabs:0rem] portrait:[--tabs:2.75rem]">
      <div key={key} ref={step} className="absolute inset-0">
        {level ? (
          <Plans level={level} onLevel={(l) => go('gallery', `?level=${l.id}`, { replace: true })} onSee={open} />
        ) : (
          <Slides tab={tab} start={see} onShow={(n) => go('gallery', address(tab, n), { replace: true })} />
        )}
      </div>
      <Tabs value={key} onPick={pick} />
    </section>
  )
}
