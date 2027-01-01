import { hitAt, alternatives, distanceToWire, boardKind, R } from './board.js';
import { Tracker } from './align.js';
import { refineBoard } from './finder.js';

// Entzerrte Draufsicht: alle Schwellen gelten in mm, unabhängig von Kamera und Abstand.
export const N = 580, MM = 0.8;
const C = (N - 1) / 2;
const toBoard = (x, y) => ({ x: (x - C) * MM, y: (y - C) * MM });

// Rechnet den Kameraausschnitt in die Draufsicht um: Helligkeit l und, falls vorhanden, Farbe u (rot-grün)
// und v (blau-grün), jeweils um 128. l = 0 heißt: liegt außerhalb des Bilds.
export function rectify({ data, w, h, rgba }, H) {
  const l = new Float32Array(N * N), u = rgba && new Float32Array(N * N).fill(128), v = rgba && new Float32Array(N * N).fill(128);
  for (let y = 0, i = 0; y < N; y++) {
    const by = (y - C) * MM;
    let X = H[0] * -C * MM + H[1] * by + H[2], Y = H[3] * -C * MM + H[4] * by + H[5], W = H[6] * -C * MM + H[7] * by + H[8];
    for (let x = 0; x < N; x++, i++, X += H[0] * MM, Y += H[3] * MM, W += H[6] * MM) {
      const px = X / W, py = Y / W;
      if (!(px >= 0 && py >= 0 && px < w - 1 && py < h - 1)) continue;
      const ix = px | 0, iy = py | 0, a = px - ix, b = py - iy, k = iy * w + ix;
      const p = (1 - a) * (1 - b), q = a * (1 - b), r = (1 - a) * b, s = a * b;
      l[i] = Math.max(1, data[k] * p + data[k + 1] * q + data[k + w] * r + data[k + w + 1] * s);
      if (!rgba) continue;
      const m = k * 4, n = m + w * 4;
      const R = rgba[m] * p + rgba[m + 4] * q + rgba[n] * r + rgba[n + 4] * s;
      const G = rgba[m + 1] * p + rgba[m + 5] * q + rgba[n + 1] * r + rgba[n + 5] * s;
      const B = rgba[m + 2] * p + rgba[m + 6] * q + rgba[n + 2] * r + rgba[n + 6] * s;
      u[i] = (R - G) / 2 + 128; v[i] = (B - G) / 2 + 128;
    }
  }
  return { l, u, v };
}

// Ansicht als RGB, für die Testdaten
export function toRGB({ l, u, v }) {
  const out = new Uint8ClampedArray(N * N * 3);
  for (let i = 0; i < l.length; i++) {
    const r = u ? (u[i] - 128) * 2 : 0, b = v ? (v[i] - 128) * 2 : 0, g = l[i] - 0.3 * r - 0.11 * b;
    out[i * 3] = g + r; out[i * 3 + 1] = g; out[i * 3 + 2] = g + b;
  }
  return out;
}

// Mittelt mehrere ruhige Bilder, das senkt das Rauschen.
class Average {
  constructor() { this.n = 0; this.outside = new Uint8Array(N * N); }
  add(view) {
    for (let i = 0; i < view.l.length; i++) if (!view.l[i]) this.outside[i] = 1;
    if (!this.n++) { this.sum = { l: view.l.slice(), u: view.u?.slice(), v: view.v?.slice() }; return; }
    for (const c of ['l', 'u', 'v']) {
      const s = this.sum[c], q = view[c];
      if (s) for (let i = 0; i < s.length; i++) s[i] += q[i];
    }
  }
  get view() {
    const f = 1 / this.n, scale = q => q && q.map(x => x * f);
    const l = scale(this.sum.l);
    for (let i = 0; i < l.length; i++) if (this.outside[i]) l[i] = 0;
    return { l, u: scale(this.sum.u), v: scale(this.sum.v) };
  }
}

