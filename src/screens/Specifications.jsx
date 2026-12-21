import { useRef } from 'react'
import { useIntro } from '../hooks/useIntro'
import { useDeck } from '../hooks/useDeck'
import { DeckPager } from '../components/Deck'
import { SPEC_PAGES } from '../data/content'
import Botanical from '../art/Botanical'

const two = (n) => String(n).padStart(2, '0')

// One page: its heading, then its two towers side by side (tall frames for tall towers, whichever way
// the screen is held),
// each picture in a frame of its own with the tower's name beneath, and a fact under one, if it has it
function Page({ page, n, count }) {
  return (
    <div className="absolute inset-0 bg-paper text-forest-900">
      <Botanical kind="fern" seed={17 + n} depth={14} className="bottom-[6vh] right-0 w-[12vw] -scale-x-100 text-forest-700/10" />
      <div className="safe pane relative flex h-full flex-col gap-[3vh] [@media(max-height:32rem)]:gap-2">
        <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
          <div>
            <p data-in className="label tabular-nums text-[max(0.6rem,9px)] tracking-[0.22em] text-ember-deep">
              {two(n + 1)} <span className="text-ink/40">/ {two(count)}</span>
            </p>
            <h2 data-in className="display mt-[1.4vh] text-[clamp(2rem,6vh,4.4rem)] font-normal leading-[1.02] text-forest-800 [@media(max-height:32rem)]:mt-1 [@media(max-height:32rem)]:text-[1.5rem]">
              {page.title}
            </h2>
          </div>
          <p data-in className="label text-[max(0.58rem,9px)] tracking-[0.2em] text-ink/50 [@media(max-height:32rem)]:hidden">{page.kind}</p>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-2 gap-[clamp(0.9rem,2vw,2rem)]">
          {page.shots.map((s) => (
            <figure key={s.name} data-in className="flex min-h-0 flex-col">
              <div className="relative min-h-0 flex-1 overflow-hidden rounded-[1.25rem] bg-forest-900 shadow-[0_30px_60px_-40px_rgb(20_52_41/0.6)] ring-1 ring-forest-900/10">
                {/* the tower whole, never cut, whatever the frame's shape (the team, Dec 2026); the room round
                    it a soft, blurred copy of the picture, so the frame is never bare */}
                <img src={s.image} alt="" aria-hidden="true" draggable="false" className="absolute inset-0 size-full scale-110 object-cover blur-2xl brightness-90" />
                <img src={s.image} alt={`${s.name}, ${page.kind.toLowerCase()}`} draggable="false" className="absolute inset-0 size-full object-contain" />
                {s.note && (
                  <p className="absolute bottom-[clamp(0.7rem,1.6vh,1.1rem)] left-[clamp(0.7rem,1.4vw,1.1rem)] rounded-full bg-forest-950/75 px-4 py-2 text-[clamp(0.74rem,1.5vh,0.92rem)] leading-snug text-ivory ring-1 ring-ivory/15 backdrop-blur-md">
                    <span className="font-medium text-gold-lit">{s.note[0]}</span>
                    <span className="text-ivory/50"> · </span>
                    {s.note[1]}
                  </p>
                )}
              </div>
              <figcaption className="mt-[1.4vh] flex flex-wrap items-baseline justify-between gap-x-3 [@media(max-height:32rem)]:mt-1">
                <span className="display text-[clamp(1.2rem,2.8vh,1.9rem)] text-forest-900 [@media(max-height:32rem)]:text-[1rem]">{s.name}</span>
                <span className="label text-[max(0.54rem,8.5px)] tracking-[0.16em] text-ember-deep [@media(max-height:32rem)]:hidden">{page.kind}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Specifications as two pages (the team, Dec 2026): What we promised, two of the builder's earlier
 * towers as rendered, and What we delivered, the same towers as built. Paged as the Overview's slides are.
 */
export default function Specifications() {
  const root = useRef(null)
  useIntro(root)
  const { idx, nav } = useDeck(root, SPEC_PAGES.length)

  return (
    // the pages keep their words clear of the controls as well as the dock
    <section ref={root} className="screen bg-paper [--chrome-bot:calc(var(--dock-band)+3.5rem)]">
      {SPEC_PAGES.map((page, i) => (
        <div key={page.id} data-slide data-defer={i ? '' : undefined} className="absolute inset-0 overflow-hidden">
          <Page page={page} n={i} count={SPEC_PAGES.length} />
        </div>
      ))}
      <DeckPager labels={SPEC_PAGES.map((p) => p.label)} idx={idx} nav={nav} label="Specification pages" />
    </section>
  )
}
