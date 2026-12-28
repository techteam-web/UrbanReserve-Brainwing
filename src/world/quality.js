/*
 * How much the 3D world asks of the device: 'high' or 'tv'. TVs and other weak devices (a TV's
 * browser, under 4 GB of memory, a GPU that takes no 8192 px texture, or no WebGL 2) get 'tv': the
 * map's smaller textures (public/map/*-tv.ktx2), the screen's own pixels without smoothing, fewer leafy
 * trees, no birds and no tower shadow. `?quality=tv` or `?quality=high` in the address sets it outright
 * (for an installation), and is kept for the rest of the visit.
 */
const KEY = 'urban-reserve-quality'

function detect() {
  const asked = new URLSearchParams(window.location.search).get('quality')
  if (asked === 'tv' || asked === 'high') {
    try {
      sessionStorage.setItem(KEY, asked)
    } catch {
      /* private mode: this visit's address carries it */
    }
    return asked
  }
  try {
    const kept = sessionStorage.getItem(KEY)
    if (kept === 'tv' || kept === 'high') return kept
  } catch {
    /* as above */
  }
  if (/SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|HbbTV|BRAVIA|VIDAA|AFT[A-Z]|CrKey|GoogleTV|Android TV|AndroidTV/i.test(navigator.userAgent)) return 'tv'
  // (Chrome's own figure, in GB, rounded down and capped at 8; elsewhere unknown, so not counted)
  if (navigator.deviceMemory && navigator.deviceMemory < 4) return 'tv'
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    const max = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    if (max < 8192) return 'tv'
  } catch {
    return 'tv'
  }
  return 'high'
}

export const QUALITY = typeof window === 'undefined' ? 'high' : detect()
export const isTV = QUALITY === 'tv'
// The map's textures and water (map/model.js): the TV's set on phones and tablets too (a touch
// screen), unless `?quality=high` asked otherwise. Their screens are small, and their graphics memory
// tight: the full set is some 25 MB to download and twice that to hold (the client, Dec 2026).
const asked = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('quality')
export const MAP_QUALITY = isTV || (asked !== 'high' && typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) ? 'tv' : 'high'
