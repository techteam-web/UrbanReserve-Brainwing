import { useRef } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { filmRunning } from '../app/opening'
import { useIntro } from '../hooks/useIntro'
import { LANDING, BRAND } from '../data/content'
import { Mark } from '../art/Brand'
import Botanical from '../art/Botanical'

// how the picture is framed: .home-frame's object-position, and the img's scale-[1.04]
const FRAME = { x: 0.72, y: 0.4, zoom: 1.04 }
// smaller than this in the sky, and the name goes low over the trees (a phone held upright, where the
// towers fill the screen and no sky is left big enough for it); smaller still, it stays in the middle
const SMALLEST = 0.4
const SMALLEST_LOW = 0.3
// out in the sky its shade narrows a little and lightens, so it doesn't spill over the towers
const POOL_OUT = { scaleX: 0.72, opacity: 0.75 }
// staying in the middle
const STAY = { lockup: { x: 0, y: 0, scale: 1 }, line: { scale: 1 }, pool: { scaleX: 1, opacity: 1 }, shade: { autoAlpha: 0 } }
// over the trees on the left, on Residences' shade from the left (and along the top), with no pool of
// shade of its own
const POOL_GONE = { scaleX: 1, opacity: 0 }

/*
 * Where the name settles: in the patch of open sky (LANDING.sky) that comes first, where it fits there
 * at half its size, or else the one that keeps it largest, as the picture is cropped for this screen
 * and inside the screen's margins. Returns the move from where it stands in the middle, its corner
 * held at the top left.
 */
function settleAt(screen, pane, lockup) {
  const W = screen.clientWidth
  const H = screen.clientHeight
  const [iw, ih] = LANDING.size
  const s = Math.max(W / iw, H / ih)
  const [dw, dh] = [iw * s, ih * s]
  const at = (fx, fy) => [W / 2 + ((W - dw) * FRAME.x + fx * dw - W / 2) * FRAME.zoom, H / 2 + ((H - dh) * FRAME.y + fy * dh - H / 2) * FRAME.zoom]
  const pad = getComputedStyle(pane)
  const box = pane.getBoundingClientRect()
  const from = screen.getBoundingClientRect()
  const left = box.left - from.left + lockup.offsetLeft
  const top = box.top - from.top + lockup.offsetTop
  const [w, h] = [lockup.offsetWidth, lockup.offsetHeight]
  // a little air between it and the trees or towers at the patch's edge
  const air = Math.min(W, H) * 0.03
  const spots = LANDING.sky.flatMap((sky) => {
    const [x0, y0] = at(sky.x0, sky.y0)
    const [x1, y1] = at(sky.x1, sky.y1)
    // (going out over the trees, on its shade, it has all the room from the margin to the patch's far
    // side, and the screen's height, so it stays large, as the client asked, Dec 2026)
    const l = sky.centre ? parseFloat(pad.paddingLeft) : Math.max(x0 + air, parseFloat(pad.paddingLeft))
    const r = Math.min(x1 - air, W - parseFloat(pad.paddingRight))
    const t = sky.centre ? parseFloat(pad.paddingTop) : Math.max(y0 + air, parseFloat(pad.paddingTop))
    const b = sky.centre ? H - parseFloat(pad.paddingBottom) : Math.min(y1 - air, H - parseFloat(pad.paddingBottom))
    if (r <= l || b <= t) return []
    const k = Math.min(1, (r - l) / w, (b - t) / h)
    if (!sky.centre) return [{ k, first: sky.first && k >= sky.first, last: sky.last, x: l + (r - l - w * k) / 2, y: t + (b - t - h * k) * sky.v }]
    // or centred on a point of the screen (kept inside its margins)
    const [cx, cy] = [Math.max(W * sky.centre[0], l + (w * k) / 2), Math.min(Math.max(H * sky.centre[1], parseFloat(pad.paddingTop) + (h * k) / 2), H - parseFloat(pad.paddingBottom) - (h * k) / 2)]
    return [{ k, first: sky.first && k >= sky.first, trees: true, x: cx - (w * k) / 2, y: cy - (h * k) / 2 }]
  })
  const inSky = spots.filter((p) => !p.last)
  let best = inSky.find((p) => p.first) ?? inSky.reduce((a, p) => (p.k > a.k ? p : a), { k: 0 })
  if (best.k < SMALLEST) best = spots.filter((p) => p.last).reduce((a, p) => (p.k > a.k ? p : a), { k: 0 })
  if (best.k < (best.last ? SMALLEST_LOW : SMALLEST)) return STAY
  // the small line shrinks less than the name, so it stays readable, up to the name's width
  const line = Math.max(1, Math.min(1 / best.k, w / lockup.querySelector('[data-line]').offsetWidth))
  return { lockup: { x: best.x - left, y: best.y - top, scale: best.k }, line: { scale: line }, pool: best.trees ? POOL_GONE : POOL_OUT, shade: { autoAlpha: best.trees ? 1 : 0 } }
}