// Sagt voraus, wie die alte Ansicht unter dem neuen Licht aussähe. Das Handy regelt Belichtung und Farbtemperatur
// laufend nach, und wer davor steht, wirft Schatten. Erst global (Farbumrechnung), dann großflächig (Schattierung).
const GRID = 10;
function relight(from, to) {
  const color = Boolean(from.u && to.u), K = color ? 9 : 3, n = N * N;
  const row = (i, o) => { const l = from.l[i] / 128 - 1; o[0] = 1; o[1] = l; o[2] = l * l; if (color) { const u = (from.u[i] - 128) / 64, v = (from.v[i] - 128) / 64; o[3] = u; o[4] = v; o[5] = u * u; o[6] = v * v; o[7] = u * l; o[8] = v * l; } return o; };
  const idx = [];
  for (let i = 0; i < n; i += 67) if (from.l[i] && to.l[i]) idx.push(i);
  const out = {}, x = new Float64Array(9);
  for (const c of color ? ['l', 'u', 'v'] : ['l']) {
    let q = null, scale = Infinity;
    for (let pass = 0; pass < 6; pass++) {
      const M = Array.from({ length: K }, () => new Float64Array(K + 1)), errors = [];
      for (const i of idx) {
        row(i, x);
        let w = 1;
        if (q) { let p = 0; for (let k = 0; k < K; k++) p += q[k] * x[k]; const e = to[c][i] - p; errors.push(Math.abs(e)); w = 1 / (1 + (e / scale) ** 2) ** 2; }
        for (let r = 0; r < K; r++) { for (let k = 0; k < K; k++) M[r][k] += w * x[r] * x[k]; M[r][K] += w * x[r] * to[c][i]; }
      }
      const s = gauss(M, K);
      if (!s) break;
      q = s;
      if (errors.length) { errors.sort((p, r) => p - r); scale = Math.max(3, errors[errors.length >> 1] * 3); } else scale = 25;
    }
    const o = out[c] = new Float32Array(n);
    if (!q) { o.set(from[c]); continue; }
    const F = from.l, U = from.u, Q = from.v, [q0, q1, q2, q3, q4, q5, q6, q7, q8] = q;
    if (color) for (let i = 0; i < n; i++) { const L = F[i]; if (!L) continue; const l = L / 128 - 1, u = (U[i] - 128) / 64, v = (Q[i] - 128) / 64; o[i] = q0 + l * (q1 + l * q2 + u * q7 + v * q8) + u * (q3 + u * q5) + v * (q4 + v * q6); }
    else for (let i = 0; i < n; i++) { const L = F[i]; if (!L) continue; const l = L / 128 - 1; o[i] = q0 + l * (q1 + l * q2); }
  }
  // Schattierung: je Feld des Rasters der mittlere Helligkeitsfaktor, dazwischen weich überblendet
  const size = N / GRID, gain = new Float32Array(GRID * GRID).fill(1), lists = Array.from({ length: GRID * GRID }, () => []);
  for (let y = 1; y < N; y += 3) for (let x2 = 1; x2 < N; x2 += 3) {
    const i = y * N + x2;
    if (from.l[i] && to.l[i]) lists[(y / size | 0) * GRID + (x2 / size | 0)].push((to.l[i] + 8) / (Math.max(0, out.l[i]) + 8));
  }
  lists.forEach((l, i) => { if (l.length > 40) { l.sort((p, r) => p - r); gain[i] = Math.max(0.5, Math.min(2, l[l.length >> 1])); } });
  for (let y = 0; y < N; y++) for (let x2 = 0; x2 < N; x2++) {
    const i = y * N + x2;
    if (!from.l[i]) continue;
    const gx = Math.max(0, Math.min(GRID - 1.001, (x2 + 0.5) / size - 0.5)), gy = Math.max(0, Math.min(GRID - 1.001, (y + 0.5) / size - 0.5)), ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy, k = iy * GRID + ix;
    const g = (gain[k] * (1 - fx) + gain[k + 1] * fx) * (1 - fy) + (gain[k + GRID] * (1 - fx) + gain[k + GRID + 1] * fx) * fy;
    out.l[i] = Math.max(1, (Math.max(0, out.l[i]) + 8) * g - 8);
    if (color) { out.u[i] = 128 + (out.u[i] - 128) * g; out.v[i] = 128 + (out.v[i] - 128) * g; }
  }
  return out;
}
function gauss(M, n) {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

const COLOR = 1, FLOOR = 12, EDGE = 0.1;

export class Difference {
  // from und to sind Ansichten aus rectify()
  constructor(from, to) {
    const base = relight(from, to), channels = from.u && to.u ? ['l', 'u', 'v'] : ['l'], a = base.l, b = to.l;
    this.base = base; this.before = a; this.after = b;
    const v = this.values = new Float32Array(N * N), raws = channels.map(() => new Float32Array(N * N));
    channels.forEach((c, k) => { const p = base[c], q = to[c], r = raws[k], f = k ? COLOR : 1; for (let i = 0; i < r.length; i++) if (from.l[i] && b[i]) r[i] = (q[i] - p[i]) * f; });
    this.raw = raws[0];
    for (const r of raws) {
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        const m = (r[i] * 4 + (r[i - 1] + r[i + 1] + r[i - N] + r[i + N]) * 2 + r[i - N - 1] + r[i - N + 1] + r[i + N - 1] + r[i + N + 1]) / 16;
        v[i] += m * m;
      }
    }
    for (let i = 0; i < v.length; i++) v[i] = Math.sqrt(v[i]);
    this.smooth = Float32Array.from(v);
    // Der Rand des Kamerabilds wandert beim Wackeln, dort lässt sich nichts vergleichen.
    const out = this.outside = new Uint8Array(N * N);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      if (from.l[i] && b[i]) continue;
      out[i] = 1;
      // Nur am Übergang zum gültigen Bereich muss der Rand verbreitert werden.
      const inside = j => from.l[j] && b[j];
      if (!((x > 0 && inside(i - 1)) || (x < N - 1 && inside(i + 1)) || (y > 0 && inside(i - N)) || (y < N - 1 && inside(i + N)))) continue;
      for (let r = Math.max(0, y - 3); r <= Math.min(N - 1, y + 3); r++) for (let c = Math.max(0, x - 3); c <= Math.min(N - 1, x + 3); c++) out[r * N + c] = 1;
    }
    for (let i = 0; i < v.length; i++) if (out[i]) v[i] = this.smooth[i] = 0;
    // An Kanten der Scheibe reicht ein winziger Versatz oder etwas Unschärfe für einen Unterschied. Wie viel das
    // gerade ausmacht, zeigen die Kanten der ganzen Scheibe; ein Dart verdeckt davon nur einen kleinen Teil.
    const span = new Float32Array(N * N), share = new Int32Array(200), planes = channels.map(c => base[c]);
    let edges = 0;
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        if (out[i] || (v[i] < 3 && (x + y * 2) % 5)) continue; // wo sich nichts tut, reicht eine Stichprobe
        let sum = 0;
        for (const c of planes) {
          let lo = c[i], hi = lo;
          for (let r = i - N; r <= i + N; r += N) for (let j = r - 1; j <= r + 1; j++) { const q = c[j]; if (q < lo) lo = q; else if (q > hi) hi = q; }
          sum += (hi - lo) * (hi - lo);
        }
        span[i] = Math.sqrt(sum);
        if (span[i] > 40 && (x + y * 2) % 5 === 0) { share[Math.min(199, v[i] / span[i] * 200 | 0)]++; edges++; }
      }
    }
    let part = 0, at = 0;
    while (at < 199 && (part += share[at]) < edges * 0.9) at++;
    this.blur = at / 200;
    const edge = Math.max(EDGE, Math.min(0.7, this.blur * 2));
    for (let i = 0; i < v.length; i++) v[i] = Math.max(0, v[i] - span[i] * edge);
    const levels = new Int32Array(2048);
    let m = 0;
    for (let i = 0; i < v.length; i += 7) { if (out[i]) continue; levels[Math.min(2047, v[i] * 8 | 0)]++; m++; }
    let sum = 0, k = 0;
    while ((sum += levels[k]) * 2 < m) k++;
    this.noise = Math.min(4, (k + 1) / 8); // typische Abweichung auf unveränderten Flächen
    this.threshold = Math.min(30, Math.max(FLOOR, this.noise * 8));
    this.points = this.components(25);
    // Licht und Schatten ändern viel Fläche, aber schwach. Ein Pfeil ändert viele Bildpunkte stark.
    this.strong = 0;
    for (const i of this.points) if (v[i] > 45) this.strong++;
    this.area = this.points.length * MM * MM;
  }
  // Zusammenhängende Gebiete über der Schwelle, kleine Flecken entfallen.
  components(min) {
    const { values: v, threshold: t } = this, seen = new Uint8Array(N * N), kept = [];
    this.groups = [];
    for (let s = N; s < v.length - N; s++) {
      if (seen[s] || v[s] <= t) continue;
      const group = [s];
      seen[s] = 1;
      for (let g = 0; g < group.length; g++) {
        const i = group[g];
        for (const j of [i - 1, i + 1, i - N, i + N, i - N - 1, i - N + 1, i + N - 1, i + N + 1]) {
          // Die Randpunkte sind immer 0, deshalb verlässt die Suche das Bild nie.
          if (!seen[j] && v[j] > t) { seen[j] = 1; group.push(j); }
        }
      }
      if (group.length >= min) { this.groups.push(group); for (const i of group) kept.push(i); }
    }
    return kept;
  }
  at(x, y) {
    x = Math.round(x); y = Math.round(y);
    return x < 0 || y < 0 || x >= N || y >= N ? 0 : this.values[y * N + x];
  }
  beyond(x, y) { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= N || y >= N || this.outside[y * N + x] === 1; }
  // Zwischen den Bildpunkten gemittelt und ohne Kantenspielraum, für schwache Spuren
  soft(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= N - 1 || iy >= N - 1) return 0;
    const a = x - ix, b = y - iy, k = iy * N + ix, q = this.smooth;
    return (q[k] * (1 - a) + q[k + 1] * a) * (1 - b) + (q[k + N] * (1 - a) + q[k + N + 1] * a) * b;
  }
  // Helligkeit nachher/vorher, über 3x3 Punkte im Abstand r gemittelt; null auf sehr dunklem Grund.
  ratio(x, y, r = 1) {
    if (x < 2 || y < 2 || x >= N - 3 || y >= N - 3) return null;
    let a = 0, b = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const k = Math.round(y + j * r) * N + Math.round(x + i * r); a += this.before[k]; b += this.after[k]; }
    return a < 9 * 20 ? null : b / a;
  }
}

