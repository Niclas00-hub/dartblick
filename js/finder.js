import { KINDS, point, CAL_POINTS } from './board.js';
import { apply } from './homography.js';
import { align, mul, turned, pattern, pyramid, levelH, unlevelH, sample } from './align.js';

// Sucht die Scheibe im Kamerabild: farbige Ringe -> Ellipsen -> bestes Farbmuster -> Feinabgleich.

// Sollmuster: Farbton (+1 rot, -1 grün) und Helligkeit (1 creme, 0 schwarz).
// E-Dart: ganze Felder rot und blau im Wechsel, Ringe umgekehrt, dazwischen breite weiße Stege. Das Feld 20 ist blau.
function soft(x, y) {
  const R = KINDS.soft, r = Math.hypot(x, y), W = 1.5;
  if (r > R.doubleOut + W) return [0, 0];
  const a = ((Math.atan2(x, -y) * 180 / Math.PI + 369) % 360), i = Math.floor(a / 18), side = r * Math.sin(Math.min(a % 18, 18 - a % 18) * Math.PI / 180);
  const wire = Math.min(...[R.outer, R.tripleIn, R.tripleOut, R.doubleIn, R.doubleOut].map(q => Math.abs(q - r)), r > R.outer ? side : 99);
  if (wire < W) return [0, 1];
  if (r <= R.outer) return [r <= R.bull ? 1 : -1, 0.3];
  const ring = (r > R.tripleIn && r < R.tripleOut) || r > R.doubleIn;
  return [(i % 2 === 0) === ring ? 1 : -1, 0.3];
}
function ideal(x, y) {
  const R = KINDS.steel, r = Math.hypot(x, y);
  if (r <= R.bull) return [1, 0.4];
  if (r <= R.outer) return [-1, 0.4];
  if (r > R.doubleOut) return [0, 0];
  const i = Math.floor(((Math.atan2(x, -y) * 180 / Math.PI + 369) % 360) / 18), dark = i % 2 === 0;
  if ((r >= R.tripleIn && r <= R.tripleOut) || r >= R.doubleIn) return [dark ? 1 : -1, 0.4];
  return [0, dark ? 0 : 1];
}
// Statt Grün darf es auch Blau sein. Dort ist nicht festgelegt, welche Farbe auf der 20 liegt.
const SURE = 0.8;
const SIZE = 400, HALF = SIZE / 2; // 1 Punkt = 1 mm
const raster = {};
function patterns(kind = 'steel') {
  if (raster[kind]) return raster[kind];
  const want = kind === 'soft' ? soft : ideal;
  let hue = new Float32Array(SIZE * SIZE), lum = new Float32Array(SIZE * SIZE);
  for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i++) {
    for (const [a, b] of [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]]) { const v = want(x - HALF + a, y - HALF + b); hue[i] += v[0] / 4; lum[i] += v[1] / 4; }
  }
  const blur = (d, r) => { // zweifacher Mittelwertfilter
    for (let pass = 0; pass < 2; pass++) for (const s of [1, SIZE]) {
      const o = new Float32Array(d.length);
      for (let i = 0; i < d.length; i++) {
        let v = 0, n = 0;
        for (let k = -r; k <= r; k++) { const j = i + k * s; if (j >= 0 && j < d.length) { v += d[j]; n++; } }
        o[i] = v / n;
      }
      d = o;
    }
    return d;
  };
  const pts = [];
  for (let y = -178; y <= 178; y += 3) for (let x = -178; x <= 178; x += 3) if (Math.hypot(x, y) < 178) pts.push({ x, y });
  raster[kind] = [4, 2, 1].map(r => [hue, lum].map(d => {
    const img = { data: blur(d, r), w: SIZE, h: SIZE };
    return pattern(pts, (x, y) => sample(img, x + HALF, y + HALF), Math.max(1, r * 0.7));
  }));
  return raster[kind];
}

// Prüfpunkte für die schnelle Bewertung einer Lage
const PROBES = [];
for (let i = 0; i < 20; i++) {
  const s = i % 2 ? -1 : 1;
  for (const a of [-5, 0, 5]) for (const r of [103, 166]) PROBES.push({ ...point(i * 18 + a, r), hue: s, lum: null });
  for (const r of [55, 80, 122, 140, 152]) PROBES.push({ ...point(i * 18, r), hue: 0, lum: -s });
  PROBES.push({ ...point(i * 18, 178), hue: 0, lum: null });
}
for (let a = 0; a < 360; a += 45) PROBES.push({ ...point(a, 11), hue: -1, lum: null });

