import { hitAt, alternatives, distanceToWire } from './board.js';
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

// Das Handy regelt die Belichtung selbst nach. Je Helligkeitsstufe wird deshalb die übliche Änderung
// bestimmt und abgezogen; ein Dart ist zu klein, um diesen Mittelwert zu verschieben.
function exposureShift(a, b, base) {
  const BINS = 8, hist = Array.from({ length: BINS }, () => new Int32Array(511)), count = new Int32Array(BINS), mean = new Float64Array(BINS);
  let total = 0;
  for (let i = 0; i < a.length; i += 5) {
    if (!a[i] || !b[i] || !base[i]) continue;
    const k = Math.min(7, base[i] >> 5);
    hist[k][Math.round(b[i] - a[i]) + 255]++; count[k]++; mean[k] += base[i]; total++;
  }
  const knots = [];
  for (let k = 0; k < BINS; k++) {
    if (count[k] < total * 0.04) continue;
    let sum = 0, m = 0;
    while ((sum += hist[k][m]) * 2 < count[k]) m++;
    knots.push([mean[k] / count[k], Math.max(-35, Math.min(35, m - 255))]);
  }
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const j = knots.findIndex(q => q[0] >= v);
    if (!knots.length) lut[v] = 0;
    else if (j === 0) lut[v] = knots[0][1];
    else if (j < 0) lut[v] = knots.at(-1)[1];
    else {
      const [p, q] = [knots[j - 1], knots[j]];
      lut[v] = p[1] + (q[1] - p[1]) * (v - p[0]) / (q[0] - p[0]);
    }
  }
  return lut;
}

const COLOR = 1, FLOOR = 12, EDGE = 0.1, AHEAD = 1.5, SIDE = 0.5, HULL = 0.5, LEVEL = 0.5, TIP = 0, SHADE = 0.06, MIN_TIP = 0;

// Geglättete Abweichung eines Kanals, abzüglich der üblichen Änderung je Helligkeitsstufe
function channelDifference(a, b, base, raw) {
  const shift = exposureShift(a, b, base), out = new Float32Array(N * N);
  for (let i = 0; i < raw.length; i++) raw[i] = base[i] && b[i] && a[i] ? b[i] - a[i] - shift[base[i] | 0] : 0;
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      out[i] = Math.abs(raw[i] * 4 + (raw[i - 1] + raw[i + 1] + raw[i - N] + raw[i + N]) * 2
        + raw[i - N - 1] + raw[i - N + 1] + raw[i + N - 1] + raw[i + N + 1]) / 16;
    }
  }
  return out;
}