const POSES = [];
for (let x = -0.24; x <= 0.241; x += 0.08) for (let y = -0.45; y <= 0.151; y += 0.1) POSES.push([x, y]);

// Findet den Einstichpunkt. Weil die Kameraposition bekannt ist, lässt sich für jeden denkbaren Einstich
// vorhersagen, wo Schaft und Flight erscheinen. Gesucht wird die Stelle, an der das am besten passt.
const TIP_LENGTH = 17, TIP_SPREAD = 6; // sichtbare Stahlspitze in mm: breit angesetzt, wird je Spieler gelernt
const AXIS = -30, LOW = 12, HIGH = 14, FRONT = 0.5, PRIOR = 1.5, CUT = 0.3, TIP = 1, DEEP = 6, LONG = 20, NECK = 5, LATER = 0;

export class DartLocator {
  constructor(foot, height) {
    this.foot = foot; this.height = height;
    this.tipLength = TIP_LENGTH; this.tipSpread = TIP_SPREAD;
  }

  // Punkt des Pfeils, l mm hinter der Spitze (tx,ty in mm), in Bildpunkten der Draufsicht.
  px(tx, ty, pose, l) {
    const k = this.height / (this.height - l * 0.97), f = this.foot;
    return [(f.x + (tx + pose[0] * l - f.x) * k) / MM + C, (f.y + (ty + pose[1] * l - f.y) * k) / MM + C];
  }

  locate(d) {
    if (d.points.length < 60) return null;
    const step = Math.max(1, d.points.length / 2500 | 0), kept = [];
    for (let k = 0; k < d.points.length; k += step) {
      const i = d.points[k], t = toBoard(i % N, i / N | 0);
      let best = { score: Math.max(7, (kept[0]?.score ?? 0) * 0.7) }; // etwa ein Drittel der Länge muss sichtbar sein
      for (const pose of POSES) {
        let s = this.score(t.x, t.y, pose, d, best.score);
        if (s > best.score && this.looksLikeShadow(t.x, t.y, pose, d)) s *= 0.5;
        if (s > best.score) best = { score: s, tip: t, pose };
      }
      if (!best.tip) continue;
      // Mehrere Vermutungen behalten, entschieden wird erst an der Spitze.
      const near = kept.findIndex(c => Math.hypot(c.tip.x - t.x, c.tip.y - t.y) < 10);
      if (near < 0) kept.push(best); else if (kept[near].score < best.score) kept[near] = best;
      kept.sort((p, q) => q.score - p.score);
      kept.length = Math.min(kept.length, 6);
    }
    let result = null;
    for (const c of kept) {
      if (c.score < kept[0].score * 0.7) break;
      const r = this.trace(c, d);
      if (r && (!result || r.score + c.score > result.total)) result = { ...r, total: r.score + c.score };
    }
    this.last = result;
    return result?.tip ?? null;
  }