const SOFT = [];
for (let i = 0; i < 20; i++) {
  const s = i % 2 ? 1 : -1;
  for (const r of [55, 75, 125, 142]) for (const a of r > 100 ? [-5, 5] : [0]) SOFT.push({ ...point(i * 18 + a, r), hue: s, lum: null });
  for (const a of [-4, 4]) for (const r of [100.5, 165]) SOFT.push({ ...point(i * 18 + a, r), hue: -s, lum: null });
  for (const r of [180, 190]) SOFT.push({ ...point(i * 18, r), hue: 0, lum: null });
}
for (let a = 0; a < 360; a += 45) SOFT.push({ ...point(a, 11), hue: -1, lum: null });

function rate(img, H, either, kind) {
  if (kind === 'soft') return rateSoft(img, H);
  let n = 0, hh = 0, hs = 0, vv = 0, m = 0, lm = 0, ll = 0, ls = 0;
  const lums = [];
  for (const p of PROBES) {
    const w = H[6] * p.x + H[7] * p.y + H[8], x = (H[0] * p.x + H[1] * p.y + H[2]) / w, y = (H[3] * p.x + H[4] * p.y + H[5]) / w;
    if (!(x >= 0 && y >= 0 && x < img.w - 1 && y < img.h - 1)) continue;
    const k = (y | 0) * img.w + (x | 0), v = img.hue[k];
    n++; hs += p.hue * v; vv += v * v; hh += p.hue * p.hue;
    if (p.lum !== null) { const l = img.lum[k]; lums.push(l, p.lum); lm += l; m++; }
  }
  if (n < PROBES.length * 0.55 || !m) return { score: 0, hue: 0, lum: 0, sign: 1 };
  lm /= m;
  for (let i = 0; i < lums.length; i += 2) { ls += (lums[i] - lm) * lums[i + 1]; ll += (lums[i] - lm) ** 2; }
  const side = hs / Math.sqrt(hh * vv + 1e-9), hue = either ? Math.abs(side) : side, lum = ls / Math.sqrt(ll * m + 1e-9);
  return { score: (hue + lum) * (0.7 + 0.3 * n / PROBES.length), hue, lum, sign: either && side < 0 ? -1 : 1 };
}

// Bei E-Dart genügt das Farbmuster. Die Stege sind im kleinen Bild zu schmal für einen Helligkeitsvergleich.
function rateSoft(img, H) {
  let n = 0, hh = 0, hs = 0, vv = 0, hit = 0, on = 0;
  for (const p of SOFT) {
    const w = H[6] * p.x + H[7] * p.y + H[8], x = (H[0] * p.x + H[1] * p.y + H[2]) / w, y = (H[3] * p.x + H[4] * p.y + H[5]) / w;
    if (!(x >= 0 && y >= 0 && x < img.w - 1 && y < img.h - 1)) continue;
    const v = Math.max(-0.35, Math.min(0.35, img.hue[(y | 0) * img.w + (x | 0)]));
    n++; hs += p.hue * v; vv += v * v; hh += p.hue * p.hue;
    if (p.hue) { on++; hit += v * p.hue > 0.02; }
  }
  if (n < SOFT.length * 0.55 || !on) return { score: 0, hue: 0, lum: 0, sign: 1 };
  const hue = hs / Math.sqrt(hh * vv + 1e-9);
  return { score: 2 * hue * (0.7 + 0.3 * n / SOFT.length), hue, lum: hit / on, sign: 1 };
}

// Ellipse durch Punkte als {x, y, A}: A (2x2) bildet die Ellipse auf den Einheitskreis ab.
function fromConic(a, b, c, d, e) { // a x² + b xy + c y² + d x + e y = 1
  const det = 4 * a * c - b * b;
  if (!(det > 0) || !(a > 0)) return null;
  const x = (b * e - 2 * c * d) / det, y = (b * d - 2 * a * e) / det;
  const k = 1 + a * x * x + b * x * y + c * y * y;
  if (!(k > 0)) return null;
  return fromMatrix(x, y, a / k, b / 2 / k, c / k);
}
function fromMatrix(x, y, p, q, r) { // Cholesky
  const u = Math.sqrt(p), v = q / u, w = Math.sqrt(r - v * v);
  return Number.isFinite(u + v + w) && w > 0 ? { x, y, A: [u, v, 0, w] } : null;
}
function fitConic(pts, cx, cy, s) {
  const M = Array.from({ length: 5 }, () => new Float64Array(6));
  for (const p of pts) {
    const x = (p.x - cx) / s, y = (p.y - cy) / s, v = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) M[i][j] += v[i] * v[j]; M[i][5] += v[i]; }
  }
  for (let c = 0; c < 5; c++) {
    let p = c;
    for (let r = c; r < 5; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 5; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 6; k++) M[r][k] -= f * M[c][k]; }
  }
  const q = M.map((r, i) => r[5] / r[i]);
  const el = fromConic(...(q[0] < 0 ? q.map(v => -v) : q)); // Vorzeichen, falls der Ursprung außerhalb liegt
  return q[0] > 0 && el ? { x: el.x * s + cx, y: el.y * s + cy, A: el.A.map(v => v / s) } : null;
}
const off = (el, p) => { const x = p.x - el.x, y = p.y - el.y; return Math.abs(Math.hypot(el.A[0] * x + el.A[1] * y, el.A[3] * y) - 1); };

