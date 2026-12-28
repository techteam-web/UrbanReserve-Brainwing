import { useId } from 'react'
import { Icon } from '../components/ui'
import { Mark } from '../art/Brand'

// Positioned every frame by World; the anchor point is the element's top-left corner.
export function Anchor({ id, register, show, children }) {
  return (
    <div ref={(el) => register(id, el)} data-shown={show} className="invisible absolute left-0 top-0 will-change-transform">
      {/* hidden, it is out of reach as well as out of sight: a pin's own pointer-events-auto took clicks
          through the fade, so the places hidden in the overview answered a hover and a click (the team,
          Dec 2026). Visibility goes last, as the fade ends, and first as it comes back. */}
      <div className={`transition-[opacity,visibility] duration-700 ${show ? 'opacity-[calc(1_-_var(--fog,0))]' : 'invisible pointer-events-none opacity-0'}`}>{children}</div>
    </div>
  )
}

export function Pin({ place, active, dim, onClick }) {
  const body = useId()
  return (
    <button
      onClick={onClick}
      data-lit={active}
      className={`group pointer-events-auto relative flex origin-bottom -translate-x-1/2 -translate-y-full scale-(--pin,1) flex-col items-center transition-opacity duration-700 ${dim ? 'opacity-40 hover:opacity-100' : ''}`}
      aria-label={place.mins == null ? place.name : `${place.name}, ${place.mins} minutes away`}
    >
      {/* with no room for it (World marks the anchor data-compact), the pill gives way to the dot */}
      <span
        className={`flex items-center gap-3 rounded-full border py-1.5 pl-1.5 pr-5 shadow [@media(max-height:32rem)]:pr-3.5-[0_14px_34px_-10px_rgb(0_0_0/0.65)] backdrop-blur-md transition-[opacity,scale,border-color,background-color] duration-500 in-data-compact:pointer-events-none in-data-compact:scale-75 in-data-compact:opacity-0 ${
          active ? 'border-gold bg-forest-950/90' : 'border-ivory/15 bg-forest-950/75 group-hover:border-gold/60'
        }`}
      >
        {/* (larger and plainer than it was, to read from across the room: the team, Dec 2026) */}
        <span className={`grid size-9 shrink-0 place-items-center rounded-full transition-colors duration-500 ${active ? 'bg-gold text-forest-950' : 'bg-sand text-white'}`}>
          <Icon name={place.icon ?? place.type} className="size-[1.15rem]" />
        </span>
        {/* (a delivered tower, with no drive to give, shows its name here and nothing beside it) */}
        <span className="whitespace-nowrap font-display text-[1.2rem] italic leading-none text-gold-lit">{place.mins == null ? place.name : `${place.mins} min`}</span>
        {/* (on a phone on its side, too short for the pills of a few places side by side, just the
            minutes: the place's name is on its card, a tap away) */}
        <span
          className={`label grid whitespace-nowrap text-[0.74rem] tracking-[0.16em] text-ivory transition-[grid-template-columns,opacity] duration-500 [@media(max-height:32rem)]:hidden ${place.mins == null ? 'hidden' : ''} ${
            active ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0 group-hover:grid-cols-[1fr] group-hover:opacity-100'
          }`}
        >
          <span className="overflow-hidden">{place.name}</span>
        </span>
      </span>
      {/* World lengthens the stem (--lift) when another place's pill is in the way */}
      <span className="w-px bg-linear-to-b from-gold/80 to-gold/0 transition-[height] duration-700" style={{ height: `calc(${active ? '4rem' : '2.25rem'} + var(--lift, 0px))` }} />
      {/* the foot: a teardrop marker over the place, its tip on it, floating gently as a balloon
          rides, over its soft shadow on the ground (larger, and lit, for the place picked) */}
      <span className="relative flex flex-col items-center">
        <svg viewBox="0 0 32 42" aria-hidden="true" className={`pin-float relative z-10 overflow-visible drop-shadow-[0_6px_10px_rgb(0_0_0/0.45)] transition-[width,height] duration-500 ${active ? 'h-[3.1rem] w-[2.36rem]' : 'h-[2.5rem] w-[1.9rem]'}`}>
          <defs>
            <linearGradient id={body} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f8b27f" />
              <stop offset="0.55" stopColor="#ec6626" />
              <stop offset="1" stopColor="#b9481a" />
            </linearGradient>
          </defs>
          {active && <circle cx="16" cy="15.5" r="15" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="5" />}
          <path d="M16 41C16 41 3 26.4 3 15.5a13 13 0 0 1 26 0C29 26.4 16 41 16 41Z" fill={`url(#${body})`} stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
          <circle cx="16" cy="15.5" r="5.2" fill="#10261f" stroke="#fff" strokeOpacity="0.9" strokeWidth="1.2" />
        </svg>
        <span aria-hidden="true" className={`pin-shadow top-full ${active ? 'h-2.5 w-9' : 'h-2 w-7'}`} />
      </span>
    </button>
  )
}