  // Verfolgt den Pfeil von hinten nach vorn: Achse aus Barrel und Schaft, dann der Anfang des dicken Barrels,
  // dann das Ende der dünnen Stahlspitze davor.
  trace({ tip, pose }, d) {
    let [ox, oy] = this.px(tip.x, tip.y, pose, 0);
    const [ex, ey] = this.px(tip.x, tip.y, pose, 75), reach = Math.hypot(ex - ox, ey - oy);
    if (!(reach > 8)) return null;
    let ux = (ex - ox) / reach, uy = (ey - oy) / reach;
    // 1. Achse
    for (let pass = 0; pass < 5; pass++) {
      const band = [8, 7, 6, 5, 5][pass];
      let w = 0, cx = 0, cy = 0, xx = 0, xy = 0, yy = 0;
      const pts = [];
      for (const i of d.points) {
        const x = i % N, y = i / N | 0, rx = x - ox, ry = y - oy, t = rx * ux + ry * uy;
        if (t < AXIS || t > reach || Math.abs(rx * uy - ry * ux) > band) continue;
        const q = Math.min(d.values[i], 60);
        pts.push([x, y, q]); w += q; cx += x * q; cy += y * q;
      }
      if (pts.length < 30) return null;
      cx /= w; cy /= w;
      for (const [x, y, q] of pts) { xx += (x - cx) ** 2 * q; xy += (x - cx) * (y - cy) * q; yy += (y - cy) ** 2 * q; }
      const a = 0.5 * Math.atan2(2 * xy, xx - yy), sign = Math.cos(a) * ux + Math.sin(a) * uy < 0 ? -1 : 1, nx = Math.cos(a) * sign, ny = Math.sin(a) * sign;
      if (nx * ux + ny * uy < 0.9) return null;
      const t = (ox - cx) * nx + (oy - cy) * ny;
      ox = cx + nx * t; oy = cy + ny * t; ux = nx; uy = ny;
    }
    // 2. Barrel: der längste Abschnitt, der deutlich breiter ist als eine Spitze
    const T0 = -160, STEP = 0.5, COUNT = Math.round((reach - T0) / STEP), soft = (t, o) => d.soft(ox + ux * t - uy * o, oy + uy * t + ux * o);
    const width = new Float32Array(COUNT);
    for (let k = 0; k < COUNT; k++) {
      const t = T0 + k * STEP, row = [];
      let peak = 0;
      for (let o = -7; o <= 7; o += 0.5) { const q = soft(t, o); row.push(q); if (Math.abs(o) <= 3 && q > peak) peak = q; }
      const limit = Math.max(12, peak * 0.3);
      // vom Rand der Mitte aus zusammenhängend zählen
      let from = -1, to = -1;
      for (let j = 8; j <= 20; j++) if (row[j] > limit) { if (from < 0) from = j; to = j; }
      if (from < 0) continue;
      while (from > 0 && row[from - 1] > limit) from--;
      while (to < row.length - 1 && row[to + 1] > limit) to++;
      width[k] = (to - from + 1) * 0.5;
    }
    // Übliche Breite des dicken Teils; halb so breit gilt als Übergang zur Spitze.
    const thick = Array.from(width).filter(w => w >= 4.5).sort((p, q) => p - q);
    if (thick.length < 24) return null;
    const limit = Math.max(5.5, Math.min(12, thick[thick.length * 0.6 | 0]) * 0.55), runs = [];
    for (let k = 0; k < COUNT; k++) {
      if (width[k] < limit) continue;
      const r = runs.at(-1);
      if (r && k - r[1] <= 10) r[1] = k; else runs.push([k, k]);
    }
    if (!runs.length) return null;
    let main = runs.reduce((p, r, i) => r[1] - r[0] > runs[p][1] - runs[p][0] ? i : p, 0), front = runs[main][0];
    if (runs[main][1] - front < 20) return null;
    // Griffige Barrels sind gemustert: Weiter vorn kann nach einer Lücke noch ein längeres breites Stück folgen.
    for (; main > 0 && runs[main][0] - runs[main - 1][1] < 24 && runs[main - 1][1] - runs[main - 1][0] >= 24; main--) front = runs[main - 1][0];
    // Liegt der Schatten dicht an der Stahlspitze, sind beide zusammen so breit wie ein Barrel. Dahinter wird es
    // noch einmal schmal. Darum kommt jeder solche Neuanfang als Barrelanfang in Frage, und die Spitze entscheidet.
    const fronts = [front];
    for (let k = front + 1, thin = 0; k < runs.at(-1)[1] && k < front + 90; k++) {
      if (width[k] < limit) thin++; else { if (thin >= NECK) fronts.push(k); thin = 0; }
    }
    // 3. Spitze: heller oder dunkler als die Streifen links und rechts davon. Ein Schatten ist breit und weich.
    const lines = t => { let m = 0; for (let o = -1; o <= 1; o += 0.5) m = Math.max(m, soft(t, o)); return m; };
    const excess = t => Math.max(0, lines(t) - Math.max(0, Math.min(soft(t, -4) + soft(t, -5), soft(t, 4) + soft(t, 5)) / 2));
    let best = null;
    for (const f of fronts) {
      const barrel = T0 + f * STEP, contrast = [];
      for (let j = 0; j < 130; j++) contrast.push(excess(barrel - j * STEP));
      // Gemessen wird am Kontrast dieser Spitze: Was davor viel schwächer ist, gehört zum Schatten.
      const near = contrast.slice(6, 26).sort((p, q) => p - q), typical = near[near.length * 0.6 | 0];
      const low = Math.max(LOW, typical * CUT), high = Math.max(HIGH, typical * CUT), evidence = contrast.map(q => Math.max(0, Math.min(1, (q - low) / high)));
      // Umrechnung: sichtbare Länge im Bild -> Millimeter am Pfeil
      const at = toBoard(ox + ux * barrel, oy + uy * barrel), per = l => { const [x0, y0] = this.px(at.x, at.y, pose, -l), [x1, y1] = this.px(at.x, at.y, pose, 0); return Math.hypot(x1 - x0, y1 - y0); };
      let sum = 0, l = 0;
      for (let j = 0; j < evidence.length; j++) {
        sum += (evidence[j] - 0.35) * STEP;
        while (per(l) < j * STEP && l < 60) l += 0.25;
        if (l > 40) break;
        if (l < 4) continue;
        let ahead = 0;
        for (let k = 2; k < 14; k++) ahead += evidence[Math.min(evidence.length - 1, j + k)] * STEP;
        const s = sum - ahead * FRONT - this.unlikely(l) - (f === front ? 0 : LATER);
        if (!best || s > best.s) best = { s, j, l, barrel, at, evidence };
      }
    }
    if (!best) return null;
    const { barrel, at, evidence } = best, end = barrel - best.j * STEP + TIP;
    // quer nachführen, wenn die Spitze gut zu sehen ist
    let w = 0, c = 0;
    for (let t = end + 1; t < Math.min(barrel - 3, end + 9); t += 0.5) for (let o = -2.5; o <= 2.5; o += 0.5) { const q = Math.max(0, soft(t, o) - LOW * 2); w += q; c += q * o; }
    const side = w > 60 ? Math.max(-1.5, Math.min(1.5, c / w)) : 0, x = ox + ux * end - uy * side, y = oy + uy * end + ux * side;
    let seen = 0;
    for (let j = 0; j < best.j; j++) seen += evidence[j] / best.j;
    return { score: best.s, seen, length: best.l, tip: toBoard(x, y), barrel: at };
  }

