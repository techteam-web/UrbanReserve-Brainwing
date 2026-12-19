// Paints the map's ground as images, through SVG (sharp renders it): a square of half side `half` m
// round the reserve, `size` px across, north up. Shapes are in the map's metres; widths in metres.
import sharp from 'sharp'

export function canvas(half, size) {
  const k = size / (2 * half)
  const px = (x) => ((x + half) * k).toFixed(1)
  const py = (y) => ((half - y) * k).toFixed(1)
  const parts = []
  // (only what reaches into the square, with a margin)
  const touches = (pts, pad) => pts.some(([x, y]) => Math.abs(x) < half + pad && Math.abs(y) < half + pad)
  const path = (rings, close) => rings.map((r) => `M${r.map(([x, y]) => `${px(x)} ${py(y)}`).join('L')}${close ? 'Z' : ''}`).join('')
  return {
    k,
    // polygons: [[outer, ...holes], ...]. Each its own path, so where two overlap (a river and a
    // lake drawn over the same creek, a wood inside a forest) they add up rather than cancel: one path
    // with the even-odd rule left a hole wherever two of them met. The layer's opacity is the group's,
    // so the overlaps aren't any darker either.
    fill(polys, color, opacity = 1) {
      const d = polys
        .filter((p) => touches(p[0], 200))
        .map((p) => `<path d="${path(p, true)}"/>`)
        .join('')
      // (each outlined in its own colour by a pixel, so pieces cut apart by the tiles meet without a
      // hairline of what's under them showing between)
      if (d) parts.push(`<g fill="${color}" fill-rule="evenodd" stroke="${color}" stroke-width="1.2" stroke-linejoin="round" opacity="${opacity}">${d}</g>`)
    },
    // many polygons as one path, overlaps filled (the nonzero rule: their outlines all run one way,
    // their holes the other): for tens of thousands of shapes, as one element each would be too many
    fillMerged(polys, color, opacity = 1) {
      const d = polys
        .filter((p) => touches(p[0], 200))
        .map((p) => path(p, true))
        .join('')
      if (d) parts.push(`<path d="${d}" fill="${color}" fill-rule="nonzero" opacity="${opacity}"/>`)
    },
    // lines: [[x, y], ...][]
    stroke(lines, color, width, { opacity = 1, dash = null, cap = 'round', blur = 0 } = {}) {
      const d = lines.filter((l) => touches(l, 200)).map((l) => path([l], false)).join('')
      if (!d) return
      const w = Math.max(0.6, width * k)
      const da = dash ? ` stroke-dasharray="${dash.map((v) => (v * k).toFixed(1)).join(' ')}"` : ''
      const f = blur ? ` filter="url(#b${parts.length})"` : ''
      if (blur) parts.push(`<filter id="b${parts.length}" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${(blur * k).toFixed(2)}"/></filter>`)
      parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${w.toFixed(2)}" stroke-linecap="${cap}" stroke-linejoin="round"${da}${f}/>`)
    },
    // the outlines of polygons (a shore round the water, say)
    outline(polys, color, width, opts) {
      this.stroke(
        polys.flatMap((p) => p.map((r) => [...r, r[0]])),
        color,
        width,
        opts,
      )
    },
    // the picture, over a plain `background`, or over `base` (an image `size` px square, as sharp
    // takes it: the ground's real cover, say) where one is given
    async render(background, base = null) {
      const svg = (bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}${parts.join('')}</svg>`
      if (!base) return sharp(Buffer.from(svg(`<rect width="${size}" height="${size}" fill="${background}"/>`)), { unlimited: true, limitInputPixels: false }).removeAlpha().raw().toBuffer()
      const over = await sharp(Buffer.from(svg('')), { unlimited: true, limitInputPixels: false }).png().toBuffer()
      return sharp(base, { limitInputPixels: false }).composite([{ input: over, limitInputPixels: false }]).removeAlpha().raw().toBuffer()
    },
  }
}