export class Difference {
  // from und to sind Ansichten aus rectify()
  constructor(from, to) {
    const a = from.l, b = to.l, raw = new Float32Array(N * N), v = channelDifference(a, b, a, raw);
    this.before = a; this.after = b; this.values = v; this.raw = raw;
    const channels = from.u && to.u ? [a, from.u, from.v] : [a];
    if (channels.length > 1) {
      // Mehr Licht macht auch die Farben kräftiger, je nach Kamera verschieden stark. Alles zwischen
      // „gleich geblieben“ und „voll mitgegangen“ gilt deshalb als unverändert.
      const shift = exposureShift(a, b, a), gain = Float32Array.from(shift, (q, i) => i < 25 ? 1 : Math.max(0.6, Math.min(1.6, (i + q) / i)));
      const nearest = (c, d) => {
        const o = new Float32Array(c.length);
        for (let i = 0; i < o.length; i++) { const p = c[i], q = 128 + (p - 128) * gain[a[i] | 0]; o[i] = Math.max(Math.min(p, q), Math.min(Math.max(p, q), d[i])); }
        return o;
      };
      const cu = channelDifference(nearest(from.u, to.u), to.u, a, new Float32Array(N * N)), cv = channelDifference(nearest(from.v, to.v), to.v, a, new Float32Array(N * N));
      for (let i = 0; i < v.length; i++) v[i] = Math.hypot(v[i], cu[i] * COLOR, cv[i] * COLOR);
    }
    this.smooth = Float32Array.from(v);
    // An Kanten der Scheibe reicht ein winziger Versatz oder etwas Unschärfe für einen Unterschied. Wie viel das
    // gerade ausmacht, zeigen die Kanten der ganzen Scheibe; ein Dart verdeckt davon nur einen kleinen Teil.
    // Der Rand des Kamerabilds wandert beim Wackeln, dort lässt sich nichts vergleichen.
    const out = new Uint8Array(N * N);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      if (a[i] && b[i]) continue;
      for (let r = Math.max(0, y - 3); r <= Math.min(N - 1, y + 3); r++) for (let c = Math.max(0, x - 3); c <= Math.min(N - 1, x + 3); c++) out[r * N + c] = 1;
    }
    for (let i = 0; i < v.length; i++) if (out[i]) v[i] = this.smooth[i] = 0;
    const span = new Float32Array(N * N), share = new Int32Array(200);
    let edges = 0;
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        let sum = 0;
        for (const c of channels) {
          let lo = c[i], hi = lo;
          for (let r = i - N; r <= i + N; r += N) for (let j = r - 1; j <= r + 1; j++) { const q = c[j]; if (q < lo) lo = q; else if (q > hi) hi = q; }
          sum += (hi - lo) * (hi - lo);
        }
        span[i] = Math.sqrt(sum);
        if (span[i] > 40 && a[i] && b[i]) { share[Math.min(199, v[i] / span[i] * 200 | 0)]++; edges++; }
      }
    }
    let part = 0, at = 0;
    while (at < 199 && (part += share[at]) < edges * 0.9) at++;
    this.blur = at / 200;
    const edge = Math.max(EDGE, Math.min(0.7, this.blur * 2));
    for (let i = 0; i < v.length; i++) v[i] = Math.max(0, v[i] - span[i] * edge);
    const levels = new Int32Array(2048);
    let m = 0;
    for (let i = 0; i < v.length; i += 7) { levels[Math.min(2047, v[i] * 8 | 0)]++; m++; }
    let sum = 0, k = 0;
    while ((sum += levels[k]) * 2 < m) k++;
    this.noise = Math.min(4, (k + 1) / 8); // typische Abweichung auf unveränderten Flächen
    this.threshold = Math.min(30, Math.max(FLOOR, this.noise * 8));
    this.points = this.components(25);
    this.area = this.points.length * MM * MM;
  }
  // Zusammenhängende Gebiete über der Schwelle, kleine Flecken entfallen.
  components(min) {
    const { values: v, threshold: t } = this, seen = new Uint8Array(N * N), kept = [];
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
      if (group.length >= min) for (const i of group) kept.push(i);
    }
    return kept;
  }
  at(x, y) {
    x = Math.round(x); y = Math.round(y);
    return x < 0 || y < 0 || x >= N || y >= N ? 0 : this.values[y * N + x];
  }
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
export class DartLocator {
  constructor(foot, height) { this.foot = foot; this.height = height; }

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
      const r = this.sharpen(c, d), s = r.score + c.score * HULL;
      if (r.score < MIN_TIP) continue; // sieht nicht nach einem Pfeil aus
      if (!result || s > result.s) result = { s, raw: r.score, tip: r.tip };
    }
    this.lastScore = result?.raw;
    return result?.tip ?? null;
  }

  // Sucht rund um eine Vermutung das Ende der Spitze: dahinter ein durchgehender Pfeil, daneben und davor nichts.
  sharpen({ tip, pose }, d) {
    const [x0, y0] = this.px(tip.x, tip.y, pose, 0), [x1, y1] = this.px(tip.x, tip.y, pose, 100);
    const per = Math.hypot(x1 - x0, y1 - y0) / 100, base = Math.atan2(y1 - y0, x1 - x0); // Bildpunkte je mm Pfeil
    const lo = Math.max(4, d.noise * 4), span = lo * 1.6;
    const g = (x, y) => Math.min(1, Math.max(0, (d.soft(x, y) - lo) / span));
    const rate = (x, y, a) => {
      const ux = Math.cos(a), uy = Math.sin(a);
      let s = 0;
      for (let l = 1; l <= 24; l += 1.5) { const p = l * per; s += g(x + ux * p, y + uy * p); }             // Spitze: 16 Werte
      for (let l = 28; l <= 72; l += 4) {                                                                    // Barrel: 12 Werte
        const p = l * per, cx = x + ux * p, cy = y + uy * p;
        s += 0.6 * Math.max(g(cx, cy), g(cx - uy * 2, cy + ux * 2), g(cx + uy * 2, cy - ux * 2));
      }
      for (let q = 2.5; q <= 10; q += 1.5) s -= AHEAD * g(x - ux * q, y - uy * q);
      for (let l = 3; l <= 18; l += 3) {
        const p = l * per, cx = x + ux * p, cy = y + uy * p;
        s -= SIDE * (g(cx - uy * 4.5, cy + ux * 4.5) + g(cx + uy * 4.5, cy - ux * 4.5));
      }
      return s;
    };
    let best = { s: -Infinity };
    const ux = Math.cos(base), uy = Math.sin(base);
    const scan = (cx, cy, ca, along, side, turn, da, ds, dt) => {
      const vx = Math.cos(ca), vy = Math.sin(ca);
      for (let a = -turn; a <= turn + 1e-9; a += dt) for (let o = -side; o <= side + 1e-9; o += ds) for (let t = along[0]; t <= along[1]; t += da) {
        const x = cx + vx * t - vy * o, y = cy + vy * t + vx * o, s = rate(x, y, ca + a);
        if (s > best.s) best = { s, x, y, a: ca + a };
      }
    };
    scan(x0, y0, base, [-45, 45], 6, 0.24, 2, 1, 0.06);
    for (const f of [1, 0.4]) { const { x, y, a } = best; scan(x, y, a, [-2 * f, 2 * f], 1 * f, 0.04 * f, 0.5 * f, 0.5 * f, 0.02 * f); }
    // Mitte der Spitze: Schwerpunkt quer zur Achse, als Gerade durch die vorderen Millimeter
    for (let pass = 0; pass < 2; pass++) {
      const px = Math.cos(best.a), py = Math.sin(best.a);
      let w = 0, st = 0, so = 0, tt = 0, to = 0;
      for (let t = 1; t <= Math.max(10, 22 * per); t += 0.5) {
        let m = 0, c = 0;
        for (let o = -3; o <= 3; o += 0.5) { const q = Math.max(0, d.soft(best.x + px * t - py * o, best.y + py * t + px * o) - lo); m += q; c += q * o; }
        if (m <= 0) continue;
        const k = Math.min(m, 60), o = c / m;
        w += k; st += k * t; so += k * o; tt += k * t * t; to += k * t * o;
      }
      const det = w * tt - st * st;
      if (!(det > 0)) break;
      const slope = Math.max(-0.1, Math.min(0.1, (w * to - st * so) / det)), at = (so - slope * st) / w;
      best.x -= py * at; best.y += px * at; best.a += Math.atan(slope);
    }
    // Genaues Ende: Dort fällt die Differenz auf einen Teil dessen, was die Spitze kurz dahinter zeigt.
    const vx = Math.cos(best.a), vy = Math.sin(best.a);
    const value = t => { let m = 0; for (let o = -0.8; o <= 0.8; o += 0.4) m = Math.max(m, d.soft(best.x + vx * t - vy * o, best.y + vy * t + vx * o)); return m; };
    const inner = [3, 4, 5, 6, 7, 8, 9].map(value).sort((p, q) => p - q), level = Math.max(lo, inner[3] * LEVEL);
    let end = 5;
    while (end > -4 && value(end - 0.2) > level) end -= 0.2;
    // Setzt sich die Spur davor fort, ist das der Schatten: Er dunkelt überall um denselben Faktor ab.
    // Die Spitze endet dort, wo dieser Faktor beginnt.
    const dim = t => d.ratio(best.x + vx * t, best.y + vy * t, 0.8), ahead = [];
    for (let t = -14; t <= end - 1; t += 0.5) if (value(t) > lo) { const q = dim(t); if (q !== null) ahead.push(q); }
    if (ahead.length > 12) {
      ahead.sort((p, q) => p - q);
      const f = ahead[ahead.length >> 1], same = ahead.filter(q => Math.abs(q - f) < SHADE).length;
      if (f < 0.93 && f > 0.35 && same > ahead.length * 0.55) {
        let t = end - 1, last = null;
        for (; t < 22; t += 0.4) { const q = dim(t); if (q !== null && Math.abs(q - f) > SHADE * 1.3) { if (last === null) last = t; if (t - last > 1.6) break; } else last = null; }
        if (last !== null && t < 22) end = Math.max(end, last);
      }
    }
    end += TIP;
    return { score: best.s, tip: toBoard(best.x + vx * end, best.y + vy * end) };
  }

  score(tx, ty, pose, d, needed) {
    const t = d.threshold, [sx, sy] = this.px(tx, ty, pose, 0), [ex, ey] = this.px(tx, ty, pose, 125);
    const len = Math.hypot(ex - sx, ey - sy);
    if (len < 8) return 0;
    const ux = (ex - sx) / len, uy = (ey - sy) / len;
    let s = 0;
    for (let l = 2; l <= 125; l += 5) {
      const p = this.px(tx, ty, pose, l), v = d.at(p[0], p[1]);
      s += v > t ? 0.6 + 0.4 * Math.min(v, 50) / 50 : -0.4;
    }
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

const SETTLE = 0.35, MIN_AREA = 70, MIN_DART = 350, MAX_AREA = 16000;

// Wartet auf Ruhe und vergleicht dann mit dem letzten ruhigen Bild.
// Ereignisse: {type:'dart', hit, alternatives, certain, tip}, {type:'unclear'}, {type:'cleared'}
export class Detector {
  constructor(m, foot, camHeight) {
    this.cells = null;
    this.reset();
    this.aim(m, foot, camHeight);
  }
  // Neue Lage der Scheibe im Bild, zum Beispiel nach einem Stoß ans Stativ.
  aim(m, foot, camHeight) {
    this.start = m; this.tracker = null; this.lostSince = null; this.adopt = 'aim';
    this.locator = new DartLocator(foot, camHeight);
  }
  // Das nächste ruhige Bild gilt als leere Scheibe.
  reset() {
    this.reference = this.empty = null;
    this.darts = 0; this.stillSince = null; this.checked = false; this.failedSince = null; this.state = 'starting';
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
      this.tracker = new Tracker(image, (image.rgba && refineBoard(image, H)) || H); // ruhiges Bild als Muster
      this.cells = null; this.stillSince = null; this.adopt = 'view';
      return null;
    }
    if (!this.reference || this.adopt) {
      // Zweiter Durchgang: gemitteltes Bild als Vergleich
      this.adopt = null;
      if (!this.reference || !this.darts) this.empty = view;
      this.reference = view;
      this.state = 'ready'; this.checked = true; this.refreshed = time;
      this.average = new Average();
      return null;
    }
    if (this.checked) {
      if (this.state === 'ready' && time - this.refreshed > 1) { // langsame Lichtänderung nachführen
        this.refreshed = time;
        const d = new Difference(this.reference, view);
        if (d.area < MIN_AREA / 3) {
          this.reference = view;
          if (!this.darts) this.empty = view;
        } else if (d.area > MIN_AREA) this.checked = false;
      } else if (this.state === 'blocked' && time - this.stillSince > 8) this.reset(); // Umgebung hat sich geändert
      return null;
    }
    this.checked = true; this.refreshed = time;
    if (this.darts && new Difference(this.empty, view).area < MIN_DART * 0.8) {
      this.reference = this.empty = view;
      this.darts = 0; this.state = 'ready'; this.failedSince = null;
      return { type: 'cleared' };
    }
    const d = new Difference(this.reference, view);
    if (d.area < MIN_AREA) { this.state = 'ready'; this.failedSince = null; return null; }
    if (d.area > MAX_AREA) { this.state = 'blocked'; return null; }
    this.state = 'ready';
    if (this.darts) { // sieht die Stelle wieder leer aus, wurde ein Dart gezogen
      const bare = new Difference(this.empty, view).raw;
      if (d.points.filter(i => Math.abs(bare[i]) < 14).length > d.points.length * 0.7) { this.reference = view; return null; }
    }
    const tip = d.area < MIN_DART ? null : this.locator.locate(d);
    if (!tip) {
      // Erst melden, wenn es bleibt: Eine Hand oder ein verwackeltes Bild ist gleich wieder weg.
      this.failedSince ??= time;
      if (time - this.failedSince < 1.2) { this.checked = false; return null; }
      if (d.area < MIN_DART) { this.failedSince = null; this.reference = view; return null; } // zu klein für einen Dart
    }
    this.failedSince = null;
    this.evidence = { from: this.reference, to: view }; // für die Testdaten
    this.reference = view;
    this.darts++;
    if (!tip) return { type: 'unclear' };
    return { type: 'dart', tip, hit: hitAt(tip), alternatives: alternatives(tip).slice(0, 3), certain: distanceToWire(tip) >= 2 };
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
    return changed > 12;
  }
}