  // Wie sehr eine sichtbare Spitzenlänge gegen die gelernte spricht. Kürzer kommt vor (der Pfeil steckt tiefer),
  // viel länger nicht, sobald die Länge gelernt ist.
  unlikely(l) {
    const off = l - this.tipLength, q = off < 0 ? off / Math.max(this.tipSpread, DEEP) : off / this.tipSpread;
    return PRIOR * (off < 0 ? Math.min(4, q * q) : Math.min(this.tipSpread < TIP_SPREAD ? LONG : 4, q * q));
  }

  score(tx, ty, pose, d, needed) {
    const t = d.threshold, [sx, sy] = this.px(tx, ty, pose, 0), [ex, ey] = this.px(tx, ty, pose, 125);
    const len = Math.hypot(ex - sx, ey - sy);
    if (len < 8) return 0;
    const ux = (ex - sx) / len, uy = (ey - sy) / len;
    let s = 0, hidden = 0;
    for (let l = 2; l <= 125; l += 5) {
      const p = this.px(tx, ty, pose, l);
      if (d.beyond(p[0], p[1])) { hidden++; continue; } // ragt aus dem Kamerabild
      const v = d.at(p[0], p[1]);
      s += v > t ? 0.6 + 0.4 * Math.min(v, 50) / 50 : -0.4;
    }
    if (hidden > 17) return 0;
    s *= 25 / (25 - hidden * 0.8);
    if (s <= needed) return s; // ab hier kommen nur noch Abzüge
    for (let a = 8; a <= 16; a += 2) if (d.at(sx - ux * a, sy - uy * a) > t) s -= 1.2; // vor der Spitze ist nichts
    const beside = (l, o, w) => { // neben dem Pfeil ist nichts
      const [x, y] = this.px(tx, ty, pose, l);
      if (d.at(x - uy * o, y + ux * o) > t) s -= w;
      if (d.at(x + uy * o, y - ux * o) > t) s -= w;
    };
    for (const l of [6, 12, 18, 24]) beside(l, 5.5, 0.8);
    for (const l of [20, 30, 40, 50, 60]) beside(l, 10, 0.6);
    for (const l of [172, 184, 196, 208]) { // hinter dem Flight ist Schluss, sonst war es ein rückwärts gelesener Schatten
      const p = this.px(tx, ty, pose, l);
      if (d.at(p[0], p[1]) > t) s -= 1.5;
    }
    return s;
  }

  // Ein Schatten dunkelt überall um denselben Faktor ab, ein Pfeil hat wechselnde Farben.
  looksLikeShadow(tx, ty, pose, d) {
    const r = [];
    for (let l = 2; l <= 125; l += 5) {
      const [x, y] = this.px(tx, ty, pose, l), q = d.at(x, y) > 5 ? d.ratio(x, y) : null;
      if (q !== null) r.push(q);
    }
    if (r.length < 8) return false;
    r.sort((a, b) => a - b);
    const m = r[r.length >> 1];
    return m > 0.35 && m < 0.95 && r.filter(q => Math.abs(q - m) < 0.08).length > r.length * 0.65;
  }
}

