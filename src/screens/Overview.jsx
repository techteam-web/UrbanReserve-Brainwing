import { useRef, useState } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { useIntro } from '../hooks/useIntro'
import { useDeck } from '../hooks/useDeck'
import { OVERVIEW } from '../data/content'
import { Mark } from '../art/Brand'
import Botanical from '../art/Botanical'
import SunBirds from '../art/SunBirds'

function Breaker() {
  const b = OVERVIEW.breaker
  return (
    <div className="absolute inset-0 bg-paper text-forest-900">
      <div className="safe pane relative grid h-full items-center gap-[4vh] [align-content:safe_center] landscape:grid-cols-[1fr_1.05fr] landscape:gap-[4vw]">
        <div>
          <h2 className="display text-[clamp(2.6rem,min(9.5vh,7vw),7.5rem)] text-forest-800">
            {b.lines.map((l) => (
              <span key={l} data-in className="block">{l}</span>
            ))}
          </h2>
        </div>
        <div className="flex justify-center">
          <SunBirds className="w-[min(34vh,70vw)] landscape:w-[min(66vh,40vw)] [@media(max-height:32rem)]:w-[44vh]" />
        </div>
      </div>
    </div>
  )
}

function Welcome() {
  const w = OVERVIEW.welcome
  return (
    <div className="absolute inset-0 bg-forest-950 text-ivory">
      <img data-kb src={w.image} alt="" className="absolute inset-0 h-full w-full object-cover will-change-transform" />
      <div className="absolute inset-0 bg-linear-to-r from-forest-950/25 via-forest-950/40 to-forest-950/85" />
      <Botanical kind="monstera" seed={5} depth={-18} className="bottom-0 right-0 w-[15vw] -scale-x-100 text-gold/35" />
      <div className="safe pane relative grid h-full items-center gap-[5vw] [align-content:safe_center] lg:grid-cols-2">
        <div className="hidden justify-center lg:flex">
          <div data-in className="drift w-[min(52vh,28vw)] text-ivory/75" style={{ '--d': 10 }}>
            <Mark />
          </div>
        </div>
        <div>
          <h2 data-in className="display text-[clamp(2.6rem,8vh,6.5rem)] font-normal">{w.title}</h2>
          <p data-in className="display mt-[1vh] text-[clamp(1.05rem,2.8vh,2.1rem)] text-gold-lit">
            {w.sub.map((s) => (
              <span key={s} className="block">{s}</span>
            ))}
          </p>
          <p data-in className="display mt-[1vh] text-[clamp(2rem,6vh,4.8rem)] font-normal">{w.name}</p>
          {/* the figures in Jost Light, lining, large and thin (the serif's old-style figures dropped
              and rose about the line); each over a fine rule, its label beneath, legible. A phone on
              its side has them in one row */}
          <dl className="mt-[5vh] grid grid-cols-2 gap-x-[6vw] gap-y-[3.2vh] lg:w-max lg:grid-cols-3 lg:gap-x-[3.5vw] lg:gap-y-[4vh] [@media(max-height:32rem)]:mt-[2.5vh] [@media(max-height:32rem)]:grid-cols-5 [@media(max-height:32rem)]:gap-x-[2.5vw]">
            {w.stats.map((s) => (
              <div key={s.label} data-in className="min-w-[9.5rem] border-t border-ivory/25 pt-[1.6vh] [@media(max-height:32rem)]:min-w-0">
                <dt className="font-sans text-[clamp(2.4rem,7vh,4.6rem)] leading-none font-light tracking-[-0.01em] text-gold-lit [font-variant-numeric:lining-nums_proportional-nums] [text-shadow:0_1px_18px_rgb(0_0_0/0.25)] [@media(max-height:32rem)]:text-[2rem]">{s.value}</dt>
                <dd className="mt-[1.2vh] text-[clamp(0.72rem,1.55vh,0.92rem)] font-normal tracking-[0.2em] text-ivory/85 uppercase [@media(max-height:32rem)]:text-[0.62rem] [@media(max-height:32rem)]:tracking-[0.14em]">{s.label}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  )
}

// A message, laid out as Rustomjee's features give their chairman's: on a quiet paper ground, the
// portrait run off one edge of the screen, unframed, and beside it the message in its author's own
// words, set small and flush to the far side, signed beneath. Upright, the portrait comes first. The
// architect's has his portrait on the left; `flip` puts it on the right (the landscape architect's).
function Message({ m, flip = false }) {
  return (
    // the portrait keeps its own shape (`aspect`): as tall as the room between the bars allows, up to
    // 40% of the screen's width
    <div className="absolute inset-0 bg-paper text-forest-900 [--pw:min(40vw,calc((100dvh-var(--chrome-top)-var(--chrome-bot)-4vh)*var(--ar)))]" style={{ '--ar': m.aspect }}>
      <div aria-hidden="true" className={`absolute inset-0 ${flip ? 'bg-[radial-gradient(ellipse_at_20%_20%,rgb(255_255_255/0.7),transparent_55%),radial-gradient(ellipse_at_40%_95%,var(--color-paper-deep),transparent_60%)]' : 'bg-[radial-gradient(ellipse_at_80%_20%,rgb(255_255_255/0.7),transparent_55%),radial-gradient(ellipse_at_60%_95%,var(--color-paper-deep),transparent_60%)]'}`} />
      {/* landscape: off the edge, in the middle of the room between the bars */}
      <figure
        data-fade
        className={`absolute top-[calc((var(--chrome-top)+100%-var(--chrome-bot))/2)] hidden w-(--pw) -translate-y-1/2 landscape:block ${flip ? 'right-0' : 'left-0'}`}
        style={{ aspectRatio: m.aspect }}
      >
        <img src={m.image} alt={`${m.name}, ${m.role}`} className="size-full object-cover" />
      </figure>

      <div className={`safe pane relative flex h-full flex-col justify-center-safe [@media(max-height:32rem)]:pb-[calc(var(--chrome-bot)+var(--watermark-h)+0.5rem)] ${flip ? 'landscape:items-start landscape:pr-[calc(var(--pw)+clamp(2rem,5vw,6rem))]' : 'landscape:items-end landscape:pl-[calc(var(--pw)+clamp(2rem,5vw,6rem))]'}`}>
        {/* upright: first, in the flow, a band across the screen with the face in it */}
        <figure data-in className="-mx-(--gutter) mb-[4vh] h-[32vh] shrink-0 landscape:hidden">
          <img src={m.image} alt="" className="size-full object-cover object-[50%_25%]" />
        </figure>
        <div className={`max-w-[44rem] ${flip ? '' : 'landscape:text-right'}`}>
          <p data-in className="label text-[clamp(0.7rem,1.55vh,0.95rem)] tracking-[0.18em] text-gold-deep [@media(max-height:32rem)]:hidden">{m.eyebrow}</p>
          <div className="mt-[3vh] space-y-[2vh] text-[clamp(1rem,min(2.35vh,2.1vw),1.4rem)] leading-[1.65] font-normal text-pretty text-forest-900/90 [@media(max-height:32rem)]:mt-0 [@media(max-height:32rem)]:space-y-1.5 [@media(max-height:32rem)]:text-[0.8rem] [@media(max-height:32rem)]:leading-snug">
            {/* a phone on its side keeps the first two, so the signature stays in sight */}
            {m.message.map((t, i) => (
              <p key={t.slice(0, 24)} data-in className={i > 1 ? '[@media(max-height:32rem)]:hidden' : ''}>
                {t}
              </p>
            ))}
          </div>
          <div data-in className="mt-[5vh] [@media(max-height:32rem)]:mt-3">
            <p className="font-display text-[clamp(1.9rem,5vh,3.4rem)] italic leading-none text-forest-800">{m.name}</p>
            <p className="label mt-[1.4vh] text-[clamp(0.68rem,1.5vh,0.9rem)] tracking-[0.16em] text-forest-900/70">{m.role}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

const Architect = () => <Message m={OVERVIEW.architect} />
const LandscapeArchitect = () => <Message m={OVERVIEW.landscapeArchitect} flip />

// the strategic partners, a page each, as the architects have (the photograph's side alternating on)
const PartnerAjitesh = () => <Message m={OVERVIEW.partners[0]} />
const PartnerJitendra = () => <Message m={OVERVIEW.partners[1]} flip />

// The architect's vision over the towers he describes: the landscape elevation across the whole
// screen, a shade from the left (from the foot on a portrait screen), and on it his heading, his line
// and two short paragraphs, in ivory.
function Vision() {
  const v = OVERVIEW.vision
  return (
    <div className="absolute inset-0 bg-forest-950 text-ivory">
      <img data-kb src={v.image} alt="The two staggered towers of Urban Reserve over their forest" className="absolute inset-0 h-full w-full object-cover object-[64%_50%] will-change-transform" />
      <div className="absolute inset-0 bg-linear-to-t from-forest-950/90 via-forest-950/45 to-transparent landscape:bg-linear-to-r landscape:from-forest-950/90 landscape:via-forest-950/65 landscape:via-40% landscape:to-transparent landscape:to-72%" />
      <div className="safe pane relative grid h-full grid-cols-[minmax(0,1fr)] content-end-safe pb-(--chrome-bot) landscape:[align-content:safe_center] lg:pl-[8vw]">
        <div className="max-w-[42rem] landscape:max-w-[min(42rem,46vw)]">
          <p data-in className="label text-gold-lit [@media(max-height:32rem)]:hidden">{v.eyebrow}</p>
          <h2 data-in className="display mt-[1.4vh] text-[clamp(1.6rem,min(6vh,8.6vw),4.6rem)] font-normal leading-[1.02] [text-shadow:0_2px_30px_rgb(0_0_0/0.35)]">
            {v.title.map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </h2>
          <p data-in className="display mt-[1.6vh] text-[clamp(1.2rem,3.2vh,2.3rem)] text-balance text-gold-lit [@media(max-height:32rem)]:text-[1rem]">
            {v.line}
          </p>
          <div className="mt-[3vh] space-y-[1.6vh] text-[clamp(1rem,min(2.3vh,2.2vw),1.35rem)] leading-[1.6] font-normal text-pretty text-ivory/95 [@media(max-height:32rem)]:text-[0.8rem] [@media(max-height:32rem)]:leading-snug [text-shadow:0_1px_12px_rgb(0_0_0/0.35)] [@media(max-height:32rem)]:mt-2">
            {v.body.map((b, i) => (
              <p key={b.slice(0, 24)} data-in className={i ? '' : '[@media(max-height:32rem)]:hidden'}>
                {b}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Landscape() {
  const l = OVERVIEW.landscape
  return (
    <div className="absolute inset-0 bg-forest-700 text-ivory">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_72%_55%,#4d8070,transparent_60%),radial-gradient(ellipse_at_92%_100%,#173b30,transparent_50%)]" />
      <img src={l.texture} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40 mix-blend-soft-light" />
      <Botanical kind="star" seed={9} depth={12} className="bottom-0 right-[2%] w-[44%] text-forest-400/55" />
      <div className="safe pane relative grid h-full grid-cols-[minmax(0,1fr)] items-center gap-[4vh] [align-content:safe_center] landscape:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] landscape:gap-[4vw] lg:pl-[8vw]">
        <div className="max-w-[44rem]">
          <h2 data-in className="display text-[clamp(1.6rem,min(6vh,8.6vw),4.6rem)] font-normal leading-[1.02]">
            {l.title.map((t) => (
              <span key={t} className="block">{t}</span>
            ))}
          </h2>
          <p data-in className="display mt-[1.6vh] text-[clamp(1.2rem,3.2vh,2.3rem)] text-balance text-gold-lit [@media(max-height:32rem)]:text-[1rem]">{l.line}</p>
          <div className="mt-[3vh] space-y-[1.6vh] text-[clamp(1rem,min(2.3vh,2.2vw),1.35rem)] leading-[1.6] font-normal text-pretty text-ivory/95 [@media(max-height:32rem)]:text-[0.8rem] [@media(max-height:32rem)]:leading-snug [text-shadow:0_1px_12px_rgb(0_0_0/0.35)]">
            {/* (a phone on its side keeps the first) */}
            {l.body.map((b, i) => (
              <p key={b.slice(0, 24)} data-in className={i ? '[@media(max-height:32rem)]:hidden' : ''}>
                {b}
              </p>
            ))}
          </div>
        </div>
        <img data-in src={l.image} alt="A sapling held in open hands" className="h-[min(22vh,40vw)] w-auto justify-self-center landscape:h-[min(50vh,30vw)] [@media(max-height:32rem)]:hidden" />
      </div>
    </div>
  )
}

// The landscape brief, The Sculpted Forest: the forest deck render across the screen, and over its
// shaded side the words laid out as the landscape vision's are: a heading, the brief's line and two
// short paragraphs. The shade runs from the left (from the foot on a portrait screen).
function Forest() {
  const f = OVERVIEW.forest
  return (
    <div className="absolute inset-0 bg-forest-950 text-ivory">
      <img data-kb src={f.image} alt="A timber deck among the trees of the sculpted forest" className="absolute inset-0 h-full w-full object-cover will-change-transform" />
      <div className="absolute inset-0 bg-linear-to-t from-forest-950/95 via-forest-950/65 to-forest-950/10 landscape:bg-linear-to-r landscape:from-forest-950/90 landscape:via-forest-950/55 landscape:to-transparent" />
      <div className="safe pane relative grid h-full grid-cols-[minmax(0,1fr)] content-end-safe pb-(--chrome-bot) landscape:[align-content:safe_center] lg:pl-[8vw]">
        <div className="max-w-[44rem]">
          <h2 data-in className="display text-[clamp(1.6rem,min(6vh,8.6vw),4.6rem)] font-normal leading-[1.02]">
            {f.title.map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </h2>
          <p data-in className="display mt-[1.6vh] text-[clamp(1.2rem,3.2vh,2.3rem)] text-balance text-gold-lit [@media(max-height:32rem)]:text-[1rem]">
            {f.line}
          </p>
          <div className="mt-[3vh] space-y-[1.6vh] text-[clamp(1rem,min(2.3vh,2.2vw),1.35rem)] leading-[1.6] font-normal text-pretty text-ivory/95 [@media(max-height:32rem)]:text-[0.8rem] [@media(max-height:32rem)]:leading-snug [text-shadow:0_1px_12px_rgb(0_0_0/0.35)] [@media(max-height:32rem)]:mt-2">
            {f.body.map((b, i) => (
              <p key={b.slice(0, 24)} data-in className={i ? '' : '[@media(max-height:32rem)]:hidden'}>
                {b}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

// The towers by day or by evening across the whole screen, as the other full-screen pages are, the
// two cross-fading when the time of day is changed at the foot. No title over them (the client, Dec
// 2026): the picture speaks for itself. On a landscape screen the picture is held to its left side, so
// the towers stand right of the middle.
function Building() {
  const b = OVERVIEW.building
  const ref = useRef(null)
  const [view, setView] = useState(b.views[0].id)

  useGSAP(
    () => {
      gsap.utils.toArray('[data-view]').forEach((el) => {
        const on = el.dataset.view === view
        gsap.to(el, { autoAlpha: on ? 1 : 0, duration: reduced() ? 0 : 1.2, ease: 'power2.inOut', overwrite: true })
      })
    },
    { scope: ref, dependencies: [view] },
  )

  return (
    <div ref={ref} className="absolute inset-0 bg-forest-950 text-ivory">
      <div data-kb className="absolute inset-0 will-change-transform">
        {b.views.map((v) => (
          <img key={v.id} data-view={v.id} src={v.image} alt={`The two towers of Urban Reserve, ${v.label.toLowerCase()}`} className="invisible absolute inset-0 h-full w-full object-cover object-[47%_60%] landscape:object-[20%_60%]" />
        ))}
      </div>
            <div className="absolute inset-x-0 bottom-0 h-[24vh] bg-linear-to-t from-forest-950/55 to-transparent portrait:h-[40vh] portrait:from-forest-950/75" />
      {/* the time of day, at the foot, above the dock. The pill itself fades in, not a box round it:
          an ancestor part-way faded walls the blur off from the picture behind it, so the frosting
          only snapped in once the fade had finished */}
      <div className="absolute inset-x-0 bottom-[calc(var(--dock-band)+1rem)] flex justify-center max-sm:justify-start max-sm:px-(--gutter)">
        <div data-in role="group" aria-label="Time of day" className="flex gap-1 rounded-full border border-ivory/20 bg-forest-950/45 p-1 backdrop-blur-md">
          {b.views.map((v) => (
            <button
              key={v.id}
              onClick={() => setView(v.id)}
              aria-pressed={view === v.id}
              className={`label rounded-full px-5 py-2.5 transition-colors duration-500 ${view === v.id ? 'bg-gold text-forest-950' : 'text-ivory/80 hover:text-ivory'}`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// The arrival lobby: the render across the whole screen, a soft shade from the foot and its plant
// drawn faintly over it, and the heading low on the left in ivory.
function Lobby() {
  const l = OVERVIEW.lobby
  return (
    <div className="absolute inset-0 bg-forest-950 text-ivory">
      <img data-fade src={l.image} alt="The arrival lobby" className="absolute inset-0 h-full w-full object-cover object-[50%_45%]" />
      <div className="absolute inset-x-0 bottom-0 h-[38vh] bg-linear-to-t from-forest-950/80 via-forest-950/35 to-transparent" />
      <Botanical kind="star" seed={4} depth={14} className="bottom-0 left-[-4vw] w-[min(60vw,62vh)] text-ivory/15" />
      {/* the title low on the left, just above the dock (the client, Dec 2026), and smaller */}
      <h2 data-in className="display absolute bottom-[calc(var(--dock-band)+0.75rem)] left-(--gutter) max-w-[calc(100%-2*var(--gutter)-17rem)] max-sm:max-w-[calc(100%-2*var(--gutter)-7rem)] text-[clamp(1.6rem,min(4.6vh,7vw),3.2rem)] font-normal leading-[1.05] [text-shadow:0_2px_30px_rgb(0_0_0/0.45)] lg:left-[calc(var(--gutter)+2vw)]">
        {l.title.join(' ')}
      </h2>
    </div>
  )
}

// (`light`: a paper page, which takes the controls in ink rather than ivory)
const SLIDES = [
  { id: 'living', label: 'Living', C: Breaker, light: true },
  { id: 'welcome', label: 'Welcome', C: Welcome },
  // the people behind it, one after the other: the architect, the landscape architect, the partners
  { id: 'architect', label: 'Architect', C: Architect, light: true },
  { id: 'landscape-architect', label: 'Landscape architect', C: LandscapeArchitect, light: true },
  { id: 'partner-ajitesh', label: 'Ajitesh Vishwakarma', C: PartnerAjitesh, light: true },
  { id: 'partner-jitendra', label: 'Jitendra Vishwakarma', C: PartnerJitendra, light: true },
  { id: 'vision', label: 'Vision', C: Vision },
  { id: 'landscape', label: 'Landscape', C: Landscape },
  { id: 'forest', label: 'Forest', C: Forest },
  { id: 'building', label: 'Building', C: Building },
  { id: 'lobby', label: 'Lobby', C: Lobby },
]
const Arrow = ({ flip = false }) => (
  <svg viewBox="0 0 24 24" className={`size-4 ${flip ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
)
const two = (n) => String(n).padStart(2, '0')

// The way through the slides, as the Amenities' renders have it (the client, Dec 2026): bottom right,
// over the watermark, the count, a bar that fills as they go, and the two arrows. Ink on the paper
// pages, ivory on the pictures.
function Pager({ idx, nav }) {
  const light = SLIDES[idx].light
  const round = `grid size-11 place-items-center rounded-full border backdrop-blur-md transition-colors duration-500 active:scale-95 ${
    light ? 'border-forest-900/25 bg-white/55 hover:border-forest-900/70' : 'border-ivory/30 bg-forest-950/40 hover:border-ivory/70'
  }`
  return (
    <div className={`absolute bottom-[calc(var(--dock-band)+var(--watermark-h)+0.75rem)] right-(--gutter) z-10 flex items-center gap-4 transition-colors duration-500 ${light ? 'text-forest-900' : 'text-ivory'}`}>
      <p className="label tabular-nums text-[max(0.6rem,9px)] tracking-[0.2em] max-sm:hidden" aria-live="polite">
        {two(idx + 1)} <span className="opacity-50">/ {two(SLIDES.length)}</span>
      </p>
      <span className="relative h-0.5 w-[clamp(4rem,9vw,8rem)] bg-current/20 max-sm:hidden" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 bg-ember transition-[width] duration-700" style={{ width: `${((idx + 1) / SLIDES.length) * 100}%` }} />
      </span>
      <div className="flex gap-2">
        <button onClick={() => nav.current.prev()} aria-label="The page before" className={round}>
          <Arrow flip />
        </button>
        <button onClick={() => nav.current.next()} aria-label="The next page" className={round}>
          <Arrow />
        </button>
      </div>
    </div>
  )
}

/**
 * The overview (Features, in the dock) as a run of slides: paged with the arrows at the foot (as the
 * Amenities' renders are), the arrow keys or a swipe, a mouse dragged across them as well (never the
 * wheel); they only move when asked, and the last leads back round to the first.
 */
export default function Overview() {
  const root = useRef(null)
  useIntro(root)
  const { idx, nav } = useDeck(root, SLIDES.length, { drag: true })

  // the full-screen pictures drift slowly in and out
  useGSAP(
    () => {
      if (!reduced()) gsap.to('[data-kb]', { scale: 1.08, duration: 18, ease: 'sine.inOut', yoyo: true, repeat: -1 })
    },
    { scope: root },
  )

  return (
    // a picture dragged would carry the picture off rather than the slide
    // the pages keep their words clear of the controls as well as the dock
    <section
      ref={root}
      onDragStart={(e) => e.preventDefault()}
      className="screen bg-forest-950 select-none [--chrome-bot:calc(var(--dock-band)+var(--watermark-h)+3.5rem)] pointer-fine:cursor-grab pointer-fine:active:cursor-grabbing"
    >
      {SLIDES.map(({ id, C }, i) => (
        <div key={id} data-slide data-defer={i ? '' : undefined} className="absolute inset-0 overflow-hidden">
          <C />
        </div>
      ))}
      <Pager idx={idx} nav={nav} />
    </section>
  )
}
