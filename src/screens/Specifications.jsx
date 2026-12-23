import { useRef } from 'react'
import { useIntro } from '../hooks/useIntro'
import { useDeck } from '../hooks/useDeck'
import { DeckPager } from '../components/Deck'
import { SPEC_PAGES } from '../data/content'
import Botanical from '../art/Botanical'

const two = (n) => String(n).padStart(2, '0')

// One page: its heading, then its two towers side by side, just the pictures (no frames: the team,
// Dec 2026), the two the same height and each whole, as large as the room allows: the row is as wide
// as the two pictures at the room's height, or the room's width if that is less. Each tower's
// occupation certificate is on its picture, and its name beneath it.
// (a phone on its side has its heading beside the pictures, and smaller names under them)
const GAP = 'clamp(0.9rem,2vw,2rem)'
function Page({ page, n, count }) {
  const sum = page.shots.reduce((t, s) => t + s.aspect, 0)
  return (
    <div className="absolute inset-0 bg-paper text-forest-900">
      <Botanical kind="fern" seed={17 + n} depth={14} className="bottom-[6vh] right-0 w-[12vw] -scale-x-100 text-forest-700/10" />
      <div className="safe pane relative flex h-full flex-col gap-[3vh] [@media(max-height:32rem)]:flex-row [@media(max-height:32rem)]:gap-6">
        <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 [@media(max-height:32rem)]:w-[9.5rem] [@media(max-height:32rem)]:shrink-0 [@media(max-height:32rem)]:content-center">
          <div>
            <p data-in className="label tabular-nums text-[max(0.6rem,9px)] tracking-[0.22em] text-ember-deep">
              {two(n + 1)} <span className="text-ink/40">/ {two(count)}</span>
            </p>
            <h2 data-in className="display mt-[1.4vh] text-[clamp(2rem,6vh,4.4rem)] font-normal leading-[1.02] text-forest-800 [@media(max-height:32rem)]:mt-1 [@media(max-height:32rem)]:text-[1.5rem]">
              {page.title}
            </h2>
          </div>
          <p data-in className="label text-[max(0.58rem,9px)] tracking-[0.2em] text-ink/50">{page.kind}</p>
        </header>

        {/* the room left, measured (a size container), for the row to fit in */}
        <div className="relative grid min-h-0 min-w-0 flex-1 place-items-center [--cap:calc(clamp(1.2rem,2.8vh,1.9rem)*1.25+1.4vh)] [container-type:size] [@media(max-height:32rem)]:[--cap:1.5rem]">
          <div
            className="grid"
            style={{
              gap: GAP,
              gridTemplateColumns: page.shots.map((s) => `${s.aspect}fr`).join(' '),
              width: `min(100cqw, calc((100cqh - var(--cap)) * ${sum} + ${GAP}))`,
            }}
          >
            {page.shots.map((s) => (
              <figure key={s.name} data-in className="min-w-0">
                <div className="relative overflow-hidden rounded-[0.9rem] shadow-[0_30px_60px_-40px_rgb(20_52_41/0.6)]" style={{ aspectRatio: s.aspect }}>
                  <img src={s.image} alt={`${s.name}, ${page.kind.toLowerCase()}`} draggable="false" className="absolute inset-0 size-full object-cover" />
                  {s.note && (
                    <p className="absolute inset-x-[clamp(0.35rem,1.2vw,1rem)] bottom-[clamp(0.35rem,1.4vh,1rem)] w-fit max-w-[calc(100%-0.7rem)] rounded-2xl bg-forest-950/75 px-[clamp(0.5rem,1.2vw,1rem)] py-[clamp(0.3rem,0.9vh,0.6rem)] text-[clamp(0.7rem,1.45vh,0.92rem)] leading-snug text-ivory ring-1 ring-ivory/15 backdrop-blur-md [@media(max-height:32rem)]:rounded-lg [@media(max-height:32rem)]:text-[0.56rem]">
                      <span className="block font-medium text-gold-lit">{s.note[0]}</span>
                      <span className="block text-ivory/85">{s.note[1]}</span>
                    </p>
                  )}
                </div>
                <figcaption className="mt-[1.4vh] flex items-baseline justify-between gap-x-3 [@media(max-height:32rem)]:mt-1">
                  <span className="display truncate text-[clamp(1.2rem,2.8vh,1.9rem)] leading-[1.25] text-forest-900 [@media(max-height:32rem)]:text-[0.85rem]">{s.name}</span>
                  <span className="label shrink-0 text-[max(0.54rem,8.5px)] tracking-[0.16em] text-ember-deep max-lg:hidden">{page.kind}</span>
                </figcaption>
              </figure>
            ))}
          </div>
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