/**
 * Home: the towers rising over the forest, the intro film's last shot, filling the screen behind the
 * name, and the dock below for the way around. The mark, the name and the line come up together where
 * they rest, over the trees on the left (where the film's logo lands), set one above another on their
 * middle, as Residences' shade from the left comes up behind them.
 */
export default function Landing() {
  const root = useRef(null)
  const pane = useRef(null)
  const lockup = useRef(null)
  const pool = useRef(null)
  const line = useRef(null)
  const shade = useRef(null)

  const where = () => settleAt(root.current, pane.current, lockup.current)

  // It draws in where it rests, over the trees on the left, never across the towers (the team, Dec
  // 2026: it used to come up in the middle, over them, then glide aside): so it is set there before
  // anything shows, and the intro film's logo, which comes to rest on Home's mark wherever it is,
  // lands there too. The shade comes up behind it as it draws in.
  useIntro(root, (tl) => {
    tl.to(shade.current, { autoAlpha: () => where().shade.autoAlpha, duration: 1.4, ease: 'sine.inOut' }, 0.2)
  })

  // and it keeps to its place as the screen changes size or turns, or the display face comes in (the
  // name's size, and so its place, waits on it)
  useGSAP(
    () => {
      const place = (withShade) => {
        const to = where()
        gsap.set(lockup.current, { transformOrigin: '0 0', ...to.lockup })
        gsap.set(line.current, { transformOrigin: '50% 0', ...to.line })
        gsap.set(pool.current, to.pool)
        if (withShade) gsap.set(shade.current, to.shade)
      }
      place(reduced())
      let live = true
      document.fonts?.ready.then(() => live && place(false))
      const onResize = () => place(true)
      window.addEventListener('resize', onResize)
      return () => {
        live = false
        window.removeEventListener('resize', onResize)
      }
    },
    { scope: root },
  )

  return (
    <section ref={root} className="screen bg-forest-950 text-ivory">
      {/* after the film the picture is already in place, under the film's last frame, so it has no
          entrance of its own; the film ends a touch closer in (its slow push), and so does this */}
      <div data-fade={filmRunning() ? undefined : true} className="absolute inset-0">
        <img src={LANDING.image} alt="The Urban Reserve towers over the forest" className="home-frame h-full w-full scale-[1.04]" />
        <div className="home-shade absolute inset-0" />
      </div>
      {/* where the name settles over the trees on the left, Residences' shades keep it clear (from the
          left, and along the top); they come in as the name gets there */}
      <div ref={shade} aria-hidden="true" className="pointer-events-none invisible absolute inset-0 opacity-0">
        <div className="absolute inset-y-0 left-0 w-3/5 bg-linear-to-r from-forest-950/85 via-forest-950/45 to-transparent" />
        <div className="absolute inset-x-0 top-0 h-[18vh] bg-linear-to-b from-forest-950/50 to-transparent" />
      </div>

      <Botanical kind="fern" seed={4} depth={22} className="-bottom-[9vh] left-0 hidden w-[13vw] text-gold/20 lg:block" />
      <Botanical kind="seed" seed={19} depth={-24} className="left-[44%] top-[16vh] hidden w-[clamp(2rem,3vw,3.5rem)] -rotate-12 text-ivory/20 lg:block" />

      <div ref={pane} className="safe pane relative flex h-full flex-col items-center justify-center-safe pb-(--chrome-bot) text-center">
        <div ref={lockup} data-home-lockup className="relative isolate flex flex-col items-center">
          {/* a soft pool of forest shade under the words, which goes where they go */}
          <div ref={pool} aria-hidden="true" className="home-pool pointer-events-none absolute -inset-x-full inset-y-[-45%] -z-10" />
          {/* the intro film's logo lands here, so while it runs the mark stands still for it */}
          <div data-home-mark data-in={filmRunning() ? undefined : true} className="w-[clamp(3.5rem,10vh,6.5rem)] text-gold">
            <Mark />
          </div>
          {/* just the mark, the name and the tagline: the small white line carries a soft forest glow,
              for where the shade leaves it over the sky */}
          <h1 className="display mt-[3vh] text-[clamp(3rem,min(13vw,13vh),8.5rem)] leading-[0.92] font-light tracking-[0.03em]">
            <span data-in className="block">Urban</span>
            <span data-in className="block">Reserve</span>
          </h1>
          {/* its wide tracking also trails the last letter, so the line is drawn back by as much to centre */}
          <p ref={line} data-line data-in className="mt-[2.2vh] mr-[-0.42em] text-[max(0.7rem,9.5px)] font-medium tracking-[0.42em] text-ivory/90 uppercase [text-shadow:0_1px_2px_rgb(13_35_29/0.9),0_0_14px_rgb(13_35_29/0.8)]">{BRAND.tagline}</p>
        </div>
      </div>
    </section>
  )
}