// Ausgefüllte Scheibe: Umriss aus den äußersten farbigen Punkten je Richtung
function outline(solid, w) {
  let cx = 0, cy = 0;
  for (const i of solid) { cx += i % w; cy += i / w | 0; }
  cx /= solid.length; cy /= solid.length;
  const far = new Array(90).fill(null);
  for (const i of solid) {
    const x = i % w, y = i / w | 0, d = Math.hypot(x - cx, y - cy), k = Math.floor((Math.atan2(y - cy, x - cx) / Math.PI + 1) * 45) % 90;
    if (!far[k] || d > far[k].d) far[k] = { x, y, d };
  }
  let pts = far.filter(Boolean), el = null;
  const scale = Math.max(...pts.map(p => p.d));
  for (const limit of [0.12, 0.06, 0.03]) {
    if (pts.length < 20) return null;
    el = fitConic(pts, cx, cy, scale);
    if (!el) return null;
    pts = far.filter(p => p && off(el, p) < limit);
  }
  return pts.length > 40 ? el : null;
}

function ellipses(img, kind) {
  const { w, h, hue } = img, out = [];
  let seed = 7;
  const rnd = n => { seed = Math.imul(seed, 48271) >>> 0; return seed % n; };
  for (const limit of [0.28, 0.17, 0.1]) {
    const mask = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (Math.abs(hue[i]) > limit) { mask[i] = 2; for (const j of [i - 1, i + 1, i - w, i + w, i - 2, i + 2, i - 2 * w, i + 2 * w]) if (!mask[j]) mask[j] = 1; }
    }
    if (kind === 'soft') for (let pass = 0; pass < 2; pass++) { // breite Stege überbrücken
      const now = mask.slice();
      for (let i = 2 * w; i < mask.length - 2 * w; i++) if (now[i]) for (const j of [i - 1, i + 1, i - w, i + w]) if (!mask[j]) mask[j] = 1;
    }
    const groups = [];
    for (let s = 0; s < mask.length; s++) {
      if (mask[s] !== 2) continue;
      const g = [s], solid = [];
      mask[s] = 0; solid.push(s);
      for (let k = 0; k < g.length; k++) {
        const i = g[k];
        for (const j of [i - 1, i + 1, i - w, i + w]) if (mask[j]) { if (mask[j] === 2) solid.push(j); mask[j] = 0; g.push(j); }
      }
      if (solid.length > w * h * 0.0004) groups.push(solid);
    }
    groups.sort((a, b) => b.length - a.length);
    if (kind === 'soft') { for (const g of groups.slice(0, 3)) { const e = outline(g, w); if (e) out.push(e); } continue; }
    for (const g of groups.slice(0, 8)) {
      const pts = [], step = Math.max(1, g.length / 500);
      for (let k = 0; k < g.length; k += step) { const i = g[k | 0]; pts.push({ x: i % w, y: i / w | 0 }); }
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      let xx = 0, xy = 0, yy = 0;
      for (const p of pts) { xx += (p.x - cx) ** 2; xy += (p.x - cx) * (p.y - cy); yy += (p.y - cy) ** 2; }
      xx *= 2 / pts.length; xy *= 2 / pts.length; yy *= 2 / pts.length;
      const det = xx * yy - xy * xy, scale = Math.sqrt(xx + yy), found = [];
      if (det > 1) { const e = fromMatrix(cx, cy, yy / det, -xy / det, xx / det); if (e) found.push(e); }
      // Zufällige Teilmengen: trennt verbundene Ringe und schließt angeschnittene
      const tries = [];
      for (let t = 0; t < 150; t++) {
        const e = fitConic(Array.from({ length: 6 }, () => pts[rnd(pts.length)]), cx, cy, scale);
        if (!e || 1 / (e.A[0] * e.A[3]) > w * h * 4) continue;
        tries.push({ e, n: pts.reduce((s, p) => s + (off(e, p) < 0.035), 0) });
      }
      tries.sort((a, b) => b.n - a.n);
      for (const t of tries) {
        if (found.length >= 4 || t.n < pts.length * 0.15) break;
        const e = fitConic(pts.filter(p => off(t.e, p) < 0.05), cx, cy, scale) ?? t.e;
        if (found.every(f => Math.hypot(f.x - e.x, f.y - e.y) * e.A[0] + Math.abs(f.A[0] / e.A[0] - 1) + Math.abs(f.A[3] / e.A[3] - 1) > 0.08)) found.push(e);
      }
      out.push(...found);
    }
  }
  return out;
}