// Bildpunkte, an denen ein Dart die Scheibe deutlich verändert hat
// Bildpunkte eines steckenden Darts und wie stark er sich dort von der leeren Scheibe abhebt
export function sampleOf(d, bare = d) {
  const strong = d.points.filter(i => d.values[i] > 35 && bare.smooth[i] > 30), step = Math.max(1, strong.length / 500);
  const at = [], level = [];
  for (let k = 0; k < strong.length; k += step) { const i = strong[k | 0]; at.push(i); level.push(bare.smooth[i]); }
  return { at, level };
}
const cleanAt = (bare, i, level = 0) => bare.smooth[i] < Math.max(BARE, level * 0.4);
export const gone = ({ at, level }, bare) => at.filter((i, k) => cleanAt(bare, i, level[k])).length >= at.length * 0.65;

// Kommt etwas dazu oder verschwindet es? Gleiche Felder haben überall fast dieselbe Farbe. Das Bild, in dem die Stelle
// stärker von ihrer Feldfarbe abweicht, ist das mit dem Pfeil.
const fieldOf = {};
function fields() {
  const kind = boardKind();
  if (fieldOf[kind]) return fieldOf[kind];
  const f = new Int8Array(N * N).fill(-1);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const p = toBoard(x, y), q = Math.hypot(p.x, p.y);
    if (q > R.doubleOut - 2 || q < R.outer + 2 || [R.tripleIn, R.tripleOut, R.doubleIn].some(w => Math.abs(w - q) < 1.8)) continue;
    const a = (Math.atan2(p.x, -p.y) * 180 / Math.PI + 369) % 360;
    if (q * Math.sin(Math.min(a % 18, 18 - a % 18) * Math.PI / 180) < 1.8) continue;
    f[i] = (Math.floor(a / 18) % 2) * 2 + ((q > R.tripleIn && q < R.tripleOut) || q > R.doubleIn ? 1 : 0);
  }
  return fieldOf[kind] = f;
}
const tileOf = i => ((i / N | 0) * 4 / N | 0) * 4 + ((i % N) * 4 / N | 0);
// Typische Farbe je Feldart und Bildgegend, ohne die veränderten Stellen
function typical(view, changed) {
  const f = fields(), lists = new Map(), out = new Map();
  for (let y = 1; y < N; y += 4) for (let x = 1; x < N; x += 4) {
    const i = y * N + x;
    if (f[i] < 0 || changed[i] || !view.l[i]) continue;
    const k = f[i] * 16 + tileOf(i);
    if (!lists.has(k)) lists.set(k, []);
    lists.get(k).push(i);
  }
  const middle = (list, c) => { const q = list.map(i => c[i]).sort((a, b) => a - b); return q[q.length >> 1]; };
  for (const [k, list] of lists) if (list.length > 10) out.set(k, [middle(list, view.l), view.u ? middle(list, view.u) : 0, view.v ? middle(list, view.v) : 0]);
  return i => {
    const e = f[i] < 0 ? null : out.get(f[i] * 16 + tileOf(i));
    return e ? Math.min(80, Math.abs(view.l[i] - e[0]) + (view.u ? 1.5 * (Math.abs(view.u[i] - e[1]) + Math.abs(view.v[i] - e[2])) : 0)) : null;
  };
}
// Ersetzt in from alle Stellen, an denen dort ein Pfeil steckte und to die freie Scheibe zeigt. null, wenn es keine gibt.
export function heal(from, to, d) {
  const changed = new Uint8Array(N * N);
  for (const i of d.points) changed[i] = 1;
  const a = typical(from, changed), b = typical(to, changed), gone = [], added = [], open = [];
  for (const group of d.groups) {
    let p = 0, q = 0, n = 0;
    for (const i of group) { if (d.values[i] < 30) continue; const u = a(i), v = b(i); if (u !== null && v !== null) { p += u; q += v; n++; } }
    const side = n >= 25 ? (q - p) / (p + q) : 0;
    (side < -0.2 ? gone : side > 0.2 ? added : open).push(group);
  }
  if (!gone.length) return null;
  // Flights über dem Zahlenring lassen sich nicht einzeln beurteilen, sie gehören zum nächsten Pfeil.
  const reach = (g, list) => {
    let best = Infinity;
    for (const o of list) for (let i = 0; i < g.length; i += 9) for (let k = 0; k < o.length; k += 9) best = Math.min(best, Math.hypot(g[i] % N - o[k] % N, (g[i] / N | 0) - (o[k] / N | 0)));
    return best;
  };
  const near = [...gone];
  for (const g of open) if (reach(g, near) <= reach(g, added)) gone.push(g);
  // from in das Licht von to umgerechnet, damit die eingesetzten Stellen nicht auffallen
  const out = { l: Float32Array.from(d.base.l) };
  if (from.u && to.u) for (const c of ['u', 'v']) out[c] = Float32Array.from(d.base[c] ?? from[c]);
  for (let i = 0; i < out.l.length; i++) if (!from.l[i]) out.l[i] = 0;
  for (const i of gone.flat()) for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
    const k = i + y * N + x;
    if (k < 0 || k >= out.l.length || !to.l[k]) continue;
    out.l[k] = to.l[k];
    if (out.u) { out.u[k] = to.u[k]; out.v[k] = to.v[k]; }
  }
  return out;
}

const MIN_STRONG = 60, MAX_STRONG = 9000, BARE = 24;
const SETTLE = 0.35, MAX_AREA = 16000, LEFT = 4;

