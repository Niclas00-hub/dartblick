import { apply } from './homography.js';

// Bildregistrierung: schiebt eine Homographie H (Scheibe in mm -> Bild) so zurecht, dass ein Muster auf das
// Bild passt. Damit wird die gefundene Scheibe verfeinert und ein Wackeln der Kamera herausgerechnet.
const S = 170;

export const mul = (a, b) => {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
};
export function invert(m) {
  const c0 = m[4] * m[8] - m[5] * m[7], c1 = m[5] * m[6] - m[3] * m[8], c2 = m[3] * m[7] - m[4] * m[6];
  const det = m[0] * c0 + m[1] * c1 + m[2] * c2;
  return [c0, m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], c1, m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
    c2, m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]].map(v => v / det);
}

// Dreht die Zuordnung der Zahlen um Vielfache von 36°; das Farbmuster bleibt dabei gleich.
export function turned(H, steps) {
  const a = steps * Math.PI / 5;
  return mul(H, [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1]);
}
// Bild als {data, w, h}; NaN außerhalb.
export function sample(img, x, y) {
  const { data, w, h } = img;
  if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return NaN;
  const ix = x | 0, iy = y | 0, a = x - ix, b = y - iy, k = iy * w + ix;
  return (data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + w] * (1 - a) + data[k + w + 1] * a) * b;
}

// Halbiert die Auflösung durch Mittelung.
export function half(img) {
  const w = img.w >> 1, h = img.h >> 1, d = img.data, W = img.w, out = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, k = y * 2 * W; x < w; x++, i++, k += 2) out[i] = (d[k] + d[k + 1] + d[k + W] + d[k + W + 1]) / 4;
  return { data: out, w, h };
}
export const pyramid = (img, levels) => { const p = [img]; while (p.length < levels) p.push(half(p.at(-1))); return p; };
// H für eine halbierte Stufe: Bildpunkt x wird (x - 0.5) / 2.
export const levelH = (H, n) => { for (let i = 0; i < n; i++) H = mul([.5, 0, -.25, 0, .5, -.25, 0, 0, 1], H); return H; };
export const unlevelH = (H, n) => { for (let i = 0; i < n; i++) H = mul([2, 0, .5, 0, 2, .5, 0, 0, 1], H); return H; };

// Muster: Punkte mit Sollwert und Ableitung (pro mm).
export function pattern(points, value, delta) {
  const n = points.length, x = new Float64Array(n), y = new Float64Array(n), T = new Float64Array(n), J = new Float64Array(n * 8);
  let k = 0;
  for (const p of points) {
    const t = value(p.x, p.y), gx = (value(p.x + delta, p.y) - value(p.x - delta, p.y)) / (2 * delta) * S, gy = (value(p.x, p.y + delta) - value(p.x, p.y - delta)) / (2 * delta) * S;
    if (!Number.isFinite(t + gx + gy)) continue;
    const u = p.x / S, v = p.y / S;
    x[k] = p.x; y[k] = p.y; T[k] = t;
    J.set([gx * u, gx * v, gx, gy * u, gy * v, gy, -(gx * u + gy * v) * u, -(gx * u + gy * v) * v], k * 8);
    k++;
  }
  let mean = 0, sd = 0;
  for (let i = 0; i < k; i++) mean += T[i] / k;
  for (let i = 0; i < k; i++) sd += (T[i] - mean) ** 2 / k;
  return { n: k, x, y, T, J, sd: Math.sqrt(sd) || 1 };
}

function solve8(A, b) {
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (Math.abs(A[p * n + c]) < 1e-12) return null;
    if (p !== c) { for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; } [b[c], b[p]] = [b[p], b[c]]; }
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r * n + c] / A[c * n + c];
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => v / A[i * n + i]);
}