// Lage aus Ellipse, Ringradius, perspektivischer Mitte (ex, ey im Einheitskreis) und Drehung
function pose(el, radius, ex, ey, rot) {
  const [p, q, , r] = el.A, back = [1 / p, -q / (p * r), el.x, 0, 1 / r, el.y, 0, 0, 1];
  const e = Math.hypot(ex, ey), c = e ? ex / e : 1, s = e ? ey / e : 0, k = Math.sqrt(1 - e * e);
  const push = mul([c, -s, 0, s, c, 0, 0, 0, 1], mul([1, 0, e, 0, k, 0, e, 0, 1], [c, s, 0, -s, c, 0, 0, 0, 1]));
  const a = rot * Math.PI / 180, turn = [Math.cos(a) / radius, -Math.sin(a) / radius, 0, Math.sin(a) / radius, Math.cos(a) / radius, 0, 0, 0, 1];
  return mul(back, mul(push, turn));
}

function upright(H) {
  let best = null;
  for (let k = 0; k < 10; k++) {
    const h = turned(H, k), c = apply(h, 0, 0), p = apply(h, 0, -170), up = (c.y - p.y) / Math.hypot(p.x - c.x, p.y - c.y);
    if (!best || up > best.up) best = { up, h };
  }
  return best.h;
}

// Justiert eine bekannte Lage am Farbmuster nach. image: {rgba, w, h}. null, wenn es nicht klar passt.
export function refineBoard({ rgba, w, h }, H, kind = 'steel') {
  const cast = castOf(rgba);
  let best = null;
  for (const [blue, k] of kind === 'soft' ? [[true, [1, 1]], [true, cast]] : [[false, [1, 1]], [false, cast], [true, [1, 1]], [true, cast]]) {
    const { hues, lums } = channels(rgba, w, h, k, blue), c = apply(H, 0, 0);
    // Stufe mit etwa 1 mm pro Bildpunkt
    let n = 0;
    while (n < 3 && Math.hypot(apply(H, 0, 170).y - c.y, apply(H, 0, 170).x - c.x) / 2 ** (n + 1) > 150) n++;
    let G = levelH(H, n);
    const at = G => rate({ hue: hues[n].data, lum: lums[n].data, w: hues[n].w, h: hues[n].h }, G, blue, kind);
    if (blue && at(G).sign < 0) flip(hues);
    for (const q of [0, 1, 2]) { const [hp, lp] = patterns(kind)[q]; G = align([{ pattern: hp, image: hues[n] }, { pattern: lp, image: lums[n] }], G, 10).H; }
    const r = at(G);
    G = unlevelH(G, n).map((v, _, a) => v / a[8]);
    const shift = Math.max(...CAL_POINTS.map(p => { const a = apply(G, p.x, p.y), b = apply(H, p.x, p.y); return Math.hypot(a.x - b.x, a.y - b.y); }));
    const size = Math.max(...CAL_POINTS.map(p => { const a = apply(H, p.x, p.y); return Math.hypot(a.x - c.x, a.y - c.y); }));
    if (r.hue > 0.7 && r.lum > 0.7 && shift < size * 0.12 && (!best || r.score > best.score)) best = { score: r.score, hue: r.hue, G };
    if (best?.hue > SURE) break;
  }
  return best && best.G;
}