// Wartet auf Ruhe und vergleicht dann mit dem letzten ruhigen Bild.
// Ereignisse: {type:'dart', hit, alternatives, certain, tip}, {type:'unclear'}, {type:'cleared'}
export class Detector {
  constructor(m, foot, camHeight) {
    this.cells = null;
    this.lengths = new Map(); this.player = null;
    this.reset();
    this.aim(m, foot, camHeight);
  }
  // Neue Lage der Scheibe im Bild, zum Beispiel nach einem Stoß ans Stativ.
  aim(m, foot, camHeight) {
    this.start = m; this.tracker = null; this.lostSince = null; this.adopt = 'aim';
    this.locator = new DartLocator(foot, camHeight);
    this.tune();
  }
  // Das nächste ruhige Bild gilt als leere Scheibe.
  reset() {
    this.reference = this.empty = null; this.past = []; this.leftSince = null;
    this.stuck = []; this.stillSince = null; this.checked = false; this.failedSince = null; this.state = 'starting';
  }
  // image: {data, w, h} mit der Helligkeit des Ausschnitts, time in Sekunden
  process(image, time) {
    // Zuerst das Wackeln der Kamera herausrechnen.
    this.tracker ??= new Tracker(image, this.start);
    const { ok, H } = this.tracker.track(image);
    if (!ok) {
      this.lostSince ??= time;
      this.stillSince = null; this.checked = false; this.cells = null;
      if (time - this.lostSince > 1) this.state = 'blocked';
      // Noch kein Vergleichsbild: Vielleicht stand beim Start jemand davor, also neu ansetzen.
      if (!this.reference && time - this.lostSince > 1) { this.tracker = null; this.lostSince = null; }
      return null;
    }
    this.lostSince = null;
    let view = rectify(image, H);
    if (this.moved(view.l)) {
      this.average = new Average(); this.average.add(view);
      this.stillSince = null; this.checked = false;
      this.state = this.reference ? 'moving' : 'starting';
      return null;
    }
    this.stillSince ??= time;
    this.average.add(view);
    if (time - this.stillSince < SETTLE) return null;
    view = this.average.view;
    this.latest = view;
    if (this.checked) this.average = new Average(); // danach nur noch ab und zu vergleichen
    if (this.adopt === 'aim') {
      // Erster Durchgang: Lage am Farbmuster der Scheibe nachjustieren, falls die Kamera seit dem Einmessen gewackelt hat.
      this.tracker = new Tracker(image, (image.rgba && refineBoard(image, H, boardKind())) || H); // ruhiges Bild als Muster
      this.cells = null; this.stillSince = null; this.adopt = 'view';
      return null;
    }
    if (!this.reference || this.adopt) {
      // Zweiter Durchgang: gemitteltes Bild als Vergleich
      this.adopt = null;
      if (!this.reference || !this.darts) this.setEmpty(view);
      this.reference = view;
      this.state = 'ready'; this.checked = true; this.refreshed = time;
      this.average = new Average();
      // Während der verdeckten Sicht können die Darts gezogen worden sein.
      return this.darts ? this.recheck(view, time) : null;
    }
    return this.judge(view, time);
  }

  // Vergleicht ein ruhiges, gemitteltes Bild mit dem, was bisher bekannt ist.
  judge(view, time) {
    if (this.checked) {
      // Schatten und Belichtung ändern sich oft erst nach dem Ziehen: Solange Darts gemerkt sind, immer wieder nachsehen.
      if (this.darts && time - this.refreshed > 1) {
        const event = this.recheck(view, time);
        if (event) return event;
        if (this.state === 'blocked') { this.checked = false; this.refreshed = time; return null; }
      }
      if (this.state === 'ready' && time - this.refreshed > 1) { // langsame Lichtänderung nachführen
        this.refreshed = time;
        const d = new Difference(this.reference, view);
        if (d.strong < MIN_STRONG) {
          this.reference = view;
          if (!this.darts) this.setEmpty(view);
        } else this.checked = false;
      } else if (this.state === 'blocked' && !this.stuck.length && time - this.stillSince > 8) this.reset(); // Umgebung hat sich geändert
      return null;
    }
    this.checked = true; this.refreshed = time;
    const bare = this.stuck.length ? new Difference(this.empty, view) : null;
    if (bare) {
      const event = this.recheck(view, time, bare);
      if (event) return event;
      if (this.leftSince !== null) { this.checked = false; return null; } // erst klären, was da noch steckt
    }
    let d = new Difference(this.reference, view);
    if (d.area > MAX_AREA && d.strong > MAX_STRONG) { this.state = 'blocked'; return null; }
    this.state = 'ready';
    if (d.strong < MIN_STRONG) { // nichts, oder nur anderes Licht
      this.reference = view; this.failedSince = null;
      if (!this.stuck.length) this.setEmpty(view);
      return null;
    }
    // Sieht die Stelle wieder leer aus, wurde ein Dart gezogen; die übrigen stecken noch.
    if (this.stuck.length) {
      const spots = d.points.filter(i => d.values[i] > 45);
      if (spots.filter(i => bare.smooth[i] < BARE).length > spots.length * 0.7) {
        this.stuck = this.stuck.filter(p => !gone(p, bare));
        this.reference = view; this.failedSince = null;
        return this.stuck.length ? null : this.clear(view);
      }
    } else if (this.unnoticed(d, view)) return this.clear(view);
    const better = heal(this.reference, view, d);
    if (better) { // hier ist etwas verschwunden, das ist kein Wurf
      this.reference = better; d = new Difference(better, view);
      if (!this.stuck.length) this.empty = better;
      if (d.strong < MIN_STRONG) {
        this.failedSince = null;
        if (!this.stuck.length) return this.clear(view);
        this.reference = view;
        return null;
      }
    }
    const tip = this.locator.locate(d);
    if (!tip) {
      // Erst melden, wenn es bleibt: Eine Hand oder ein verwackeltes Bild ist gleich wieder weg.
      this.failedSince ??= time;
      if (time - this.failedSince < 1.2) { this.checked = false; return null; }
    }
    this.failedSince = null;
    this.evidence = { from: this.reference, to: view }; // für die Testdaten
    this.reference = view;
    if (!tip && d.strong < MIN_STRONG * 5) return null; // zu wenig, um nach einem Dart zu fragen
    this.stuck.push(sampleOf(d, bare ?? d));
    if (!tip) return { type: 'unclear' };
    this.learn();
    return { type: 'dart', tip, hit: hitAt(tip), alternatives: alternatives(tip).slice(0, 3), certain: distanceToWire(tip) >= 2.5 && this.locator.last.seen > 0.6 };
  }
  get darts() { return this.stuck.length; }