// Ein Durchlauf über mehrere Kanäle [{pattern, image}]. Gibt {H, fit} zurück; fit ist der Anteil passender Punkte.
export function align(channels, H, iterations) {
  let fit = 0;
  for (let it = 0; it <= iterations; it++) {
    const A = new Float64Array(64), b = new Array(8).fill(0);
    let good = 0, all = 0;
    for (const { pattern: q, image } of channels) {
      const I = new Float64Array(q.n), [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
      let seen = 0;
      for (let i = 0; i < q.n; i++) {
        const x = q.x[i], y = q.y[i], w = h6 * x + h7 * y + h8;
        I[i] = sample(image, (h0 * x + h1 * y + h2) / w, (h3 * x + h4 * y + h5) / w);
        if (I[i] === I[i]) seen++;
      }
      all += q.n;
      if (seen < q.n * 0.4) continue;
      // Belichtung: I = g T + o, robust gegen verdeckte Stellen
      let g = 1, o = 0, s = Infinity;
      for (let k = 0; k < 3; k++) {
        let W = 0, mt = 0, mi = 0, tt = 0, ti = 0;
        for (let i = 0; i < q.n; i++) {
          if (I[i] !== I[i]) continue;
          const r = (I[i] - g * q.T[i] - o) / s, w = s === Infinity ? 1 : 1 / (1 + r * r) ** 2;
          W += w; mt += w * q.T[i]; mi += w * I[i]; tt += w * q.T[i] ** 2; ti += w * q.T[i] * I[i];
        }
        mt /= W; mi /= W;
        g = (ti / W - mt * mi) / (tt / W - mt * mt); o = mi - g * mt;
        s = Math.max(0.05, Math.abs(g)) * q.sd * (k ? 0.35 : 0.8);
      }
      if (!(g > 0)) continue;
      const lim = q.sd * 0.35, scale = 1 / (q.sd * q.sd);
      for (let i = 0; i < q.n; i++) {
        if (I[i] !== I[i]) continue;
        const r = (I[i] - o) / g - q.T[i];
        if (Math.abs(r) < lim) good++;
        const w = scale / (1 + (r / lim) ** 2) ** 2, k = i * 8;
        for (let a = 0; a < 8; a++) {
          const ja = q.J[k + a] * w;
          b[a] += ja * r;
          for (let c = a; c < 8; c++) A[a * 8 + c] += ja * q.J[k + c];
        }
      }
    }
    fit = good / all;
    if (it === iterations) break;
    for (let a = 0; a < 8; a++) { for (let c = 0; c < a; c++) A[a * 8 + c] = A[c * 8 + a]; A[a * 9] *= 1.0001; }
    const d = solve8(A, b);
    if (!d || !d.every(Number.isFinite)) break;
    const W = [1 + d[0], d[1], d[2] * S, d[3], 1 + d[4], d[5] * S, d[6] / S, d[7] / S, 1];
    H = mul(H, invert(W));
    H = H.map(v => v / H[8]);
    if (d.reduce((m, v) => Math.max(m, Math.abs(v)), 0) < 2e-5) iterations = it + 1;
  }
  return { H, fit };
}

// Verfolgt die Scheibe anhand eines Musters aus dem ersten ruhigen Bild.
export class Tracker {
  constructor(image, H) {
    this.LEVELS = 4;
    const pyr = pyramid(image, this.LEVELS), c = apply(H, 0, 0), e = apply(H, 0, 10), f = apply(H, 10, 0);
    const mm = 20 / (Math.hypot(e.x - c.x, e.y - c.y) + Math.hypot(f.x - c.x, f.y - c.y)); // mm pro Bildpunkt
    this.H = H;
    this.patterns = pyr.map((img, n) => {
      const h = levelH(H, n), step = mm * 2 ** n, value = (x, y) => { const p = apply(h, x, y); return sample(img, p.x, p.y); };
      // Je Feld die Punkte mit dem stärksten Kontrast
      const cell = 15, best = new Map();
      for (let y = -222; y <= 222; y += Math.max(3, step)) for (let x = -222; x <= 222; x += Math.max(3, step)) {
        if (x * x + y * y > 222 * 222) continue;
        const g = Math.hypot(value(x + step, y) - value(x - step, y), value(x, y + step) - value(x, y - step));
        if (!(g > 6)) continue;
        const k = Math.floor(x / cell) * 1000 + Math.floor(y / cell), list = best.get(k) ?? [];
        list.push({ x, y, g }); best.set(k, list);
      }
      return pattern([...best.values()].flatMap(l => l.sort((a, b) => b.g - a.g).slice(0, 4)), value, step);
    });
  }
  // Neue Lage im Bild; ok = false, wenn die Scheibe verdeckt oder zu weit verschoben ist.
  track(image) {
    const pyr = pyramid(image, this.LEVELS);
    let best = null;
    for (const start of [this.LEVELS - 1, 1]) { // grob anfangen; reicht oft schon fein
      let H = this.H, fit = 0;
      for (let n = start; n >= 0; n--) {
        const r = align([{ pattern: this.patterns[n], image: pyr[n] }], levelH(H, n), n ? 8 : 5);
        H = unlevelH(r.H, n); H = H.map(v => v / H[8]); fit = r.fit;
      }
      if (!best || fit > best.fit) best = { H, fit };
      if (best.fit > 0.75) break;
    }
    const ok = best.fit > 0.55 && [[-170, 0], [170, 0], [0, -170], [0, 170]].every(([x, y]) => {
      const p = apply(best.H, x, y), q = apply(this.H, x, y);
      return Math.hypot(p.x - q.x, p.y - q.y) < image.w * 0.12;
    });
    if (ok) this.H = best.H;
    return { ok, fit: best.fit, H: this.H };
  }
}