// rgba: Pixel, w, h. Gibt {points, quality} mit den vier Einmesspunkten zurück oder null.
// prefer: Bauart, die zuletzt gefunden wurde, sie kommt zuerst dran.
export function findBoard(rgba, w, h, prefer) {
  const cast = castOf(rgba), plain = [1, 1];
  let best = null;
  const rings = [[plain, false], [cast, false], [plain, true], [cast, true]], fields = [[plain, true, 'soft'], [cast, true, 'soft']];
  for (const [k, blue, kind] of prefer === 'soft' ? [...fields, ...rings] : [...rings, ...fields]) {
    // Ein schwacher Treffer mit Rot-Grün kann auch eine rot-blaue Scheibe sein. Dann entscheidet der Vergleich.
    if (best && !blue) continue;
    const found = search(rgba, w, h, k, blue, kind);
    if (found && (!best || found.quality > best.quality)) best = found;
    if (best?.hue > SURE) break;
  }
  return best;
}
// Farbstich: Verhältnis von Rot zu Grün und Rot zu Blau auf den hellen Flächen
function castOf(rgba) {
  const px = [];
  for (let j = 0; j < rgba.length; j += 4 * 37) px.push([rgba[j] + rgba[j + 1], (rgba[j] + 5) / (rgba[j + 1] + 5), (rgba[j] + 5) / (rgba[j + 2] + 5)]);
  const bright = px.sort((a, b) => b[0] - a[0]).slice(0, px.length * 0.12 | 0);
  const middle = k => bright.map(p => p[k]).sort((a, b) => a - b)[bright.length >> 1] ?? 1;
  return [middle(1), Math.min(2, Math.max(1, middle(2)))];
}
const flip = levels => { for (const l of levels) for (let i = 0; i < l.data.length; i++) l.data[i] = -l.data[i]; };
function channels(rgba, w, h, [kg, kb], blue) {
  const hue = new Float32Array(w * h), lum = new Float32Array(w * h);
  for (let i = 0, j = 0; i < hue.length; i++, j += 4) {
    const r = rgba[j], g = rgba[j + 1] * kg, b = rgba[j + 2] * (blue ? kb : 1);
    // Rot hebt sich von Grün und Blau ab, Blau von beiden anderen. Creme, Schwarz und Grau bleiben bei null.
    hue[i] = (blue ? Math.max(0, r - Math.max(g, b)) - 1.3 * Math.max(0, b - Math.max(r, g)) : r - g) / (r + g + b + 30);
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
  }
  return { hues: pyramid({ data: hue, w, h }, 4), lums: pyramid({ data: lum, w, h }, 4) };
}
function search(rgba, w, h, cast, blue = false, kind = 'steel') {
  const { hues, lums } = channels(rgba, w, h, cast, blue);
  // Grobe Suche bei höchstens 500 Punkten Kantenlänge
  let n = 0;
  while (n < 3 && Math.max(hues[n].w, hues[n].h) > 520) n++;
  const small = { hue: hues[n].data, lum: lums[n].data, w: hues[n].w, h: hues[n].h };
  const list = [];
  for (const el of ellipses(small, kind)) {
    for (const radius of kind === 'soft' ? [168] : [166, 103]) {
      let best = { score: 0 };
      const step = 0.07 * radius / 166;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let rot = 0; rot < 36; rot += 4) {
        const H = pose(el, radius, a * step, b * step, rot), r = rate(small, H, blue, kind);
        if (r.score > best.score) best = { ...r, H };
      }
      if (best.score > 0.7) list.push(best);
    }
  }
  list.sort((a, b) => b.score - a.score);
  let best = null, sign = 1;
  for (const c of list.slice(0, 4)) {
    let H = c.H, fit = 0;
    if (c.sign !== sign) { flip(hues); sign = c.sign; }
    for (const [level, q, it] of [[n, 0, 15], [n, 1, 10], [n ? n - 1 : 0, 2, 10]]) {
      const [hp, lp] = patterns(kind)[q];
      const r = align([{ pattern: hp, image: hues[level] }, { pattern: lp, image: lums[level] }], levelH(unlevelH(H, n), level), it);
      H = levelH(unlevelH(r.H, level), n); fit = r.fit;
    }
    const r = rate(small, H, blue, kind);
    if (!best || r.score > best.score) best = { ...r, fit, H };
    if (r.score > 1.6) break;
  }
  if (!best || best.hue < 0.55 || best.lum < 0.55 || best.score < 1.2) return null;
  const H = unlevelH(upright(best.H), n);
  return { points: CAL_POINTS.map(p => apply(H, p.x, p.y)), kind, quality: best.score / 2, hue: best.hue, lum: best.lum, fit: best.fit };
}
