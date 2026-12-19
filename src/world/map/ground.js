/*
 * The map's ground heights (public/map/heights.bin, made with the model by scripts/map/build.mjs):
 * every 25 m over the 25 km square, in decimetres, gzipped; and beyond it the outer ring's
 * (heights-outer.bin, every 100 m out to the airport). `groundZ(x, y)` is the height (m) at a point in
 * scene metres (x east, y north of the reserve), 0 off the map or before it has loaded.
 */
let grids = []

const load = (file, attempt = 0) =>
  fetch(`/map/${file}${attempt ? `?r=${attempt}` : ''}`)
    .then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`)
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    })
    .then((buf) => {
      const n = new DataView(buf).getUint32(0, true)
      const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)))
      const start = Math.ceil((4 + n) / 4) * 4
      return { ...head, dm: new Uint16Array(buf, start, head.n * head.n) }
    })

// (tried again, after 1.5, 3 and 6 s, if it fails to come: the drives and the map stand on it)
const loadSurely = async (file, tries = 4) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load(file, attempt)
    } catch (e) {
      if (attempt + 1 >= tries) throw e
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt))
    }
  }
}

// (the square's own first, the finer)
export const heights = Promise.all([loadSurely('heights.bin'), loadSurely('heights-outer.bin').catch(() => null)]).then((g) => {
  grids = g.filter(Boolean)
})

export function groundZ(x, y) {
  for (const { n, step, half, dm } of grids) {
    const fx = (x + half) / step
    const fy = (y + half) / step
    if (fx < 0 || fy < 0 || fx > n - 1 || fy > n - 1) continue
    const ix = Math.min(n - 2, Math.floor(fx))
    const iy = Math.min(n - 2, Math.floor(fy))
    const u = fx - ix
    const v = fy - iy
    const i = iy * n + ix
    return ((dm[i] * (1 - u) + dm[i + 1] * u) * (1 - v) + (dm[i + n] * (1 - u) + dm[i + n + 1] * u) * v) / 10
  }
  return 0
}