  clear(view) {
    this.reference = view; this.setEmpty(view);
    this.stuck = []; this.state = 'ready'; this.failedSince = this.leftSince = null;
    return { type: 'cleared' };
  }
  // Frühere leere Scheiben bleiben als Vergleich erhalten, höchstens alle 5 Sekunden eine.
  setEmpty(view) {
    const now = performance.now();
    if (this.empty && !(now - this.kept < 5000)) { this.past = [this.empty, ...this.past].slice(0, 3); this.kept = now; }
    this.empty = view;
  }

  // Sind alle bekannten Darts verschwunden? Jeder wird an seinen eigenen Bildpunkten geprüft,
  // damit Licht und Schatten auf der übrigen Scheibe keine Rolle spielen.
  recheck(view, time, bare = new Difference(this.empty, view)) {
    const gap = () => bare.strong >= MIN_STRONG && !this.stuck.every(p => gone(p, bare));
    let occupied = gap();
    if (occupied) {
      // Steckte beim Einlesen noch ein Pfeil? Dann die falsche leere Scheibe ausbessern und neu vergleichen.
      const better = heal(this.empty, view, bare);
      if (better) { this.empty = better; bare = new Difference(better, view); occupied = gap(); }
    }
    if (occupied) { this.leftSince = null; return null; }
    if (!this.other(bare)) return this.clear(view);
    // Woanders steckt noch ein Pfeil: übersehen und gleich auch gezogen, oder schon der nächste Wurf.
    this.leftSince ??= time;
    if (time - this.leftSince < LEFT) return null;
    this.reference = this.empty; this.stuck = []; this.leftSince = null; this.checked = false; this.state = 'ready';
    return { type: 'cleared' };
  }
  pulled(bare) { return (bare.strong < MIN_STRONG || this.stuck.every(p => gone(p, bare))) && !this.other(bare); }
  other(bare) {
    if (bare.strong < MIN_STRONG * 5) return false;
    const tip = this.locator.locate(bare), seen = this.locator.last;
    return Boolean(tip && Math.hypot(tip.x, tip.y) < 178 && seen.seen > 0.7 && seen.total > 24);
  }
  // Ein Pfeil, der unbemerkt schon im Vergleichsbild steckte, wurde gezogen: Dann sieht die Stelle wieder aus wie früher.
  unnoticed(d, view) {
    const spots = d.points.filter(i => d.values[i] > 45);
    return this.past.some(old => { const p = new Difference(old, view); return spots.filter(i => p.smooth[i] < BARE).length > spots.length * 0.7; });
  }

  // Jeder wirft andere Pfeile: Die sichtbare Spitzenlänge wird je Spieler aus klaren Würfen gelernt.
  setPlayer(id, lengths) { this.player = id; if (lengths) this.lengths.set(id, lengths); this.tune(); }
  learn() {
    const t = this.locator.last;
    if (!(t.seen > 0.85) || t.length < 6 || t.length > 30) return; // halb verdeckte Pfeile verfälschen
    const list = this.lengths.get(this.player) ?? [];
    list.push(t.length);
    if (list.length > 15) list.shift();
    this.lengths.set(this.player, list);
    this.tune();
  }
  tune() {
    const list = [...(this.lengths.get(this.player) ?? [])].sort((a, b) => a - b), L = this.locator;
    if (list.length < 4) { L.tipLength = TIP_LENGTH; L.tipSpread = TIP_SPREAD; return; }
    const m = list[list.length >> 1], off = list.map(q => Math.abs(q - m)).sort((a, b) => a - b)[list.length >> 1];
    L.tipLength = m; L.tipSpread = Math.max(3, Math.min(TIP_SPREAD, off * 2.5));
  }
  // Grobe Zellen (4x4 Punkte) mitteln das Rauschen heraus.
  moved(image) {
    const c = N / 4, cells = new Float32Array(c * c);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0, row = (y >> 2) * c; x < N; x++, i++) cells[row + (x >> 2)] += image[i] || -1e6;
    const old = this.cells;
    this.cells = cells;
    if (!old) return true;
    let changed = 0;
    for (let i = c; i < cells.length - c; i++) {
      if (cells[i] < 0 || old[i] < 0) continue; // am Bildrand
      const edge = Math.abs(old[i + 1] - old[i - 1]) + Math.abs(old[i + c] - old[i - c]);
      if (Math.abs(cells[i] - old[i]) > 128 + edge * 0.12) changed++;
    }
    return changed > (boardKind() === 'soft' ? 100 : 12); // breite weiße Stege flimmern schon bei leichtem Wackeln
  }
}
