/* =====================================================================
   scene.js — custom WebGL scene on top of MapLibre
     • buildings with procedural glass/window facades (custom 3D layer)
     • instanced 3D trees in four species, dense and varied
     • long soft sun shadows (mask pass + blurred multiply)
     • water with depth (distance-to-shore field) and smooth slow waves
   Uses globals from index.html: map, C, CONFIG, fetchTile, tilesAround
   Geometry lives in a local metre frame centred on the project
   (x = east, y = north, z = up) for float precision.
   ===================================================================== */
// The Mira Road 3D city (mira-road-3d-map/scene.js, Dec 2026), as a module: the page's globals (map,
// C, CONFIG, fetchTile, tilesAround) come in as imports and a parameter, and what the page read from
// window (the ground, the sun, the traffic) comes back from build(). Its own layers go in under
// `before`, the reserve's (our towers stand on top of the city).
import earcutLib from 'earcut'
import { MercatorCoordinate } from '../maplibre'
import { C, CONFIG } from './config'
import { fetchTile, tilesAround } from './tiles'

const maplibregl = { MercatorCoordinate }

export function createCity(map, { before, clear = () => false, casters = [] } = {}) {
  const api = {};
  // sun: changeable at run time (debug panel) → window.sceneSun.set(...)
  let SUN_AZ, SUN_ALT, SHADOW_K, SHADOW_DIR, SUN_VEC;
  function setSunVars(azDeg, altDeg) {
    SUN_AZ = azDeg * Math.PI / 180;
    SUN_ALT = Math.max(2, altDeg) * Math.PI / 180;           // shadows need the sun above the horizon
    SHADOW_K = 1 / Math.tan(SUN_ALT);
    SHADOW_DIR = [-Math.sin(SUN_AZ), -Math.cos(SUN_AZ)];
    SUN_VEC = [Math.sin(SUN_AZ) * Math.cos(SUN_ALT), Math.cos(SUN_AZ) * Math.cos(SUN_ALT), Math.sin(SUN_ALT)];
  }
  setSunVars(CONFIG.sun.azimuth, CONFIG.sun.altitude);
  // light colours (linear multipliers, white = the look the scene was tuned with)
  const SUNC = [1, 1, 1], AMBC = [1, 1, 1];
  const FOG = [0.66, 0.765, 0.84], FOG0 = FOG.slice();
  const CITY_R = CONFIG.shadowRadius, WATER_R = CONFIG.waterRadius;
  const TOWER_CLEAR = CONFIG.towerRadius + 14;

  const origin = maplibregl.MercatorCoordinate.fromLngLat(C);
  const S = origin.meterInMercatorCoordinateUnits();

  /* ================================================================ geometry helpers */
  function clipRing(ring, ext) { // Sutherland–Hodgman against the tile square, in tile units
    const edges = [p => p[0] >= 0, p => p[0] <= ext, p => p[1] >= 0, p => p[1] <= ext];
    const cut = [(a, b) => (0 - a[0]) / (b[0] - a[0]), (a, b) => (ext - a[0]) / (b[0] - a[0]), (a, b) => (0 - a[1]) / (b[1] - a[1]), (a, b) => (ext - a[1]) / (b[1] - a[1])];
    let out = ring;
    for (let e = 0; e < 4 && out.length; e++) {
      const inp = out; out = [];
      for (let i = 0; i < inp.length; i++) {
        const a = inp[(i + inp.length - 1) % inp.length], b = inp[i], ia = edges[e](a), ib = edges[e](b);
        if (ib) { if (!ia) { const t = cut[e](a, b); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } out.push(b); }
        else if (ia) { const t = cut[e](a, b); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      }
    }
    return out;
  }
  // rings in local metres; each point is [x, y, tileX, tileY]; open rings (no repeated end point)
  function featureRings(t, f, ext, clip) {
    const n = 2 ** t.z;
    return f.loadGeometry().map(ring => {
      let pts = ring.map(p => [p.x, p.y]);
      if (clip) {
        if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
        pts = clipRing(pts, ext);
      }
      return pts.map(([px, py]) => [((t.x + px / ext) / n - origin.x) / S, -((t.y + py / ext) / n - origin.y) / S, px, py]);
    });
  }
  const shoelace = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
  function classify(rings) { // → [[outer, ...holes], ...]  (MVT: first ring's winding marks outers)
    const polys = []; let cur = null, outerSign;
    for (const r of rings) {
      if (r.length < 3) continue;
      const a = shoelace(r); if (!a) continue;
      if (outerSign === undefined) outerSign = Math.sign(a);
      if (Math.sign(a) === outerSign) { cur = [r]; polys.push(cur); } else if (cur) cur.push(r);
    }
    return polys;
  }
  const area = r => Math.abs(shoelace(r));
  function pip(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inPoly(x, y, poly) { if (!pip(x, y, poly[0])) return false; for (let i = 1; i < poly.length; i++) if (pip(x, y, poly[i])) return false; return true; }
  function bbox(ring) { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of ring) { if (p[0] < a) a = p[0]; if (p[1] < b) b = p[1]; if (p[0] > c) c = p[0]; if (p[1] > d) d = p[1]; } return [a, b, c, d]; }
  function hull(pts) {
    pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (pts.length < 3) return pts;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }
  function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const idHash = id => { const s = Math.sin(id * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
  const nearTower = ring => ring.some(p => Math.hypot(p[0], p[1]) < TOWER_CLEAR || clear(p[0], p[1]));

  class Grid {
    constructor(cell) { this.cell = cell; this.m = new Map(); }
    key(ix, iy) { return ix * 100003 + iy; }
    insert(b, item, clampR = Infinity) {
      const c = this.cell, lim = Math.ceil(clampR / c);
      const x0 = Math.max(-lim, Math.floor(b[0] / c)), y0 = Math.max(-lim, Math.floor(b[1] / c));
      const x1 = Math.min(lim, Math.floor(b[2] / c)), y1 = Math.min(lim, Math.floor(b[3] / c));
      for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) {
        const k = this.key(ix, iy); let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push(item);
      }
    }
    at(x, y) { return this.m.get(this.key(Math.floor(x / this.cell), Math.floor(y / this.cell))) || []; }
  }
  const tick = () => new Promise(r => setTimeout(r, 0));

  /* ================================================================ data: water */
  async function loadWater(earcut) {
    const z = 12, tris = [];
    const tiles = await Promise.all(tilesAround(z, WATER_R).map(([x, y]) => fetchTile(z, x, y)));
    for (const t of tiles) {
      const L = t.vt.layers.water; if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i);
        if (f.type !== 3 || f.properties.class === 'swimming_pool') continue;
        for (const poly of classify(featureRings(t, f, L.extent, true))) {
          const flat = [], holes = [];
          poly.forEach((ring, ri) => { if (ri) holes.push(flat.length / 2); for (const p of ring) flat.push(p[0], p[1]); });
          for (const k of earcut(flat, holes, 2)) tris.push(flat[2 * k], flat[2 * k + 1]);
        }
      }
    }
    return new Float32Array(tris);
  }

  /* distance (m) from every water pixel to the nearest shore → depth look */
  const DF_N = 1536;
  function distanceField(tris) {
    const N = DF_N, R = WATER_R, cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.8;
    const px = x => (x + R) / (2 * R) * N, py = y => (R - y) / (2 * R) * N;
    for (let i = 0; i < tris.length; i += 6) {
      ctx.beginPath();
      ctx.moveTo(px(tris[i]), py(tris[i + 1])); ctx.lineTo(px(tris[i + 2]), py(tris[i + 3])); ctx.lineTo(px(tris[i + 4]), py(tris[i + 5]));
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    const img = ctx.getImageData(0, 0, N, N).data;
    const INF = 1e20, g = new Float64Array(N * N);
    for (let i = 0; i < N * N; i++) g[i] = img[i * 4] > 127 ? INF : 0;
    // Felzenszwalb squared EDT: columns then rows
    const f = new Float64Array(N), d = new Float64Array(N), v = new Int32Array(N), zz = new Float64Array(N + 1);
    const pass = (get, set) => {
      for (let q = 0; q < N; q++) f[q] = get(q);
      let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (let q = 1; q < N; q++) {
        let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < N; q++) { while (zz[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
      for (let q = 0; q < N; q++) set(q, d[q]);
    };
    for (let x = 0; x < N; x++) pass(q => g[q * N + x], (q, val) => { g[q * N + x] = val; });
    for (let y = 0; y < N; y++) pass(q => g[y * N + q], (q, val) => { g[y * N + q] = val; });
    const mPerPx = 2 * R / N, out = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) out[i] = Math.min(255, Math.sqrt(g[i]) * mPerPx / 800 * 255);   // 0..800 m
    return out;
  }

  /* ================================================================ data: city */
  const ROAD_HW = { motorway: 14, trunk: 12, primary: 10, secondary: 8, tertiary: 6.5, minor: 4.5, service: 3, rail: 4, transit: 4, track: 2, path: 1.2 };
  const STREET_TREE = new Set(['primary', 'secondary', 'tertiary', 'minor']);

  async function loadCity() {
    const z = 14;
    const tiles = await Promise.all(tilesAround(z, CITY_R + 300).map(([x, y]) => fetchTile(z, x, y)));
    const buildings = [], greens = [], resid = [], roads = [], ids = new Set();
    for (const t of tiles) {
      const ly = t.vt.layers, B = ly.building;
      if (B) for (let i = 0; i < B.length; i++) {
        const f = B.feature(i), p = f.properties;
        if (f.type !== 3 || p.hide_3d) continue;
        const id = f.id;
        const h = Math.min(250, (p.render_height || 0) > 6 ? p.render_height : 8 + 4 * (Number(id || 0) % 6)); // same rule as the style
        const minH = p.render_min_height || 0;
        if (id != null) ids.add(id);
        for (const poly of classify(featureRings(t, f, B.extent, true))) {
          if (area(poly[0]) > 60000) continue;                      // not a real building footprint
          buildings.push({ rings: poly, h, minH, id, seed: idHash(Number(id || i)), custom: id != null, tower: nearTower(poly[0]) });
        }
      }
      const pushPolys = (L, pick) => { if (L) for (let i = 0; i < L.length; i++) {
        const f = L.feature(i); if (f.type !== 3) continue;
        const d = pick(f.properties); if (!d) continue;
        for (const poly of classify(featureRings(t, f, L.extent, true))) d.list.push({ poly, density: d.density, kind: d.kind });
      } };
      pushPolys(ly.landcover, p => {
        if (['pitch', 'playground', 'golf_course', 'track'].includes(p.subclass)) return null;
        if (['wood', 'forest'].includes(p.class)) return { list: greens, density: 32, kind: 'wood' };
        if (p.class === 'wetland') return { list: greens, density: 45, kind: 'wood' };
        if (p.class === 'scrub') return { list: greens, density: 90, kind: 'park' };
        if (p.class === 'grass') return { list: greens, density: ['park', 'garden'].includes(p.subclass) ? 70 : 170, kind: 'park' };
        return null;
      });
      pushPolys(ly.park, () => ({ list: greens, density: 70, kind: 'park' }));
      pushPolys(ly.landuse, p => {
        if (p.class === 'residential') return { list: resid, density: 230, kind: 'yard' };
        if (['school', 'university', 'college', 'hospital', 'cemetery', 'kindergarten'].includes(p.class)) return { list: resid, density: 150, kind: 'yard' };
        return null;
      });
      const T = ly.transportation;
      if (T) for (let i = 0; i < T.length; i++) {
        const f = T.feature(i), p = f.properties;
        if (f.type !== 2 || !(p.class in ROAD_HW)) continue;
        for (const line of featureRings(t, f, T.extent, false)) roads.push({ line, hw: ROAD_HW[p.class], cls: p.class, tunnel: p.brunnel === 'tunnel', oneway: p.oneway | 0, ext: T.extent, street: STREET_TREE.has(p.class) && !p.brunnel && !p.ramp });
      }
    }
    return { buildings, greens, resid, roads, ids };
  }

  /* ================================================================ terrain (hills of SGNP etc.) */
  // Real elevation from open terrarium DEM tiles. Only ground above `base` metres rises, with a soft
  // knee (h²/(h+30)), so the flat city, roads and coast stay exactly where the 2D map draws them.
  const TER = Object.assign({ base: 22, exaggeration: 1.15, radius: 10000, farRadius: 28000 }, CONFIG.terrain || {});
  const TG = 30;                                         // grid spacing, metres
  const TN = Math.round(2 * TER.radius / TG) + 1;        // grid points per side
  let ground = null;                                     // lifted height grid (Float32Array TN*TN), row 0 = south
  function groundZ(x, y) {
    if (!ground) return 0;
    const fx = (x + TER.radius) / TG, fy = (y + TER.radius) / TG, ix = Math.floor(fx), iy = Math.floor(fy);
    if (ix < 0 || iy < 0 || ix >= TN - 1 || iy >= TN - 1) return 0;
    const u = fx - ix, v = fy - iy, i = iy * TN + ix, g = ground;
    const a = g[i], b = g[i + 1], c = g[i + TN], d = g[i + TN + 1];
    if (Math.abs(a - d) < Math.abs(b - c)) return u >= v ? a + (b - a) * u + (d - b) * v : a + (d - c) * u + (c - a) * v;
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  const ringGround = ring => { let m = Infinity; for (const p of ring) m = Math.min(m, groundZ(p[0], p[1])); return m === Infinity ? 0 : m; };

  // Two height grids share one DEM: a detailed near grid (TG m, ±TER.radius) that buildings, trees and roads
  // sit on, and a coarser far grid out to FAR_R so the whole national park + hills along routes rise too.
  const FAR_R = TER.farRadius || 28000, FAR_G = 90, NEAR_CUT = TER.radius - 400;

  async function loadDEM(radius) {
    const z = 12, n = 2 ** z, tiles = new Map();
    await Promise.all(tilesAround(z, radius + 600).map(async ([x, y]) => {
      try {
        const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
        if (!r.ok) return;
        const bm = await createImageBitmap(await r.blob());
        const cv = document.createElement('canvas'); cv.width = cv.height = 256;
        const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bm, 0, 0);
        const d = ctx.getImageData(0, 0, 256, 256).data, e = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) e[i] = Math.max(0, Math.min(520, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768));
        tiles.set(x + ',' + y, e);
      } catch (err) { console.warn('[terrain] tile', x, y, err); }
    }));
    if (!tiles.size) return null;
    const pix = (px, py) => { const t = tiles.get((px >> 8) + ',' + (py >> 8)); return t ? t[(py & 255) * 256 + (px & 255)] : 0; };
    return (x, y) => {                                   // bilinear elevation at local metres
      const mx = (origin.x + x * S) * n * 256 - 0.5, my = (origin.y - y * S) * n * 256 - 0.5;
      const px = Math.floor(mx), py = Math.floor(my), u = mx - px, v = my - py;
      return (pix(px, py) * (1 - u) + pix(px + 1, py) * u) * (1 - v) + (pix(px, py + 1) * (1 - u) + pix(px + 1, py + 1) * u) * v;
    };
  }
  function buildGrid(sample, R, G, fadeFrom) {
    const N = Math.round(2 * R / G) + 1, raw = new Float32Array(N * N);
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) raw[iy * N + ix] = sample(-R + ix * G, -R + iy * G);
    // 3×3 median (kills DEM spikes) then a light blur (smooth, natural slopes)
    const med = new Float32Array(N * N), w = new Float32Array(9);
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) w[k++] = raw[Math.min(N - 1, Math.max(0, iy + dy)) * N + Math.min(N - 1, Math.max(0, ix + dx))];
      w.sort(); med[iy * N + ix] = w[4];
    }
    for (let iy = 1; iy < N - 1; iy++) for (let ix = 1; ix < N - 1; ix++) {
      const i = iy * N + ix;
      raw[i] = med[i] * 0.4 + (med[i - 1] + med[i + 1] + med[i - N] + med[i + N]) * 0.1 + (med[i - N - 1] + med[i - N + 1] + med[i + N - 1] + med[i + N + 1]) * 0.05;
    }
    // lift: flat land stays at 0, hills rise with a soft knee; optional fade at the outer edge
    const lifted = new Float32Array(N * N);
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) {
      const d = Math.hypot(-R + ix * G, -R + iy * G);
      const f = fadeFrom < R ? 1 - Math.min(1, Math.max(0, (d - fadeFrom) / (0.97 * R - fadeFrom))) : 1;
      const h = Math.max(0, raw[iy * N + ix] - TER.base);
      lifted[iy * N + ix] = h * h / (h + 30) * TER.exaggeration * f * f * (3 - 2 * f);
    }
    return { lifted, N, R, G, water: new Float32Array(N * N) };
  }
  // lakes / reservoirs up in the hills (Tulsi, Vihar, Powai…): mark them and make their surface flat
  async function maskWater(grid, z) {
    const { N, R, G, lifted } = grid;
    const tiles = await Promise.all(tilesAround(z, R).map(([x, y]) => fetchTile(z, x, y).catch(() => null)));
    const cv = document.createElement('canvas'); cv.width = cv.height = N;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff';
    const px = x => (x + R) / G + 0.5, py = y => (R - y) / G + 0.5;
    for (const t of tiles) {
      const L = t && t.vt.layers.water; if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i); if (f.type !== 3 || f.properties.class === 'swimming_pool') continue;
        ctx.beginPath();
        for (const ring of featureRings(t, f, L.extent, true)) {
          ring.forEach((p, k) => k ? ctx.lineTo(px(p[0]), py(p[1])) : ctx.moveTo(px(p[0]), py(p[1]))); ctx.closePath();
        }
        ctx.fill('evenodd');
      }
    }
    const d = ctx.getImageData(0, 0, N, N).data, m = grid.water;
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) m[iy * N + ix] = d[((N - 1 - iy) * N + ix) * 4] / 255;
    // flatten each lake towards its lowest nearby surface level
    for (let pass = 0; pass < 4; pass++) {
      const src = lifted.slice();
      for (let iy = 2; iy < N - 2; iy++) for (let ix = 2; ix < N - 2; ix++) {
        const i = iy * N + ix; if (m[i] < 0.5 || src[i] <= 0) continue;
        let lo = src[i];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const j = i + dy * N + dx; if (m[j] >= 0.5 && src[j] < lo) lo = src[j]; }
        lifted[i] = lo;
      }
    }
  }
  async function loadTerrain() {
    const sample = await loadDEM(FAR_R);
    if (!sample) return null;
    const near = buildGrid(sample, TER.radius, TG, Infinity);
    const far = buildGrid(sample, FAR_R, FAR_G, 0.86 * FAR_R);
    await Promise.all([maskWater(near, 12), maskWater(far, 11)]);
    return { lifted: near.lifted, near, far };
  }

  /* ---- roads over the hills: carve a smooth road bed, then drape the road surface onto it ---- */
  const DRAPE = { motorway: 2, trunk: 2, primary: 2, secondary: 1, tertiary: 0, minor: 0, service: 0 };
  // major roads beyond the detailed city tiles (z12), so roads across distant hills are draped too
  async function loadOuterRoads() {
    const z = 12, lim = CITY_R + 300, out = [];
    out.flow = [];                                    // whole major-road lines for the moving traffic dashes
    const tiles = await Promise.all(tilesAround(z, TER.radius).map(([x, y]) => fetchTile(z, x, y)));
    for (const t of tiles) {
      const T = t.vt.layers.transportation; if (!T) continue;
      for (let i = 0; i < T.length; i++) {
        const f = T.feature(i), p = f.properties;
        if (f.type !== 2 || !['motorway', 'trunk', 'primary', 'secondary'].includes(p.class)) continue;
        for (const line of featureRings(t, f, T.extent, false)) {
          if (FLOW_CLS.has(p.class) && p.brunnel !== 'tunnel') out.flow.push({ line, oneway: p.oneway | 0, ext: T.extent });
          // keep only the parts outside the detailed area (z14 roads cover the inside)
          let run = [];
          for (const q of line) {
            if (Math.abs(q[0]) > lim || Math.abs(q[1]) > lim) run.push(q);
            else { if (run.length > 1) out.push({ line: run, hw: ROAD_HW[p.class], cls: p.class, tunnel: p.brunnel === 'tunnel' }); run = []; }
          }
          if (run.length > 1) out.push({ line: run, hw: ROAD_HW[p.class], cls: p.class, tunnel: p.brunnel === 'tunnel' });
        }
      }
    }
    return out;
  }
  function densify(line, step) {        // → [[x, y, distance along]]
    const out = [[line[0][0], line[0][1], 0]];
    for (let i = 1; i < line.length; i++) {
      const [x1, y1] = line[i - 1], [x2, y2] = line[i], len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.ceil(len / step)), u0 = out[out.length - 1][2];
      for (let k = 1; k <= n; k++) out.push([x1 + (x2 - x1) * k / n, y1 + (y2 - y1) * k / n, u0 + len * k / n]);
    }
    return out;
  }
  function carveRoads(lifted, roads) {
    const N = TN, R = TER.radius, orig = lifted.slice(), W = new Float32Array(N * N);
    const zAt = (x, y) => {
      const fx = (x + R) / TG, fy = (y + R) / TG, ix = Math.floor(fx), iy = Math.floor(fy);
      if (ix < 0 || iy < 0 || ix >= N - 1 || iy >= N - 1) return 0;
      const u = fx - ix, v = fy - iy, i = iy * N + ix;
      return (orig[i] * (1 - u) + orig[i + 1] * u) * (1 - v) + (orig[i + N] * (1 - u) + orig[i + N + 1] * u) * v;
    };
    for (const r of roads) {
      if (r.tunnel || !(r.cls in DRAPE)) continue;
      const pts = densify(r.line, 15), z = pts.map(p => zAt(p[0], p[1]));
      if (Math.max(...z) < 0.3) continue;
      // road profile: cut through bumps (running min) and keep gradients gentle (smoothing)
      let a = z.map((_, i) => { let m = Infinity; for (let k = -4; k <= 4; k++) m = Math.min(m, z[Math.min(z.length - 1, Math.max(0, i + k))]); return m; });
      for (let pass = 0; pass < 2; pass++) a = a.map((_, i) => { let sm = 0, n = 0; for (let k = -8; k <= 8; k++) { const j = i + k; if (j >= 0 && j < a.length) { sm += a[j]; n++; } } return sm / n; });
      const inner = r.hw + 6, outer = r.hw + 55;
      for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], z1 = a[i - 1], z2 = a[i];
        const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1;
        const ix0 = Math.max(0, Math.floor((Math.min(x1, x2) - outer + R) / TG)), ix1 = Math.min(N - 1, Math.ceil((Math.max(x1, x2) + outer + R) / TG));
        const iy0 = Math.max(0, Math.floor((Math.min(y1, y2) - outer + R) / TG)), iy1 = Math.min(N - 1, Math.ceil((Math.max(y1, y2) + outer + R) / TG));
        for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
          const x = -R + ix * TG, y = -R + iy * TG;
          const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2));
          const d = Math.hypot(x - x1 - dx * t, y - y1 - dy * t);
          if (d >= outer) continue;
          const k = iy * N + ix, e = Math.min(1, Math.max(0, (d - inner) / (outer - inner))), w = 1 - e * e * (3 - 2 * e);
          if (w <= W[k]) continue;
          W[k] = w;
          lifted[k] = orig[k] + (z1 + (z2 - z1) * t - orig[k]) * w;
        }
      }
    }
  }
  // road surface strips that follow the terrain (left edge, centre, right edge per sample)
  function roadRibbons(roads) {
    const V = [], I = [];
    const strip = run => {
      const base = V.length / 9;
      for (let i = 0; i < run.length; i++) {
        const p = run[i], a = run[Math.max(0, i - 1)], b = run[Math.min(run.length - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
        for (const side of [-1, 0, 1]) {
          const x = p[0] - ty * p.hw * side, y = p[1] + tx * p.hw * side;
          V.push(x, y, groundZ(x, y) + 0.35, side, p[2], p.hw, p.kind, 0, 0);
        }
      }
      for (let i = 0; i < run.length - 1; i++) {
        const o = base + i * 3;
        I.push(o, o + 3, o + 1, o + 1, o + 3, o + 4, o + 1, o + 4, o + 2, o + 2, o + 4, o + 5);
      }
    };
    for (const r of roads) {
      if (r.tunnel || !(r.cls in DRAPE)) continue;
      const pts = densify(r.line, 6);
      for (const p of pts) { p.g = Math.hypot(p[0], p[1]) < NEAR_CUT - 60 ? groundZ(p[0], p[1]) : 0; p.hw = r.hw; p.kind = DRAPE[r.cls]; }
      let run = [];
      for (let i = 0; i < pts.length; i++) {
        const on = pts[i].g > 0.05 || (i > 0 && pts[i - 1].g > 0.05) || (i < pts.length - 1 && pts[i + 1].g > 0.05);
        if (on) run.push(pts[i]); else { if (run.length > 1) strip(run); run = []; }
      }
      if (run.length > 1) strip(run);
    }
    return { v: new Float32Array(V), i: new Uint32Array(I) };
  }

  // mesh of everything that rises above the plain: pos3, nrm3, sun visibility, water
  // part 'near' keeps cells inside NEAR_CUT; part 'far' keeps cells outside it (one cell overlap, tucked 2.5 m lower)
  function terrainMesh(grid, part) {
    const { lifted: g, N, R, G, water } = grid;
    const use = new Int32Array(N * N).fill(-1), V = [], I = [];
    const sx = Math.sin(SUN_AZ), sy = Math.cos(SUN_AZ), rise = Math.tan(SUN_ALT) * G, steps = Math.ceil(1600 / G);
    const vert = i => {
      if (use[i] >= 0) return use[i];
      const ix = i % N, iy = (i / N) | 0, x = -R + ix * G, y = -R + iy * G;
      let z = g[i];
      const zl = g[iy * N + Math.max(0, ix - 1)], zr = g[iy * N + Math.min(N - 1, ix + 1)];
      const zd = g[Math.max(0, iy - 1) * N + ix], zu = g[Math.min(N - 1, iy + 1) * N + ix];
      let nx = (zl - zr) / (2 * G), ny = (zd - zu) / (2 * G), nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      // cast shadows: march towards the sun over the height grid
      let block = 0;
      for (let k = 2; k <= steps; k++) {
        const qx = Math.round(ix + sx * k), qy = Math.round(iy + sy * k);
        if (qx < 0 || qy < 0 || qx >= N || qy >= N) break;
        const over = g[qy * N + qx] - (z + k * rise);
        if (over > block) block = over;
      }
      const lit = 1 - Math.min(1, Math.max(0, block / 14));
      if (part === 'far' && Math.hypot(x, y) < NEAR_CUT + 2 * G) z -= 2.5;
      V.push(x, y, z, nx, ny, nz, lit, water[i]);
      return (use[i] = V.length / 8 - 1);
    };
    for (let iy = 0; iy < N - 1; iy++) for (let ix = 0; ix < N - 1; ix++) {
      const i = iy * N + ix;
      if (Math.max(g[i], g[i + 1], g[i + N], g[i + N + 1]) < 0.15) continue;
      const r = Math.hypot(-R + (ix + 0.5) * G, -R + (iy + 0.5) * G);
      if (part === 'near' ? r > NEAR_CUT : r < NEAR_CUT - G) continue;
      const a = vert(i), b = vert(i + 1), c = vert(i + N), d = vert(i + N + 1);
      // split along the shorter-height diagonal → no zig-zag ridges
      if (Math.abs(g[i] - g[i + N + 1]) < Math.abs(g[i + 1] - g[i + N])) I.push(a, b, d, a, d, c); else I.push(a, b, c, b, d, c);
    }
    return { v: V, i: I };
  }
  function terrainMeshes(T) {                     // near + far merged into one draw
    const a = terrainMesh(T.near, 'near'), b = terrainMesh(T.far, 'far'), off = a.v.length / 8;
    const v = new Float32Array(a.v.length + b.v.length); v.set(a.v); v.set(b.v, a.v.length);
    const i = new Uint32Array(a.i.length + b.i.length); i.set(a.i); for (let k = 0; k < b.i.length; k++) i[a.i.length + k] = b.i[k] + off;
    return { v, i };
  }

  /* ================================================================ trees */
  // species: 0 broadleaf (round), 1 tall (oval), 2 conifer (cone), 3 palm
  const MIX = { street: [0.55, 0.25, 0.0, 0.2], park: [0.58, 0.15, 0.1, 0.17], wood: [0.72, 0.2, 0.08, 0.0], yard: [0.48, 0.18, 0.04, 0.3] };
  function makeTrees(city, waterTris) {
    const rand = mulberry32(20261208);
    const bGrid = new Grid(40);
    for (const b of city.buildings) { b.bb = bbox(b.rings[0]); bGrid.insert(b.bb, b, CITY_R); }
    const rGrid = new Grid(40);
    for (const r of city.roads.concat(city.outerRoads || [])) for (let i = 1; i < r.line.length; i++) {
      const [x1, y1] = r.line[i - 1], [x2, y2] = r.line[i], s = [x1, y1, x2, y2, r.hw];
      rGrid.insert([Math.min(x1, x2) - r.hw, Math.min(y1, y2) - r.hw, Math.max(x1, x2) + r.hw, Math.max(y1, y2) + r.hw], s, (CONFIG.limits.boundsKm + 1) * 1000);
    }
    const wGrid = new Grid(80);
    for (let i = 0; i < waterTris.length; i += 6) {
      const tri = waterTris.subarray(i, i + 6);
      wGrid.insert([Math.min(tri[0], tri[2], tri[4]), Math.min(tri[1], tri[3], tri[5]), Math.max(tri[0], tri[2], tri[4]), Math.max(tri[1], tri[3], tri[5])], tri, CITY_R);
    }
    const inTri = (x, y, t) => {
      const d1 = (x - t[2]) * (t[1] - t[3]) - (t[0] - t[2]) * (y - t[3]);
      const d2 = (x - t[4]) * (t[3] - t[5]) - (t[2] - t[4]) * (y - t[5]);
      const d3 = (x - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (y - t[1]);
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    };
    const segDist = (x, y, s) => {
      const dx = s[2] - s[0], dy = s[3] - s[1], l = dx * dx + dy * dy;
      const k = l ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / l)) : 0;
      return Math.hypot(x - s[0] - k * dx, y - s[1] - k * dy);
    };
    const blocked = (x, y, r) => {
      for (const b of bGrid.at(x, y)) if (x > b.bb[0] - r && x < b.bb[2] + r && y > b.bb[1] - r && y < b.bb[3] + r &&
        (pip(x, y, b.rings[0]) || pip(x + r, y, b.rings[0]) || pip(x - r, y, b.rings[0]) || pip(x, y + r, b.rings[0]) || pip(x, y - r, b.rings[0]))) return true;
      for (const s of rGrid.at(x, y)) if (segDist(x, y, s) < s[4] + 1) return true;
      for (const t of wGrid.at(x, y)) if (inTri(x, y, t)) return true;
      return false;
    };
    const pickSpecies = kind => { const m = MIX[kind]; let u = rand(); for (let i = 0; i < 4; i++) { if ((u -= m[i]) < 0) return i; } return 0; };

    const trees = [];
    const tryTree = (x, y, kind, hill = false) => {
      const d = Math.hypot(x, y);
      if (!hill) {
        if (d > CITY_R || d < TOWER_CLEAR + 12 || clear(x, y)) return false;
        if (d > CITY_R * 0.65 && rand() < (d - CITY_R * 0.65) / (CITY_R * 0.35) * 0.6) return false;
      }
      const sp = pickSpecies(kind), big = hill ? 1.45 + rand() * 0.5 : kind === 'wood' ? 1.15 : 1;
      let r, h;
      if (sp === 0) { r = (2.6 + rand() * 2.8) * big; h = 2 * r + 1.5 + rand() * 4; }
      else if (sp === 1) { r = (1.9 + rand() * 1.4) * big; h = 8 + rand() * 7; }
      else if (sp === 2) { r = 1.8 + rand() * 1.3; h = 7 + rand() * 6; }
      else { r = 2.3 + rand() * 1.0; h = 8 + rand() * 6; }
      if (blocked(x, y, sp === 3 ? 0.8 : r * 0.55)) return false;
      trees.push({ x, y, r, h, seed: rand(), sp });
      return true;
    };

    for (const rd of city.roads) {
      if (!rd.street) continue;
      const L = rd.line;
      for (let i = 1; i < L.length; i++) {
        const [x1, y1] = L[i - 1], [x2, y2] = L[i], len = Math.hypot(x2 - x1, y2 - y1);
        if (!len || Math.hypot(x1, y1) > CITY_R + 100) continue;
        const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
        for (let s = rand() * 8; s < len; s += 7.5 + rand() * 5) {
          const k = s / len, px = x1 + (x2 - x1) * k, py = y1 + (y2 - y1) * k;
          for (const side of [-1, 1]) if (rand() < 0.85) {
            const off = rd.hw + 2.8 + rand() * 1.8;
            tryTree(px + nx * off * side, py + ny * off * side, 'street');
          }
        }
      }
    }
    for (const g of [...city.greens, ...city.resid]) {
      const bb = bbox(g.poly[0]);
      if (bb[2] < -CITY_R || bb[0] > CITY_R || bb[3] < -CITY_R || bb[1] > CITY_R) continue;
      const want = Math.min(5000, Math.round(area(g.poly[0]) / g.density));
      for (let i = 0, tries = 0; i < want && tries < want * 4; tries++) {
        const x = bb[0] + rand() * (bb[2] - bb[0]), y = bb[1] + rand() * (bb[3] - bb[1]);
        if (!inPoly(x, y, g.poly)) continue;
        i++;
        if (tryTree(x, y, g.kind) && rand() < 0.55) {            // small natural clumps
          for (let c = 0, n = 1 + Math.floor(rand() * 3); c < n; c++) {
            const a = rand() * Math.PI * 2, dd = 3 + rand() * 4;
            if (inPoly(x + Math.cos(a) * dd, y + Math.sin(a) * dd, g.poly)) tryTree(x + Math.cos(a) * dd, y + Math.sin(a) * dd, g.kind);
          }
        }
      }
    }
    // groves on all remaining open land: value-noise density so trees cluster naturally
    const gh = (ix, iy) => { const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453; return s - Math.floor(s); };
    const grove = (x, y) => {
      const c = 140, fx = x / c, fy = y / c, ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy;
      const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      return (gh(ix, iy) * (1 - su) + gh(ix + 1, iy) * su) * (1 - sv) + (gh(ix, iy + 1) * (1 - su) + gh(ix + 1, iy + 1) * su) * sv;
    };
    const openWant = Math.round(Math.PI * CITY_R * CITY_R / CONFIG.openLandDensity);
    for (let i = 0; i < openWant; i++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * CITY_R, x = Math.cos(a) * d, y = Math.sin(a) * d;
      const g = grove(x, y);
      if (rand() > g * g * 1.6) continue;
      tryTree(x, y, g > 0.7 ? 'wood' : 'yard');
    }
    // hillside forest (SGNP slopes etc.) wherever the ground rises
    const hillStart = trees.length;
    // (reaches the camera bounds so hills you can fly close to are never bare)
    const HILL_R = (CONFIG.limits.boundsKm + 1) * 1000, hillWant = Math.round(Math.PI * HILL_R * HILL_R / 110);
    for (let i = 0, n = 0; i < hillWant && n < (CONFIG.hillTrees || 16000); i++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * HILL_R, x = Math.cos(a) * d, y = Math.sin(a) * d;
      const gz = groundZ(x, y);
      if (gz < 1.5 || rand() > Math.min(1, gz / 8)) continue;
      if (tryTree(x, y, 'wood', true)) n++;
    }
    if (trees.length > CONFIG.maxTrees) {
      const hillN = trees.length - hillStart, keep = trees.splice(hillStart, hillN);
      for (let i = trees.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [trees[i], trees[j]] = [trees[j], trees[i]]; }
      trees.length = Math.max(0, CONFIG.maxTrees - keep.length);
      trees.push(...keep);
    }
    return trees;
  }

  /* ================================================================ meshes */
  function buildingMesh(buildings, earcut) {
    const V = [], I = [];
    let gz = 0;
    const vert = (x, y, z, nx, ny, nz, u, bh, seed) => { V.push(x, y, z, nx, ny, nz, u, bh, seed, gz); return V.length / 10 - 1; };
    for (const b of buildings) {
      if (!b.custom || b.tower) continue;
      const h = b.h, z0 = b.minH; gz = b.gz || 0;
      b.rings.forEach((ring, ri) => {
        const a = shoelace(ring), flip = (ri === 0 ? a < 0 : a > 0) ? -1 : 1;
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i], q = ring[(i + 1) % ring.length];
          // skip walls lying on the tile border (the neighbouring tile continues the building)
          if ((p[2] <= 0 && q[2] <= 0) || (p[2] >= 4096 && q[2] >= 4096) || (p[3] <= 0 && q[3] <= 0) || (p[3] >= 4096 && q[3] >= 4096)) continue;
          const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
          if (len < 0.05) continue;
          const tx = dx / len, ty = dy / len, nx = ty * flip, ny = -tx * flip;
          const u0 = p[0] * tx + p[1] * ty, u1 = u0 + len;                   // world-aligned window columns
          const a0 = vert(p[0], p[1], z0, nx, ny, 0, u0, h, b.seed), a1 = vert(q[0], q[1], z0, nx, ny, 0, u1, h, b.seed);
          const a2 = vert(q[0], q[1], h, nx, ny, 0, u1, h, b.seed), a3 = vert(p[0], p[1], h, nx, ny, 0, u0, h, b.seed);
          I.push(a0, a1, a2, a0, a2, a3);
        }
      });
      const flat = [], holes = [];
      b.rings.forEach((ring, ri) => { if (ri) holes.push(flat.length / 2); for (const p of ring) flat.push(p[0], p[1]); });
      const base = V.length / 10;
      for (let k = 0; k < flat.length; k += 2) vert(flat[k], flat[k + 1], h, 0, 0, 1, 0, h, b.seed);
      for (const k of earcut(flat, holes, 2)) I.push(base + k);
    }
    return { v: new Float32Array(V), i: new Uint32Array(I) };
  }

  function icosphere() {
    const t = (1 + Math.sqrt(5)) / 2;
    let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    v = v.map(p => { const l = Math.hypot(...p); return p.map(c => c / l); });
    const mid = new Map(), m = (a, b) => {
      const k = a < b ? a + '_' + b : b + '_' + a; if (mid.has(k)) return mid.get(k);
      const p = v[a].map((c, i) => (c + v[b][i]) / 2), l = Math.hypot(...p); v.push(p.map(c => c / l)); mid.set(k, v.length - 1); return v.length - 1;
    };
    f = f.flatMap(([a, b, c]) => { const ab = m(a, b), bc = m(b, c), ca = m(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]; });
    return { v: new Float32Array(v.flatMap(p => [...p, ...p])), i: new Uint16Array(f.flat()) };
  }
  function cylinder(n) {
    const v = [], i = [];
    for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); v.push(c, s, 0, c, s, 0, c, s, 1, c, s, 0); }
    for (let k = 0; k < n; k++) { const a = 2 * k, b = 2 * ((k + 1) % n); i.push(a, b, b + 1, a, b + 1, a + 1); }
    return { v: new Float32Array(v), i: new Uint16Array(i) };
  }
  function cone(n) {
    const v = [], i = [];
    for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); v.push(c, s, 0, c * 0.8, s * 0.8, 0.6); }
    v.push(0, 0, 1, 0, 0, 1);
    for (let k = 0; k < n; k++) i.push(k, (k + 1) % n, n);
    return { v: new Float32Array(v), i: new Uint16Array(i) };
  }

  /* ================================================================ shadows */
  function shadowTriangles(city, trees) {
    // [x, y, r] a vertex: r the crown radius of the tree casting it, or less than 0 for a building (its
    // height, negated), so a shadow fades as what casts it does when that is only a pixel or two across
    // (see MASK_VS)
    const out = [];
    let castR = 0;
    const fan = h => { for (let i = 1; i < h.length - 1; i++) out.push(h[0][0], h[0][1], castR, h[i][0], h[i][1], castR, h[i + 1][0], h[i + 1][1], castR); };
    const cast = (ring, h0, h1, r = 0) => {
      castR = r;
      const ax = SHADOW_DIR[0] * h0 * SHADOW_K, ay = SHADOW_DIR[1] * h0 * SHADOW_K, bx = SHADOW_DIR[0] * h1 * SHADOW_K, by = SHADOW_DIR[1] * h1 * SHADOW_K;
      const pts = [];
      for (const p of ring) pts.push([p[0] + ax, p[1] + ay], [p[0] + bx, p[1] + by]);
      const hh = hull(pts); if (hh.length >= 3) fan(hh);
    };
    const lim = CITY_R + 200;
    for (const bd of city.buildings) {
      const p = bd.rings[0][0]; if (bd.tower || bd.gz > 1.5 || Math.abs(p[0]) > lim || Math.abs(p[1]) > lim) continue;
      cast(bd.rings[0], bd.minH, bd.h, -Math.max(bd.h, 6));
    }
    for (const t of trees) {
      if (t.gz > 1.5) continue;
      const cr = t.sp === 3 ? t.r * 0.9 : t.sp === 1 ? t.r * 0.7 : t.r * 0.85;
      const bottom = t.sp === 0 ? t.h - 2 * t.r * 0.92 : t.sp === 1 ? t.h - 2.9 * t.r : t.sp === 2 ? t.h * 0.22 : t.h * 0.9;
      const ring = []; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ring.push([t.x + Math.cos(a) * cr, t.y + Math.sin(a) * cr]); }
      cast(ring, Math.max(0.5, bottom), t.h, t.r);
    }
    // the reserve's own towers, podium and trees (World's `casters`: outlines in this frame, from h0 to
    // h1 m, r as above): on the ground under the city like every other shadow, so a building standing
    // in front of them hides them (the template's stand-in tower is gone)
    for (const c of casters) cast(c.ring, c.h0, c.h1, c.r);
    return new Float32Array(out);
  }

  /* ================================================================ WebGL helpers */
  function program(gl, vs, fs) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src.trim()); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, a = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i < n; i++) { const nm = gl.getActiveAttrib(p, i).name; a[nm] = gl.getAttribLocation(p, nm); }
    return { p, u, a };
  }
  function vao(gl) {
    if (gl.createVertexArray) return { make: () => gl.createVertexArray(), bind: v => gl.bindVertexArray(v) };
    const ext = gl.getExtension('OES_vertex_array_object');
    return { make: () => ext.createVertexArrayOES(), bind: v => ext.bindVertexArrayOES(v) };
  }
  // attrs: [[name, size, offsetFloats]], stride in floats
  function vbuf(gl, data) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; }
  function attrs(gl, prog, buf, stride, list, divisor = 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [name, size, off] of list) {
      const loc = prog.a[name]; if (loc === undefined || loc < 0) continue;
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4);
      if (gl.vertexAttribDivisor) gl.vertexAttribDivisor(loc, divisor);
    }
  }
  function flatGeometry(gl, V, prog, data, stride = 2, list = [['a_pos', 2, 0]]) {
    const v = V.make(); V.bind(v);
    const buf = vbuf(gl, data);
    attrs(gl, prog, buf, stride, list);
    V.bind(null);
    return { v, buf, count: data.length / stride };
  }
  const SHADOW_ATTRS = [3, [['a_pos', 2, 0], ['a_r', 1, 2]]];
  function localMatrix(args) {
    const M = args?.defaultProjectionData?.mainMatrix || args?.modelViewProjectionMatrix || args;
    const o = new Float32Array(16);
    for (let r = 0; r < 4; r++) {
      o[r] = M[r] * S; o[4 + r] = -M[4 + r] * S; o[8 + r] = M[8 + r] * S;
      o[12 + r] = M[r] * origin.x + M[4 + r] * origin.y + M[12 + r];
    }
    return o;
  }
  function centreW(m) {
    const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
    const x = (c.x - origin.x) / S, y = -(c.y - origin.y) / S;
    return m[3] * x + m[7] * y + m[15];
  }
  function viewVec() {
    const b = map.getBearing() * Math.PI / 180, p = map.getPitch() * Math.PI / 180;
    return [-Math.sin(b) * Math.sin(p), -Math.cos(b) * Math.sin(p), Math.cos(p)];
  }
  const FULLSCREEN = new Float32Array([-1, -1, 3, -1, -1, 3]);

  /* ================================================================ water layer */
  const WATER_VS = `
    attribute vec2 a_pos; uniform mat4 u_matrix; varying vec2 v_pos; varying float v_w;
    void main(){ v_pos = a_pos; gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0); v_w = gl_Position.w; }`;
  const WATER_FS = `
    precision highp float;
    uniform float u_time, u_radius, u_wc, u_mpp; uniform vec3 u_sun, u_view, u_fog, u_sunc, u_ambc; uniform sampler2D u_df;
    varying vec2 v_pos; varying float v_w;
    // how many metres of water one pixel covers here (u_mpp at the middle of the view, more further off)
    float foot;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * noise(p); p = p * 2.03 + vec2(3.1, 1.7); a *= 0.5; } return s; }
    // smooth swell height: layered noise drifting slowly in different directions (no regular lattice).
    // A layer whose ripples are smaller than a few pixels here is left out: seen from high up, the 10 m
    // ripples each caught the sun in a pixel of its own, and the water sparkled with white specks
    float swell(vec2 p){
      vec2 w = vec2(u_time * 0.016, u_time * 0.010);
      return fbm(p * 0.016 + w) * 0.6 * (1.0 - smoothstep(12.0, 30.0, foot))
           + fbm(p * 0.041 - w * 1.6 + 3.7) * 0.3 * (1.0 - smoothstep(4.0, 11.0, foot))
           + fbm(p * 0.10 + vec2(w.y, -w.x) * 2.6 + 9.1) * 0.1 * (1.0 - smoothstep(1.5, 4.5, foot));
    }
    void main(){
      vec2 p = v_pos;
      foot = u_mpp * v_w / u_wc;
      // depth from the distance-to-shore field (0..800 m)
      float d = texture2D(u_df, vec2(0.5 + p.x / (2.0 * u_radius), 0.5 - p.y / (2.0 * u_radius))).r * 800.0;

      float e = 2.0, h = swell(p);
      vec2 g = vec2(swell(p + vec2(e, 0.0)) - h, swell(p + vec2(0.0, e)) - h) / e;
      float calm = mix(0.5, 1.0, smoothstep(5.0, 150.0, d));             // calmer near the shore
      vec3 n = normalize(vec3(-g * 22.0 * calm, 1.0));

      // depth colour ramp: pale shallows → turquoise → teal → deep blue-teal
      vec3 col = mix(vec3(0.63, 0.85, 0.78), vec3(0.26, 0.76, 0.77), smoothstep(0.0, 35.0, d));
      col = mix(col, vec3(0.12, 0.59, 0.68), smoothstep(60.0, 260.0, d));
      col = mix(col, vec3(0.06, 0.41, 0.54), smoothstep(280.0, 750.0, d));
      col *= 0.93 + 0.14 * h;                                              // swell shading

      // sky reflection (soft cloud patches) + broad sun sheen
      float cloud = smoothstep(0.35, 0.8, fbm(p * 0.0022 + vec2(u_time * 0.005, u_time * 0.003)));
      vec3 sky = mix(vec3(0.62, 0.78, 0.86), vec3(0.92, 0.95, 0.97), cloud);
      float fres = mix(0.05, 0.42, pow(1.0 - clamp(dot(n, u_view), 0.0, 1.0), 3.0));
      col = mix(col, sky, fres * (0.45 + 0.55 * cloud));
      vec3 hv = normalize(u_sun + u_view);
      col *= 0.65 * u_ambc + 0.35 * u_sunc;
      // (the sun's glint broadens and fades with distance, where it would only pick out single pixels)
      float shine = mix(36.0, 10.0, smoothstep(2.0, 12.0, foot));
      col += vec3(1.0, 0.97, 0.9) * u_sunc * pow(max(dot(n, hv), 0.0), shine) * mix(0.22, 0.08, smoothstep(2.0, 12.0, foot));

      // gentle shore foam line
      float foam = (1.0 - smoothstep(2.0, 14.0, d)) * (0.55 + 0.45 * sin(d * 0.5 - u_time * 1.1));
      col = mix(col, vec3(0.93, 0.95, 0.92), foam * 0.35);

      col = mix(col, u_fog, smoothstep(1.25, 3.2, v_w / u_wc) * 0.85);
      float a = 1.0 - smoothstep(u_radius * 0.72, u_radius * 0.98, length(p));
      gl_FragColor = vec4(col * a, a);
    }`;

  function waterLayer(tris, df) {
    let gl, prog, geo, V, tex, t0 = performance.now();
    return {
      id: 'water-shader', type: 'custom', renderingMode: '2d',
      onAdd(m, g) {
        gl = g; V = vao(gl); prog = program(gl, WATER_VS, WATER_FS); geo = flatGeometry(gl, V, prog, tris);
        tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, DF_N, DF_N, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, df);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      },
      render(g, args) {
        const m = localMatrix(args);
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u.u_matrix, false, m);
        gl.uniform1f(prog.u.u_time, (performance.now() - t0) / 1000);
        gl.uniform1f(prog.u.u_radius, WATER_R);
        gl.uniform1f(prog.u.u_wc, centreW(m));
        // metres a drawn pixel covers at the middle of the view
        gl.uniform1f(prog.u.u_mpp, mppAt(map.getZoom()) / (map.getPixelRatio ? map.getPixelRatio() : devicePixelRatio || 1));
        gl.uniform3fv(prog.u.u_sun, SUN_VEC);
        gl.uniform3fv(prog.u.u_view, viewVec());
        gl.uniform3fv(prog.u.u_fog, FOG); gl.uniform3fv(prog.u.u_sunc, SUNC); gl.uniform3fv(prog.u.u_ambc, AMBC);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog.u.u_df, 0);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        V.bind(geo.v); gl.drawArrays(gl.TRIANGLES, 0, geo.count); V.bind(null);
        map.triggerRepaint();
      },
    };
  }

  /* ================================================================ shadow layer */
  // a tree's crown radius on screen (px) below which it takes the colour of what lies under it (and its
  // shadow goes), and above which it is drawn in full: shared by TREE_VS and MASK_VS
  const TREE_PX = [0.9, 2.6];
  // the same for a building's height on screen (px): BLD_VS
  const BLD_PX = [2.0, 5.0];
  const MASK_VS = `
    attribute vec2 a_pos; attribute float a_r; uniform mat4 u_matrix; uniform float u_vph;
    varying vec2 v_pos; varying float v_w; varying float v_k;
    void main(){
      v_pos = a_pos; gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0); v_w = gl_Position.w;
      // a shadow goes as what casts it does (TREE_VS, BLD_VS): a crown or a building a pixel or two
      // across casts none, or its shadow was left on the ground as a blurred, flickering smudge
      vec2 c = gl_Position.xy / gl_Position.w;
      vec4 ex = u_matrix * vec4(a_pos + vec2(1.0, 0.0), 0.0, 1.0), ey = u_matrix * vec4(a_pos + vec2(0.0, 1.0), 0.0, 1.0);
      float ppm = max(length(ex.xy / ex.w - c), length(ey.xy / ey.w - c)) * 0.5 * u_vph;
      v_k = a_r > 0.0 ? smoothstep(${TREE_PX[0].toFixed(2)}, ${TREE_PX[1].toFixed(2)}, a_r * ppm)
          : a_r < 0.0 ? smoothstep(${BLD_PX[0].toFixed(2)}, ${BLD_PX[1].toFixed(2)}, -a_r * ppm) : 1.0;
    }`;
  const MASK_FS = `
    precision mediump float; uniform float u_radius, u_wc; varying vec2 v_pos; varying float v_w; varying float v_k;
    void main(){
      // fixed in world space (not camera-relative) so shadows never fade in/out while zooming
      float fade = 1.0 - smoothstep(u_radius * 0.85, u_radius, length(v_pos));
      gl_FragColor = vec4(fade * v_k, 0.0, 0.0, 1.0);
    }`;
  const COMP_VS = `attribute vec2 a_pos; void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }`;
  const COMP_FS = `
    precision mediump float; uniform sampler2D u_mask; uniform vec2 u_size, u_texel; uniform vec3 u_tint; uniform float u_strength;
    void main(){
      vec2 uv = gl_FragCoord.xy / u_size; vec2 d = u_texel * 1.6;
      float m = texture2D(u_mask, uv).r * 0.2;
      m += (texture2D(u_mask, uv + vec2(d.x, 0.0)).r + texture2D(u_mask, uv - vec2(d.x, 0.0)).r
          + texture2D(u_mask, uv + vec2(0.0, d.y)).r + texture2D(u_mask, uv - vec2(0.0, d.y)).r) * 0.125;
      m += (texture2D(u_mask, uv + d).r + texture2D(u_mask, uv - d).r
          + texture2D(u_mask, uv + vec2(d.x, -d.y)).r + texture2D(u_mask, uv + vec2(-d.x, d.y)).r) * 0.075;
      gl_FragColor = vec4(mix(vec3(1.0), u_tint, m * u_strength), 1.0);
    }`;

  function shadowLayer(tris) {
    let gl, V, mask, comp, geo, quad, fbo, tex, w = 0, h = 0, pending = null;
    const ensureTarget = () => {
      const W = Math.max(1, Math.ceil(gl.drawingBufferWidth / 2)), H = Math.max(1, Math.ceil(gl.drawingBufferHeight / 2));
      if (W === w && H === h) return;
      w = W; h = H;
      if (!tex) { tex = gl.createTexture(); fbo = gl.createFramebuffer(); }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    };
    return {
      id: 'sun-shadows', type: 'custom', renderingMode: '2d',
      setTris(t) { pending = t; map.triggerRepaint(); },
      onAdd(m, g) {
        gl = g; V = vao(gl);
        mask = program(gl, MASK_VS, MASK_FS); comp = program(gl, COMP_VS, COMP_FS);
        geo = flatGeometry(gl, V, mask, tris, ...SHADOW_ATTRS); quad = flatGeometry(gl, V, comp, FULLSCREEN);
      },
      prerender(g, args) {
        if (pending) {
          gl.deleteBuffer(geo.buf); if (gl.deleteVertexArray) gl.deleteVertexArray(geo.v);
          geo = flatGeometry(gl, V, mask, pending, ...SHADOW_ATTRS); pending = null;
        }
        const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING), prevVp = gl.getParameter(gl.VIEWPORT);
        ensureTarget();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, w, h);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
        gl.colorMask(true, true, true, true);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        const m = localMatrix(args);
        gl.useProgram(mask.p);
        gl.uniformMatrix4fv(mask.u.u_matrix, false, m);
        gl.uniform1f(mask.u.u_radius, CITY_R);
        gl.uniform1f(mask.u.u_vph, gl.drawingBufferHeight);
        gl.uniform1f(mask.u.u_wc, centreW(m));
        V.bind(geo.v); gl.drawArrays(gl.TRIANGLES, 0, geo.count); V.bind(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
        gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
      },
      render() {
        gl.useProgram(comp.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(comp.u.u_mask, 0);
        gl.uniform2f(comp.u.u_size, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform2f(comp.u.u_texel, 1 / w, 1 / h);
        gl.uniform3fv(comp.u.u_tint, [0.30, 0.38, 0.52]);
        gl.uniform1f(comp.u.u_strength, 0.8);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
        V.bind(quad.v); gl.drawArrays(gl.TRIANGLES, 0, 3); V.bind(null);
      },
    };
  }

  /* ================================================================ city 3D layer (buildings + trees) */
  const BLD_VS = `#version 300 es
    in vec3 a_pos; in vec3 a_nrm; in vec3 a_ext; in float a_gz;
    uniform mat4 u_matrix; uniform vec2 u_vp;
    out vec3 v_pos; out vec3 v_nrm; out vec3 v_ext; out float v_w; out float v_small;
    void main(){
      v_pos = a_pos; v_nrm = a_nrm; v_ext = a_ext;
      vec4 p = vec4(a_pos.xy, a_pos.z + a_gz, 1.0);
      gl_Position = u_matrix * p; v_w = gl_Position.w;
      // how tall the building stands on screen (px): one only a pixel or two high lands on different
      // pixels every frame as the camera turns, its pale roof and shaded walls blinking against each
      // other and the ground; below a few pixels it is drawn in one even tone instead (BLD_FS)
      vec2 c = gl_Position.xy / gl_Position.w;
      vec4 ex = u_matrix * (p + vec4(1.0, 0.0, 0.0, 0.0)), ey = u_matrix * (p + vec4(0.0, 1.0, 0.0, 0.0));
      float ppm = max(length(ex.xy / ex.w - c), length(ey.xy / ey.w - c)) * 0.5 * u_vp.y;
      v_small = 1.0 - smoothstep(${BLD_PX[0].toFixed(2)}, ${BLD_PX[1].toFixed(2)}, max(a_ext.y, 6.0) * ppm);
    }`;
  const BLD_FS = `#version 300 es
    precision highp float;
    uniform vec3 u_sun, u_fog, u_sunc, u_ambc; uniform float u_wc;
    in vec3 v_pos; in vec3 v_nrm; in vec3 v_ext; in float v_w; in float v_small;
    out vec4 fragColor;
    float h1(float n){ return fract(sin(n) * 43758.5453); }
    void main(){
      vec3 n = normalize(v_nrm);
      float seed = v_ext.z, far = v_w / u_wc;
      vec3 wall = vec3(0.955, 0.96, 0.965);
      if (seed > 0.55) wall = vec3(0.955, 0.945, 0.92);
      if (seed > 0.82) wall = vec3(0.905, 0.93, 0.945);
      vec3 col;
      if (n.z > 0.5) {
        col = vec3(0.86, 0.875, 0.885) - 0.05 * h1(seed * 91.7);                 // roof
      } else {
        float z = v_pos.z, u = v_ext.x, bh = v_ext.y;
        float fh = 3.0 + 0.5 * fract(seed * 5.3), bw = 2.3 + 1.6 * fract(seed * 7.1);
        vec2 g = vec2(u / bw, z / fh), cell = floor(g), f = fract(g);
        float ribbon = step(0.7, fract(seed * 13.7));                            // some towers: continuous glazing
        float wx = mix(smoothstep(0.10, 0.16, f.x) * smoothstep(0.90, 0.84, f.x), 1.0, ribbon);
        float wy = smoothstep(0.24, 0.30, f.y) * smoothstep(0.86, 0.80, f.y);
        float zone = step(3.4, z) * step(z, bh - 1.0);                          // plinth + parapet stay solid
        vec2 fw = fwidth(g);
        float aa = 1.0 - smoothstep(0.22, 0.55, max(fw.x, fw.y));             // fade detail when tiny
        float cover = mix(mix(0.42, 0.56, ribbon), wx * wy, aa) * zone;
        float rnd = h1(cell.x * 12.9898 + cell.y * 78.233 + seed * 311.0);
        vec3 glass = mix(vec3(0.30, 0.42, 0.52), vec3(0.60, 0.73, 0.82), 0.3 + 0.5 * rnd * aa);
        glass = mix(glass, vec3(0.76, 0.86, 0.92), clamp(z / max(bh, 1.0), 0.0, 1.0) * 0.3);
        col = mix(wall, glass, cover * 0.9);
        col -= (1.0 - smoothstep(0.0, 0.05, f.y)) * aa * zone * 0.05;            // floor slab line
        col = mix(col, wall * 0.82, (1.0 - step(3.4, z)) * 0.5);               // darker ground-floor plinth
      }
      float diff = max(dot(n, u_sun), 0.0);
      vec3 light = 0.66 * u_ambc + 0.44 * diff * u_sunc;
      if (n.z < 0.5) light *= mix(0.72, 1.0, smoothstep(0.0, 7.0, v_pos.z));    // contact darkening at the base
      col *= light;
      // a building too small to draw cleanly (see v_small): roof and walls in one even, sunlit tone, a
      // little of the ground's green in it, so nothing on it is left to blink
      vec3 even = mix(vec3(0.86, 0.875, 0.885) * (0.66 * u_ambc + 0.3 * u_sunc), vec3(0.45, 0.62, 0.42), 0.22);
      col = mix(col, even, v_small);
      col = mix(col, u_fog, smoothstep(1.25, 3.2, far) * 0.85);
      fragColor = vec4(col, 1.0);
    }`;
  const TREE_VS = `#version 300 es
    in vec3 a_pos; in vec3 a_nrm; in vec4 i_a; in vec3 i_b;      // i_a: x, y, r, h   i_b: seed, species, ground z
    uniform mat4 u_matrix; uniform int u_part;                   // 0 trunk, 1 round crown, 2 cone crown
    uniform vec2 u_vp;                                           // the drawing buffer's size, px
    out vec3 v_nrm; out vec3 v_wpos; out float v_seed; out float v_sp; out float v_rel; out float v_w; out float v_fade; out float v_hill;
    void main(){
      float r = i_a.z, h = i_a.w, sp = i_b.y;
      // how wide the crown is on screen (its radius, px): a tree only a pixel or two across lands on a
      // different pixel every frame as the camera turns, and blinked; below a few pixels it keeps its
      // size but takes the colour of what lies under it (the flat map's green, or the hills' canopy),
      // so there is nothing left to blink against (TREE_FS)
      vec4 cc = u_matrix * vec4(i_a.xy, i_b.z + h * 0.6, 1.0);
      vec4 ce = u_matrix * vec4(i_a.x + r, i_a.y, i_b.z + h * 0.6, 1.0);
      vec4 cn = u_matrix * vec4(i_a.x, i_a.y + r, i_b.z + h * 0.6, 1.0);
      vec2 c0 = cc.xy / cc.w;
      float px = cc.w > 0.0 ? max(length(ce.xy / ce.w - c0), length(cn.xy / cn.w - c0)) * 0.5 * u_vp.y : 0.0;
      v_fade = smoothstep(${TREE_PX[0].toFixed(2)}, ${TREE_PX[1].toFixed(2)}, px);
      v_hill = i_b.z > 1.5 ? 1.0 : 0.0;
      vec3 sc = vec3(1.0), off = vec3(i_a.xy, 0.0); float keep = 1.0;
      if (u_part == 0) {
        float th = sp < 0.5 ? h - 1.6 * r : sp < 1.5 ? h - 2.4 * r : sp < 2.5 ? 0.3 * h : 0.95 * h;
        float tr = sp > 2.5 ? 0.2 : 0.14 + 0.035 * r;
        sc = vec3(tr, tr, max(th, 1.0));
      } else if (u_part == 1) {
        keep = (sp > 1.5 && sp < 2.5) ? 0.0 : 1.0;
        if (sp < 0.5)      { sc = vec3(r, r, r * 0.92);              off.z = h - r * 0.92; }
        else if (sp < 1.5) { sc = vec3(r * 0.72, r * 0.72, r * 1.45); off.z = h - r * 1.45; }
        else               { sc = vec3(r, r, r * 0.3);                off.z = h - r * 0.18; }
        // lumpy, non-identical silhouettes
        float wob = sin(a_pos.x * 5.0 + i_b.x * 40.0) * sin(a_pos.y * 4.0 + i_b.x * 17.0) * sin(a_pos.z * 3.0 + i_b.x * 9.0);
        sc *= 1.0 + 0.13 * wob;
      } else {
        keep = (sp > 1.5 && sp < 2.5) ? 1.0 : 0.0;
        sc = vec3(r * 0.85, r * 0.85, h * 0.8); off.z = h * 0.2;
      }
      off.z += i_b.z;
      vec3 p = a_pos * sc * keep + off;
      v_nrm = normalize(a_nrm / sc);
      v_wpos = p; v_seed = i_b.x; v_sp = sp; v_rel = a_pos.z;
      gl_Position = u_matrix * vec4(p, 1.0); v_w = gl_Position.w;
    }`;
  const TREE_FS = `#version 300 es
    precision highp float; precision highp int;
    uniform vec3 u_sun, u_fog, u_sunc, u_ambc; uniform float u_wc; uniform int u_part;
    in vec3 v_nrm; in vec3 v_wpos; in float v_seed; in float v_sp; in float v_rel; in float v_w; in float v_fade; in float v_hill;
    out vec4 fragColor;
    float hash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float noise3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z); }
    void main(){
      vec3 n = normalize(v_nrm), col;
      if (u_part == 0) col = vec3(0.37, 0.30, 0.23);
      else {
        float s = v_seed;
        vec3 a = vec3(0.17, 0.33, 0.14), b = vec3(0.29, 0.48, 0.19), c = vec3(0.44, 0.56, 0.22), d = vec3(0.21, 0.39, 0.27);
        col = s < 0.35 ? mix(a, b, s / 0.35) : s < 0.7 ? mix(b, c, (s - 0.35) / 0.35) : mix(d, a, (s - 0.7) / 0.3);
        if (v_sp > 2.5) col = mix(col, vec3(0.46, 0.56, 0.21), 0.55);              // palms: yellow-green
        if (v_sp > 1.5 && v_sp < 2.5) col = mix(col, vec3(0.13, 0.30, 0.20), 0.5); // conifers: dark
        float leaf = noise3(v_wpos * 1.3) * 0.6 + noise3(v_wpos * 3.1) * 0.4;     // foliage clumps
        col *= 0.74 + 0.5 * leaf;
        n = normalize(n + (vec3(noise3(v_wpos * 1.9), noise3(v_wpos * 1.9 + 7.3), noise3(v_wpos * 1.9 + 3.1)) - 0.5) * 0.9);
      }
      float diff = max(dot(n, u_sun), 0.0);
      vec3 light = (0.5 * u_ambc + 0.64 * diff * u_sunc) * mix(0.68, 1.0, clamp(v_rel * 0.5 + 0.5, 0.0, 1.0));
      col *= light;
      // a tree too small to draw cleanly (see v_fade) takes on the colour under it: the flat map's
      // green, or the hills' forest canopy, lit as the hills are
      vec3 under = v_hill > 0.5 ? vec3(0.27, 0.43, 0.23) * (0.6 * u_ambc + 0.35 * u_sunc) : vec3(0.40, 0.65, 0.37);
      col = mix(col, under, (1.0 - v_fade) * 0.85);
      col = mix(col, u_fog, smoothstep(1.25, 3.2, v_w / u_wc) * 0.85);
      fragColor = vec4(col, 1.0);
    }`;

  const TER_VS = `#version 300 es
    in vec3 a_pos; in vec3 a_nrm; in vec2 a_ext;
    uniform mat4 u_matrix;
    out vec3 v_pos; out vec3 v_nrm; out vec2 v_ext; out float v_w;
    void main(){ v_pos = a_pos; v_nrm = a_nrm; v_ext = a_ext; gl_Position = u_matrix * vec4(a_pos, 1.0); v_w = gl_Position.w; }`;
  const TER_FS = `#version 300 es
    precision highp float;
    uniform vec3 u_sun, u_fog, u_sunc, u_ambc; uniform float u_wc;
    in vec3 v_pos; in vec3 v_nrm; in vec2 v_ext; in float v_w;
    out vec4 fragColor;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * noise(p); p = p * 2.03 + vec2(3.1, 1.7); a *= 0.5; } return s; }
    void main(){
      vec2 p = v_pos.xy; float z = v_pos.z;
      vec3 n = normalize(v_nrm);
      // fine relief: gullies and spurs the 30 m DEM can't show
      float e = 6.0, h0 = fbm(p * 0.012);
      vec2 dg = vec2(fbm((p + vec2(e, 0.0)) * 0.012) - h0, fbm((p + vec2(0.0, e)) * 0.012) - h0) / e;
      n = normalize(n - vec3(dg * 34.0 * smoothstep(4.0, 40.0, z), 0.0));
      float slope = 1.0 - n.z;
      float big = fbm(p * 0.0016), mid = fbm(p * 0.006 + 7.0);
      // forest canopy: dark/mid green patches, drier grassy crowns on high ridges, rock on steep faces
      vec3 col = mix(vec3(0.25, 0.43, 0.23), vec3(0.38, 0.55, 0.28), smoothstep(0.32, 0.68, big));
      col = mix(col, vec3(0.30, 0.48, 0.32), smoothstep(0.55, 0.75, mid) * 0.5);
      col = mix(col, vec3(0.56, 0.58, 0.36), smoothstep(0.58, 0.78, fbm(p * 0.004 + 3.0)) * smoothstep(90.0, 260.0, z) * 0.55);
      col = mix(col, vec3(0.58, 0.55, 0.49), smoothstep(0.30, 0.52, slope + (mid - 0.5) * 0.25) * 0.8);
      // individual tree crowns, faded out where they would shimmer
      float fw = fwidth(p.x * 0.18) + fwidth(p.y * 0.18);
      float aa = 1.0 - smoothstep(0.25, 0.9, fw);
      float crowns = noise(p * 0.18) * 0.65 + noise(p * 0.43) * 0.35;
      col *= mix(1.0, 0.8 + 0.38 * crowns, aa);
      // foot of the hills blends into the map's ground colour
      col = mix(vec3(0.41, 0.65, 0.37), col, smoothstep(0.8, 16.0, z));
      float diff = max(dot(n, u_sun), 0.0) * mix(0.3, 1.0, v_ext.x);
      float sky = 0.5 + 0.5 * n.z;
      col *= ((0.42 + 0.3 * sky) * u_ambc + 0.55 * diff * u_sunc) * mix(0.86, 1.0, v_ext.x);
      // lakes / reservoirs in the hills: flat water with a soft sky sheen and a pale rim
      float wat = smoothstep(0.35, 0.7, v_ext.y);
      if (wat > 0.0) {
        vec3 lake = mix(vec3(0.11, 0.50, 0.60), vec3(0.24, 0.70, 0.75), smoothstep(0.7, 0.4, v_ext.y) * 0.8 + 0.2 * noise(p * 0.003));
        lake = mix(lake, vec3(0.78, 0.88, 0.90), 0.12 * smoothstep(0.4, 0.8, fbm(p * 0.0012 + 2.0)));
        col = mix(col, lake, wat);
        col = mix(col, vec3(0.80, 0.74, 0.58), (1.0 - abs(v_ext.y - 0.5) * 2.0) * 0.35);
      }
      // into the haze as far off as the buildings and trees do (it took less of it than they did)
      col = mix(col, u_fog, smoothstep(1.25, 3.2, v_w / u_wc) * 0.85);
      float a = smoothstep(0.15, 3.0, z);
      fragColor = vec4(col * a, a);
    }`;

  const RD_VS = `#version 300 es
    in vec3 a_pos; in vec4 a_ext;                    // side (-1..1), metres along, half width, kind
    uniform mat4 u_matrix;
    out vec4 v_ext; out float v_w;
    void main(){ v_ext = a_ext; gl_Position = u_matrix * vec4(a_pos, 1.0); v_w = gl_Position.w; }`;
  const RD_FS = `#version 300 es
    precision highp float;
    uniform vec3 u_fog, u_sunc, u_ambc; uniform float u_wc;
    in vec4 v_ext; in float v_w;
    out vec4 fragColor;
    void main(){
      float hw = v_ext.z, kind = v_ext.w, m = abs(v_ext.x) * hw;          // metres from the centre line
      float aa = max(fwidth(m), 0.05);
      vec3 col = kind > 0.5 ? vec3(0.227, 0.271, 0.306) : vec3(0.36, 0.416, 0.44);
      if (kind > 0.5) col = mix(col, vec3(0.149, 0.188, 0.227), smoothstep(hw - 2.4 - aa, hw - 2.4 + aa, m));   // kerb / casing
      // (white traffic dashes are drawn, moving, by the traffic-flow layer)
      col *= 0.6 * u_ambc + 0.4 * u_sunc;
      float a = 1.0 - smoothstep(hw - aa, hw + aa * 0.5, m);
      col = mix(col, u_fog, smoothstep(1.6, 4.5, v_w / u_wc) * 0.7);
      fragColor = vec4(col * a, a);
    }`;

  function cityLayer(bmesh, trees, tmesh, rmesh) {
    let gl, bProg, tProg, gProg, rProg, bVao, bCount, gVao, gBuf, gCount = 0, rVao, rCount = 0, parts = [], nTrees = trees.length, gPending = null;
    return {
      id: 'city-3d', type: 'custom', renderingMode: '3d',
      setTerrain(v) { gPending = v; map.triggerRepaint(); },
      onAdd(m, g) {
        gl = g;
        bProg = program(gl, BLD_VS, BLD_FS); tProg = program(gl, TREE_VS, TREE_FS);
        if (tmesh && tmesh.i.length) {
          gProg = program(gl, TER_VS, TER_FS);
          gVao = gl.createVertexArray(); gl.bindVertexArray(gVao);
          gBuf = vbuf(gl, tmesh.v);
          attrs(gl, gProg, gBuf, 8, [['a_pos', 3, 0], ['a_nrm', 3, 3], ['a_ext', 2, 6]]);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tmesh.i, gl.STATIC_DRAW);
          gCount = tmesh.i.length;
          gl.bindVertexArray(null);
        }
        if (rmesh && rmesh.i.length) {
          rProg = program(gl, RD_VS, RD_FS);
          rVao = gl.createVertexArray(); gl.bindVertexArray(rVao);
          attrs(gl, rProg, vbuf(gl, rmesh.v), 9, [['a_pos', 3, 0], ['a_ext', 4, 3]]);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rmesh.i, gl.STATIC_DRAW);
          rCount = rmesh.i.length;
          gl.bindVertexArray(null);
        }
        bVao = gl.createVertexArray(); gl.bindVertexArray(bVao);
        attrs(gl, bProg, vbuf(gl, bmesh.v), 10, [['a_pos', 3, 0], ['a_nrm', 3, 3], ['a_ext', 3, 6], ['a_gz', 1, 9]]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bmesh.i, gl.STATIC_DRAW);
        bCount = bmesh.i.length;
        gl.bindVertexArray(null);

        const inst = new Float32Array(nTrees * 7);
        trees.forEach((t, i) => inst.set([t.x, t.y, t.r, t.h, t.seed, t.sp, t.gz || 0], i * 7));
        const ibuf = vbuf(gl, inst);
        for (const [part, mesh] of [[0, cylinder(6)], [1, icosphere()], [2, cone(7)]]) {
          const v = gl.createVertexArray(); gl.bindVertexArray(v);
          attrs(gl, tProg, vbuf(gl, mesh.v), 6, [['a_pos', 3, 0], ['a_nrm', 3, 3]]);
          attrs(gl, tProg, ibuf, 7, [['i_a', 4, 0], ['i_b', 3, 4]], 1);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.i, gl.STATIC_DRAW);
          gl.bindVertexArray(null);
          parts.push({ part, v, count: mesh.i.length });
        }
      },
      render(g, args) {
        if (gPending && gBuf) {
          gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, gBuf); gl.bufferData(gl.ARRAY_BUFFER, gPending, gl.STATIC_DRAW); gPending = null;
        }
        const m = localMatrix(args), wc = centreW(m);
        const dr = map.painter && map.painter.depthRangeFor3D;
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.depthRange(dr ? dr[0] : 0, dr ? dr[1] : 1);
        gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);

        if (gCount) {                                       // hills first; soft alpha edge onto the flat map
          gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.useProgram(gProg.p);
          gl.uniformMatrix4fv(gProg.u.u_matrix, false, m);
          gl.uniform3fv(gProg.u.u_sun, SUN_VEC); gl.uniform3fv(gProg.u.u_fog, FOG); gl.uniform3fv(gProg.u.u_sunc, SUNC); gl.uniform3fv(gProg.u.u_ambc, AMBC); gl.uniform1f(gProg.u.u_wc, wc);
          gl.bindVertexArray(gVao); gl.drawElements(gl.TRIANGLES, gCount, gl.UNSIGNED_INT, 0);
        }
        if (rCount) {                                       // roads draped over the hills
          gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -6);
          gl.useProgram(rProg.p);
          gl.uniformMatrix4fv(rProg.u.u_matrix, false, m);
          gl.uniform3fv(rProg.u.u_fog, FOG); gl.uniform3fv(rProg.u.u_sunc, SUNC); gl.uniform3fv(rProg.u.u_ambc, AMBC); gl.uniform1f(rProg.u.u_wc, wc);
          gl.bindVertexArray(rVao); gl.drawElements(gl.TRIANGLES, rCount, gl.UNSIGNED_INT, 0);
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }
        gl.disable(gl.BLEND);

        gl.useProgram(bProg.p);
        gl.uniformMatrix4fv(bProg.u.u_matrix, false, m);
        gl.uniform2f(bProg.u.u_vp, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform3fv(bProg.u.u_sun, SUN_VEC); gl.uniform3fv(bProg.u.u_fog, FOG); gl.uniform3fv(bProg.u.u_sunc, SUNC); gl.uniform3fv(bProg.u.u_ambc, AMBC); gl.uniform1f(bProg.u.u_wc, wc);
        gl.bindVertexArray(bVao); gl.drawElements(gl.TRIANGLES, bCount, gl.UNSIGNED_INT, 0);

        gl.useProgram(tProg.p);
        gl.uniformMatrix4fv(tProg.u.u_matrix, false, m);
        gl.uniform3fv(tProg.u.u_sun, SUN_VEC); gl.uniform3fv(tProg.u.u_fog, FOG); gl.uniform3fv(tProg.u.u_sunc, SUNC); gl.uniform3fv(tProg.u.u_ambc, AMBC); gl.uniform1f(tProg.u.u_wc, wc);
        gl.uniform2f(tProg.u.u_vp, gl.drawingBufferWidth, gl.drawingBufferHeight);
        for (const p of parts) {
          gl.uniform1i(tProg.u.u_part, p.part);
          gl.bindVertexArray(p.v); gl.drawElementsInstanced(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, 0, nTrees);
        }
        gl.bindVertexArray(null);
      },
    };
  }

  /* ================================================================ moving traffic dashes */
  // The white dashes on motorway / trunk / primary roads, drawn on the GPU so they can flow every frame
  // (animating the style's line-dasharray would make MapLibre re-lay-out every tile on every frame).
  // Two-way roads get a lane each side moving in opposite directions (keep left); one-way roads one lane.
  // Widths, lane offsets and dash lengths follow the style's road-major / traffic zoom curves, so the
  // dashes sit on the drawn road at every zoom.
  const FLOW_CLS = new Set(['motorway', 'trunk', 'primary']);
  const FLOW_SPLIT = CITY_R + 300;                // z14 city roads inside this square, z12 roads outside
  const FLOW_LIM = 9500;                           // the style's static dashes take over beyond this square
  const FLOW = Object.assign({ enabled: true, speed: 0.9 }, CONFIG.flow || {});
  const expInterp = (zoom, stops) => {             // MapLibre ['interpolate', ['exponential', 1.5], ['zoom'], ...]
    if (zoom <= stops[0]) return stops[1];
    for (let i = 2; i < stops.length; i += 2) if (zoom <= stops[i]) {
      const z0 = stops[i - 2], z1 = stops[i], t = (Math.pow(1.5, zoom - z0) - 1) / (Math.pow(1.5, z1 - z0) - 1);
      return stops[i - 1] + (stops[i + 1] - stops[i - 1]) * t;
    }
    return stops[stops.length - 1];
  };
  const ROAD_PX = [9, 0.5, 12, 1.3, 13, 3.6, 16, 18, 18, 52];      // style road-major line-width
  const DASH_PX = [12.5, 0.8, 16, 2.4, 18, 5];                       // style traffic line-width
  const mppAt = zoom => 40075016.686 * Math.cos(C[1] * Math.PI / 180) / (512 * Math.pow(2, zoom));

  // clip a tile line (points [x, y, tileX, tileY]) to its own tile square → no doubled lines from tile buffers
  function clipLineToTile(line, ext) {
    const pieces = []; let cur = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b[2] - a[2], dy = b[3] - a[3];
      let t0 = 0, t1 = 1, ok = true;
      const clip = (p, q) => {
        if (p === 0) { if (q < 0) ok = false; return; }
        const r = q / p;
        if (p < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; } else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
      };
      clip(-dx, a[2]); clip(dx, ext - a[2]); clip(-dy, a[3]); clip(dy, ext - a[3]);
      if (!ok || t1 <= t0) { if (cur.length > 1) pieces.push(cur); cur = []; continue; }
      const P = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (t0 > 0 || !cur.length) { if (cur.length > 1) pieces.push(cur); cur = [P(t0)]; }
      cur.push(P(t1));
      if (t1 < 1) { pieces.push(cur); cur = []; }
    }
    if (cur.length > 1) pieces.push(cur);
    return pieces;
  }

  // vertices: x, y, z, normal x, normal y, side (±1), metres along, one-way, road half width (m)
  function flowMesh(cityRoads, outerFlow) {
    const V = [], I = [];
    const strip = (run, oneway, hw) => {
      const base = V.length / 9;
      for (let i = 0; i < run.length; i++) {
        const p = run[i], a = run[Math.max(0, i - 1)], b = run[Math.min(run.length - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
        const g = Math.hypot(p[0], p[1]) < NEAR_CUT - 60 ? groundZ(p[0], p[1]) : 0;
        for (const side of [-1, 1]) V.push(p[0], p[1], g, -ty, tx, side, p[2], oneway, hw);
      }
      for (let i = 0; i < run.length - 1; i++) { const o = base + i * 2; I.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
    };
    const add = (line, oneway, hw, keep) => {
      if (oneway === -1) line = line.slice().reverse();
      const pts = densify(line, 8);
      let run = [];
      for (const q of pts) {
        if (keep(q)) run.push(q);
        else { if (run.length > 1) strip(run, oneway ? 1 : 0, hw); run = []; }
      }
      if (run.length > 1) strip(run, oneway ? 1 : 0, hw);
    };
    const inner = q => Math.abs(q[0]) <= FLOW_SPLIT && Math.abs(q[1]) <= FLOW_SPLIT;
    const outer = q => !inner(q) && Math.abs(q[0]) < FLOW_LIM && Math.abs(q[1]) < FLOW_LIM;
    for (const r of cityRoads) {
      if (!FLOW_CLS.has(r.cls) || r.tunnel) continue;
      for (const piece of clipLineToTile(r.line, r.ext)) add(piece, r.oneway, r.hw, inner);
    }
    for (const r of outerFlow) for (const piece of clipLineToTile(r.line, r.ext)) add(piece, r.oneway, 12, outer);
    return { v: new Float32Array(V), i: new Uint32Array(I) };
  }

  const FLOW_VS = `#version 300 es
    in vec3 a_pos; in vec2 a_nrm; in vec4 a_ext;          // side, metres along, one-way, road half width
    uniform mat4 u_matrix; uniform float u_half;
    out vec4 v_ext; out float v_m, v_terr, v_w;
    void main(){
      v_terr = step(0.05, a_pos.z);
      v_m = a_ext.x * u_half; v_ext = a_ext;
      gl_Position = u_matrix * vec4(a_pos.xy + a_nrm * v_m, a_pos.z + mix(0.03, 0.5, v_terr), 1.0);
      v_w = gl_Position.w;
    }`;
  const FLOW_FS = `#version 300 es
    precision highp float;
    uniform float u_t, u_lane, u_lw, u_p0, u_p1, u_mix, u_alpha, u_wc;
    in vec4 v_ext; in float v_m, v_terr, v_w;
    out vec4 fragColor;
    float dash(float u, float P, float dir){
      float ph = fract(u / P - dir * u_t), aa = max(fwidth(u) / P, 0.002);
      return smoothstep(0.0, aa, ph) * (1.0 - smoothstep(0.43 - aa, 0.43, ph));
    }
    void main(){
      float hw = v_ext.w;
      // on the hills roads are metre-wide ribbons; on the flat map they follow the style's pixel widths
      float lane = mix(u_lane, hw * 0.42, v_terr), lw = mix(u_lw, clamp(u_lw, 0.4, hw * 0.16), v_terr);
      float one = v_ext.z, m = v_m;
      float d = one > 0.5 ? abs(m) : abs(abs(m) - lane);
      float dir = one > 0.5 ? 1.0 : (m > 0.0 ? 1.0 : -1.0);
      float aa = max(fwidth(m), 0.02);
      float body = 1.0 - smoothstep(lw - aa, lw + aa, d);
      float dsh = mix(dash(v_ext.y, u_p0, dir), dash(v_ext.y, u_p1, dir), u_mix);
      float a = body * dsh * u_alpha * (1.0 - smoothstep(1.6, 4.5, v_w / u_wc) * 0.7);
      fragColor = vec4(vec3(0.957, 0.969, 0.973) * a, a);
    }`;

  function flowLayer(mesh) {
    let gl, prog, vaoF, count = 0, last = performance.now(), t = 0;
    const state = api.flow = { on: FLOW.enabled, speed: FLOW.speed };
    return {
      id: 'traffic-flow', type: 'custom', renderingMode: '3d',
      onAdd(m, g) {
        gl = g; prog = program(gl, FLOW_VS, FLOW_FS);
        vaoF = gl.createVertexArray(); gl.bindVertexArray(vaoF);
        attrs(gl, prog, vbuf(gl, mesh.v), 9, [['a_pos', 3, 0], ['a_nrm', 2, 3], ['a_ext', 4, 5]]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.i, gl.STATIC_DRAW);
        count = mesh.i.length;
        gl.bindVertexArray(null);
      },
      render(g, args) {
        const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
        if (state.on) t = (t + dt * state.speed) % 1000;
        const zoom = map.getZoom();
        const alpha = 0.85 * Math.min(1, Math.max(0, (zoom - 12.5) / 0.3));
        if (!count || alpha <= 0) { if (state.on) map.triggerRepaint(); return; }
        const mpp = mppAt(zoom);
        const roadHalf = expInterp(zoom, ROAD_PX) * mpp / 2;
        const lw = Math.max(expInterp(zoom, DASH_PX), 0.8) * mpp / 2;
        const lane = roadHalf * 0.45;
        // dash period = 7 line widths (the style's [3, 4] dasharray); fixed per whole zoom level and
        // cross-faded between levels so the dashes do not slide while zooming
        const zi = Math.floor(zoom), per = k => 7 * Math.max(expInterp(k, DASH_PX), 0.8) * mppAt(k);
        const m = localMatrix(args), dr = map.painter && map.painter.depthRangeFor3D;
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u.u_matrix, false, m);
        gl.uniform1f(prog.u.u_half, Math.max(lane + lw, 9) + 2 * mpp);
        gl.uniform1f(prog.u.u_t, t);
        gl.uniform1f(prog.u.u_lane, lane); gl.uniform1f(prog.u.u_lw, lw);
        gl.uniform1f(prog.u.u_p0, per(zi)); gl.uniform1f(prog.u.u_p1, per(zi + 1)); gl.uniform1f(prog.u.u_mix, zoom - zi);
        gl.uniform1f(prog.u.u_alpha, alpha); gl.uniform1f(prog.u.u_wc, centreW(m));
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); gl.depthRange(dr ? dr[0] : 0, dr ? dr[1] : 1);
        gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-3, -10);
        gl.bindVertexArray(vaoF); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0); gl.bindVertexArray(null);
        gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);
        if (state.on) map.triggerRepaint();
      },
    };
  }

  /* ================================================================ sun & light colour (debug panel) */
  // Kelvin → RGB (Tanner Helland fit of the Planckian locus), 0..1
  function kelvinRGB(K) {
    const t = Math.min(400, Math.max(10, K / 100)), c = v => Math.min(255, Math.max(0, v)) / 255;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    return [c(r), c(g), c(b)];
  }
  const WB = 5500;                                   // white balance: noon daylight reads neutral
  const balanced = K => { const a = kelvinRGB(K), w = kelvinRGB(WB); return a.map((v, i) => v / w[i]); };
  // correlated colour temperature of direct sunlight vs. sun height (thicker air → redder light)
  const CCT = [[0, 1900], [2, 2300], [5, 2800], [10, 3400], [15, 3900], [20, 4300], [30, 4800], [45, 5300], [60, 5600], [90, 5800]];
  function sunKelvin(altDeg) {
    if (altDeg <= CCT[0][0]) return CCT[0][1];
    for (let i = 1; i < CCT.length; i++) if (altDeg <= CCT[i][0]) {
      const [a0, k0] = CCT[i - 1], [a1, k1] = CCT[i], t = (altDeg - a0) / (a1 - a0);
      return k0 + (k1 - k0) * t;
    }
    return CCT[CCT.length - 1][1];
  }
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const hex = c => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
  function sunControl(rebuild) {
    const state = { azimuth: CONFIG.sun.azimuth, altitude: CONFIG.sun.altitude, kelvin: null, autoKelvin: true, rebuildMs: 0 };
    let timer = 0;
    const apply = (geometry = true) => {
      const alt = state.altitude, K = state.autoKelvin || !state.kelvin ? sunKelvin(alt) : state.kelvin;
      state.kelvin = Math.round(K);
      setSunVars(state.azimuth, alt);
      // direct sun: Planckian colour, weaker through more air near the horizon
      const sunI = 0.35 + 0.65 * smooth(0, 25, alt);
      const s = balanced(K);
      for (let i = 0; i < 3; i++) SUNC[i] = s[i] * sunI;
      // skylight: blue-ish fill, dimmer at dawn / dusk
      const sky = balanced(11000), ambI = 0.72 + 0.28 * smooth(0, 20, alt);
      for (let i = 0; i < 3; i++) AMBC[i] = (0.55 + 0.45 * sky[i]) * ambI;
      // haze warms towards the sun when it is low
      const warm = 1 - smooth(4, 22, alt), haze = [0.86, 0.72, 0.60];
      for (let i = 0; i < 3; i++) FOG[i] = FOG0[i] + (haze[i] - FOG0[i]) * warm * 0.55;
      state.sunColor = hex(s); state.sunIntensity = sunI;
      map.setLight({ anchor: 'map', color: hex(s), intensity: 0.36 * (0.6 + 0.4 * sunI), position: [1.15, state.azimuth, 90 - Math.max(2, alt)] });
      map.setSky({
        'sky-color': hex([0.435, 0.612, 0.8].map((v, i) => v * (1 - warm * 0.25) + [0.55, 0.55, 0.7][i] * warm * 0.25)),
        'horizon-color': hex([0.725, 0.816, 0.878].map((v, i) => v + ([0.96, 0.76, 0.58][i] - v) * warm * 0.7)),
        'fog-color': hex(FOG.map(v => Math.min(1, v * 1.0))),
        'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.75, 'fog-ground-blend': 0.55, 'atmosphere-blend': 0.6,
      });
      map.triggerRepaint();
      if (!geometry) return;
      clearTimeout(timer);
      timer = setTimeout(() => { state.rebuildMs = Math.round(rebuild()); if (state.onRebuild) state.onRebuild(state); }, 160);   // shadows + hill shade
    };
    state.set = (o = {}) => {
      if (o.azimuth != null) state.azimuth = ((+o.azimuth % 360) + 360) % 360;
      if (o.altitude != null) state.altitude = Math.min(89, Math.max(-6, +o.altitude));
      if (o.autoKelvin != null) state.autoKelvin = !!o.autoKelvin;
      if (o.kelvin != null) { state.kelvin = +o.kelvin; state.autoKelvin = false; }
      apply();
      return state;
    };
    state.kelvinFor = sunKelvin; state.kelvinHex = K => hex(balanced(K));
    apply(false);                                    // start-up: geometry already matches CONFIG.sun
    return state;
  }

  /* ================================================================ entry point */
  const buildScene = async (report = () => {}) => {
    const T0 = performance.now(); let last = T0;
    const status = msg => { const now = performance.now(); console.info('[scene]', msg, '+' + Math.round(now - last) + 'ms'); last = now; report(msg); };
    const webgl2 = map.painter.context.gl instanceof WebGL2RenderingContext;
    status('LOADING CITY DATA');
    const earcutP = Promise.resolve(earcutLib);
    const terrainP = loadTerrain().catch(e => { console.warn('[terrain]', e); return null; });
    const outerP = loadOuterRoads().catch(e => { console.warn('[roads]', e); return []; });
    const [earcut, city, terrain, outerRoads] = await Promise.all([earcutP, loadCity(), terrainP, outerP]);
    const allRoads = city.roads.concat(outerRoads);
    city.outerRoads = outerRoads;

    status('RAISING HILLS');
    await tick();
    let tmesh = null, rmesh = null;
    if (terrain) {
      carveRoads(terrain.lifted, allRoads);
      ground = terrain.lifted;
      api.ground = ll => { const q = maplibregl.MercatorCoordinate.fromLngLat(ll); return groundZ((q.x - origin.x) / S, -(q.y - origin.y) / S); };
      tmesh = terrainMeshes(terrain);
      rmesh = roadRibbons(allRoads);
      for (const b of city.buildings) b.gz = ringGround(b.rings[0]);
    }

    status('SHAPING THE COASTLINE');
    const water = await loadWater(earcut);
    await tick();
    map.addLayer(waterLayer(water, distanceField(water)), 'aeroway');
    if (map.getLayer('water')) map.moveLayer('waterway', 'water');   // river centre-lines sit under every water surface

    status('PLANTING TREES');
    await tick();
    const trees = makeTrees(city, water);
    for (const t of trees) t.gz = groundZ(t.x, t.y);

    status('CASTING SHADOWS');
    await tick();
    const shadowL = shadowLayer(shadowTriangles(city, trees));
    map.addLayer(shadowL, 'buildings');
    let cityL = null;

    if (webgl2) {
      status('RAISING BUILDINGS');
      await tick();
      const bmesh = buildingMesh(city.buildings, earcut);
      // MapLibre keeps drawing plain buildings outside our area; hide the ones we redraw
      const ids = [...city.ids];
      // (on top of the style's own filter, which keeps the reserve's plot clear)
      if (ids.length) map.setFilter('buildings', ['all', map.getFilter('buildings') ?? true, ['!=', ['get', 'hide_3d'], true], ['match', ['id'], ids, false, true]]);
      cityL = cityLayer(bmesh, trees, tmesh, rmesh);
      map.addLayer(cityL, before);
      const fmesh = flowMesh(city.roads, outerRoads.flow || []);
      map.addLayer(flowLayer(fmesh), before);
      console.info('[scene] traffic flow:', fmesh.i.length / 6, 'dash segments');
    }
    api.sun = sunControl(() => {             // geometry that depends on the sun direction
      const t0 = performance.now();
      shadowL.setTris(shadowTriangles(city, trees));
      if (terrain && cityL) cityL.setTerrain(terrainMeshes(terrain).v);
      return performance.now() - t0;
    });
    status('DONE');
    console.info(`scene (${Math.round(performance.now() - T0)} ms): ${city.buildings.length} building parts, ${trees.length} trees, ${water.length / 6} water triangles, ${tmesh ? tmesh.i.length / 3 : 0} terrain triangles, ${rmesh ? rmesh.i.length / 3 : 0} draped road triangles`);
    await new Promise(r => setTimeout(r, 300));
  };
  return { build: buildScene, api };
}
