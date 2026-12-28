/*
 * A meter in the corner of the Location map, for trying it on a TV or a weak device: frames a second,
 * the average and the worst frame of the last half second, the draws and triangles of the last frame,
 * how much of the screen's resolution the canvas draws at, the quality tier, and the graphics chip. It shows only with
 * `?fps` in the address; its figures are also on window.__mapStats, for scripts.
 */
export function startMeter({ stats, scale, tier, gpu = '' }) {
  const el = document.createElement('div')
  el.setAttribute('aria-hidden', 'true')
  el.style.cssText =
    'position:fixed;left:8px;top:64px;z-index:200;pointer-events:none;padding:6px 9px;border-radius:6px;background:rgba(0,0,0,.72);color:#9ef59e;font:600 12px/1.45 ui-monospace,Menlo,monospace;white-space:pre'
  document.body.append(el)
  let frame = 0
  let last = performance.now()
  let from = last
  const times = []
  const tick = (now) => {
    frame = requestAnimationFrame(tick)
    times.push(now - last)
    last = now
    if (now - from < 500) return
    const ms = times.reduce((s, t) => s + t, 0) / times.length
    const worst = Math.max(...times)
    const s = stats() ?? {}
    const out = { fps: 1000 / ms, ms, worst, calls: s.calls ?? 0, tris: s.tris ?? 0, scale: scale(), tier, gpu }
    window.__mapStats = out
    el.textContent = `${out.fps.toFixed(0)} fps  ${ms.toFixed(1)} ms (worst ${worst.toFixed(0)})\n${out.calls} draws  ${(out.tris / 1e6).toFixed(2)}M tris\nres ${(out.scale * 100).toFixed(0)}%  ${tier}${gpu ? `\n${gpu.slice(0, 48)}` : ''}`
    times.length = 0
    from = now
  }
  frame = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(frame)
    el.remove()
    delete window.__mapStats
  }
}
