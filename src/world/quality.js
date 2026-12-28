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
  // An Android TV's browser often names no TV at all, and looks like a phone's or a desktop's: Android
  // with no touch screen (a phone or a tablet has one) is taken for a TV
  if (/Android/i.test(navigator.userAgent) && !window.matchMedia('(any-pointer: coarse)').matches) return 'tv'
  // (Chrome's own figure, in GB, rounded down and capped at 8; elsewhere unknown, so not counted)
  if (navigator.deviceMemory && navigator.deviceMemory < 4) return 'tv'
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    const max = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0
    const gpu = gl ? gpuName(gl) : ''
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    if (max < 8192) return 'tv'
    // the graphics of TVs, TV boxes and low-end phones by name (an LG's or an Android box's Mali, say),
    // where the browser and the memory gave nothing away
    if (WEAK_GPU.test(gpu)) return 'tv'
  } catch {
    return 'tv'
  }
  return 'high'
}

// The graphics chip's own name, where the browser gives it (most do): shown by the ?fps meter
export function gpuName(gl) {
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '')
  } catch {
    return ''
  }
}
// TVs', TV boxes' and low-end phones' graphics: ARM's Mali, Imagination's PowerVR, the older and smaller
// Adrenos (below the 600s), Broadcom's VideoCore, Vivante, and the Lima and Panfrost drivers
const WEAK_GPU = /Mali|PowerVR|Adreno \(TM\) [1-5]\d\d\b|VideoCore|Vivante|Lima|Panfrost|GC\d{3,4}/i

export const QUALITY = typeof window === 'undefined' ? 'high' : detect()
export const isTV = QUALITY === 'tv'
// The map's textures and water (map/model.js): the TV's set on phones and tablets too (a touch
// screen), unless `?quality=high` asked otherwise. Their screens are small, and their graphics memory
// tight: the full set is some 25 MB to download and twice that to hold (the client, Dec 2026).
const asked = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('quality')
export const MAP_QUALITY = isTV || (asked !== 'high' && typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) ? 'tv' : 'high'
