import { useId, useRef } from 'react'
import { gsap, useGSAP, reduced } from '../gsap/gsapConfig'
import { FLOOR_PLANS } from '../data/content'

// The typical floor's six homes (alike in both towers), and the middle of each one's outline.
const { viewBox, flats: FLATS } = FLOOR_PLANS[0]
const [, , W, H] = viewBox.split(' ').map(Number)
const middleOf = (shape) => {
  const n = shape.split(/[\s,]+/).map(Number)
  const xs = n.filter((_, i) => i % 2 === 0)
  const ys = n.filter((_, i) => i % 2 === 1)
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}
const MIDDLES = new Map(FLATS.map((f) => [f.id, middleOf(f.shape)]))
// the disc: centred on the floor, with a band round it for the beam to reach past the walls
const [CX, CY] = [W / 2, H / 2]
const R = (Math.hypot(W, H) / 2) * 1.3
// how wide the beam's cone opens either side of the way the home looks out, in degrees
const SPREAD = 38
const at = ([x, y], deg, length) => {
  const r = (deg * Math.PI) / 180
  return [x + Math.sin(r) * length, y - Math.cos(r) * length]
}

/**
 * Where a home looks out, as a radar (after the Rustomjee app's): the floor's six homes on a dark disc,
 * this one lit, and a cone from the middle of the floor through it, the way it faces (`faces`, degrees
 * clockwise from the top of the plan, as its view is turned), a beam sweeping across it. The plan stays
 * as the drawings print it; there is no north on them, so the radar shows the home's way out across the
 * floor rather than a compass.
 */
export default function ViewRadar({ unit, className = '' }) {
  const root = useRef(null)
  const clip = useId()
  const glow = useId()
  const home = unit.flats.map((id) => MIDDLES.get(id)).reduce(([ax, ay], [bx, by], _, all) => [ax + bx / all.length, ay + by / all.length], [0, 0])
  const origin = [CX, CY]
  const [a, b] = [at(origin, unit.faces - SPREAD, R * 1.2), at(origin, unit.faces + SPREAD, R * 1.2)]
  const beamEnd = at(origin, 0, R)
  const ticks = Array.from({ length: 24 }, (_, i) => i * 15)

  useGSAP(
    () => {
      if (reduced()) return
      gsap.fromTo(
        '[data-beam]',
        { rotation: unit.faces - SPREAD },
        { rotation: unit.faces + SPREAD, svgOrigin: `${origin[0]} ${origin[1]}`, duration: 1.8, ease: 'sine.inOut', repeat: -1, yoyo: true },
      )
    },
    { scope: root, dependencies: [unit.id] },
  )

  return (
    <svg ref={root} viewBox={`${CX - R} ${CY - R} ${2 * R} ${2 * R}`} aria-hidden="true" className={`overflow-visible ${className}`}>
      <defs>
        <clipPath id={clip}>
          <circle cx={CX} cy={CY} r={R} />
        </clipPath>
        <radialGradient id={glow} cx={CX} cy={CY} r={R} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--color-gold-lit)" stopOpacity="0.05" />
          <stop offset="0.6" stopColor="var(--color-gold-lit)" stopOpacity="0.3" />
          <stop offset="1" stopColor="var(--color-gold-lit)" stopOpacity="0.55" />
        </radialGradient>
      </defs>

      <circle cx={CX} cy={CY} r={R} className="fill-forest-950/75" />
      <g clipPath={`url(#${clip})`}>
        {/* the rings and the cross, as a radar's screen has them */}
        {[0.33, 0.66].map((k) => (
          <circle key={k} cx={CX} cy={CY} r={R * k} fill="none" vectorEffect="non-scaling-stroke" className="stroke-ivory/12" />
        ))}
        <path d={`M${CX - R} ${CY}H${CX + R}M${CX} ${CY - R}V${CY + R}`} vectorEffect="non-scaling-stroke" className="stroke-ivory/8" />

        {/* the way the home looks out, and the beam sweeping across it */}
        <path d={`M${origin[0]} ${origin[1]}L${a[0]} ${a[1]}L${b[0]} ${b[1]}Z`} fill={`url(#${glow})`} />
        <line data-beam transform={`rotate(${unit.faces} ${origin[0]} ${origin[1]})`} x1={origin[0]} y1={origin[1]} x2={beamEnd[0]} y2={beamEnd[1]} vectorEffect="non-scaling-stroke" className="stroke-gold-lit stroke-[1.5]" />

        {/* the floor, this home lit */}
        {FLATS.map((f) => {
          const on = unit.flats.includes(f.id)
          return <polygon key={f.id} points={f.shape} vectorEffect="non-scaling-stroke" className={on ? 'fill-gold-lit stroke-ivory stroke-1' : 'fill-ivory/10 stroke-ivory/35 stroke-1'} />
        })}
        <circle cx={home[0]} cy={home[1]} r="40" className="radar-ping fill-none stroke-ivory stroke-[12]" />
        <circle cx={home[0]} cy={home[1]} r="30" className="fill-ivory" />
      </g>
      {/* the bezel, a tick every 15°, longer every 90° */}
      <g vectorEffect="non-scaling-stroke" className="stroke-ivory/40">
        {ticks.map((d) => {
          const [x1, y1] = at(origin, d, R)
          const [x2, y2] = at(origin, d, R - (d % 90 ? 45 : 110))
          return <line key={d} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />
        })}
      </g>
      <circle cx={CX} cy={CY} r={R} fill="none" vectorEffect="non-scaling-stroke" className="stroke-ivory/35 stroke-[1.5]" />
    </svg>
  )
}