export function Hotspot({ index, label, left, onClick }) {
  return (
    <button onClick={onClick} className="group pointer-events-auto relative flex -translate-x-1/2 -translate-y-1/2 items-center" aria-label={`Explore ${label}`}>
      <span className="relative grid size-9 place-items-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-gold/35 [animation-duration:2.6s]" />
        <span className="absolute inset-1 rounded-full border border-gold/80 bg-forest-950/75 backdrop-blur transition-colors duration-500 group-hover:bg-gold" />
        <span className="relative font-display text-[0.8rem] text-gold-lit transition-colors duration-500 group-hover:text-forest-950">{index}</span>
      </span>
      <span className={`label absolute whitespace-nowrap ${left ? 'right-full mr-2' : 'left-full ml-2'} rounded-full border border-ivory/10 bg-forest-950/70 px-3 py-1.5 text-[0.58rem] text-ivory/90 backdrop-blur-md transition-colors duration-500 group-hover:border-gold/60`}>
        {label}
      </span>
    </button>
  )
}

// Sits on the middle of the road route to a place.
export function RouteLabel({ mins, km }) {
  return (
    <div className="flex -translate-x-1/2 translate-y-[-130%] items-center gap-2.5 whitespace-nowrap rounded-full border border-white/70 bg-ember py-1.5 pl-2 pr-3.5 text-white shadow-[0_12px_30px_-12px_rgb(120_45_10/0.7)]">
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 16l1.6-5.2A2 2 0 018.5 9.4h7a2 2 0 011.9 1.4L19 16M5 16h14v3H5zM7.5 19v1.5M16.5 19v1.5" />
      </svg>
      <span className="font-display text-[1.05rem] italic leading-none">{mins} min</span>
      <span className="h-3.5 w-px bg-white/45" />
      <span className="label text-[0.56rem]">{km} km by road</span>
    </div>
  )
}

// Runs along the route from the reserve, so the way reads at a glance.
export function Traveller() {
  return (
    <span className="relative block size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ember shadow-[0_0_0_6px_rgb(224_112_42/0.25),0_0_18px_4px_rgb(224_112_42/0.55)]" />
  )
}

// The reserve's own sign over the map, as the Rustomjee app marks its tower: a white card with the
// logo and the name, on a beam of light down to the plot. (Pins and the sign are drawn smaller on a
// phone or tablet, by --pin, which World sets: the size they take across a room is most of a phone.)
export function Badge() {
  return (
    <div className="flex origin-bottom -translate-x-1/2 -translate-y-full scale-(--pin,1) flex-col items-center">
      <span className="flex flex-col items-center rounded-[0.35rem] bg-white/95 px-5 pb-2.5 pt-3 text-forest-900 shadow-[0_18px_40px_-14px_rgb(20_32_44/0.55)]">
        <span className="w-6 text-ember">
          <Mark />
        </span>
        <span className="font-display mt-1.5 whitespace-nowrap text-[1.15rem] uppercase leading-none tracking-[0.12em]">Urban Reserve</span>
      </span>
      <span className="h-14 w-3 bg-linear-to-b from-white/90 via-white/45 to-white/0 blur-[1px]" />
    </div>
  )
}

// A locality's name on the map, as the map's own labels were: small capitals, widely spaced, on a halo
export function MapLabel({ name, big, night }) {
  return (
    <span
      className={`block -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-sans uppercase transition-colors duration-1000 font-medium ${big ? 'text-[13px] tracking-[0.3em]' : 'text-[11px] tracking-[0.24em]'} ${
        night ? 'text-ivory/80 [text-shadow:0_0_3px_rgb(6_13_20/0.9),0_0_8px_rgb(6_13_20/0.6)]' : 'text-[#2c3a4a] [text-shadow:0_0_2px_rgb(255_255_255/0.95),0_0_6px_rgb(255_255_255/0.8)]'
      }`}
    >
      {name}
    </span>
  )
}
