// Zeichnet eine Scheibe mit Darts durch eine Lochkamera, nur zum Testen.
import { point, hitAt, distanceToWire, CAL_POINTS, ORDER } from '../js/board.js';
import { solve, apply } from '../js/homography.js';

export function rng(seed) {
  let s = seed >>> 0;
  const r = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  r.gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  return r;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => v.map(q => q / Math.hypot(...v));

export class Scene {
  constructor(cam, focal, { w = 1080, h = 1920, light = [-500, -1500, -1200], shadow = 0.65 } = {}) {
    Object.assign(this, { cam, focal, w, h, light, shadow });
    this.r3 = unit(cam.map(v => -v)); this.r1 = unit(cross([0, 1, 0], this.r3)); this.r2 = cross(this.r3, this.r1);
    this.hue = new Float32Array(w * h);
    this.board = this.drawBoard();
  }
  project(x, y, z) {
    const d = [x - this.cam[0], y - this.cam[1], z - this.cam[2]], dot = a => a[0] * d[0] + a[1] * d[1] + a[2] * d[2], depth = dot(this.r3);
    return { x: dot(this.r1) / depth * this.focal + this.w / 2, y: dot(this.r2) / depth * this.focal + this.h / 2, depth };
  }
  calibration(noise, g, zoom) {
    return { points: CAL_POINTS.map(p => { const q = this.project(p.x, p.y, 0); return { x: q.x + g.gauss() * noise, y: q.y + g.gauss() * noise }; }), width: this.w, height: this.h, zoom };
  }
  drawBoard() {
    const { w, h } = this, inv = solve(CAL_POINTS.map(p => this.project(p.x, p.y, 0)), CAL_POINTS), img = new Float32Array(w * h).fill(120), g = rng(77);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (const [a, b] of [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]]) {
        const p = apply(inv, x + a, y + b);
        let v = 120;
        if (Math.hypot(p.x, p.y) < 225.5) {
          const f = hitAt(p), dark = ORDER.indexOf(f.number) % 2 === 0;
          v = f.number === 0 ? 28 : f.number === 25 ? (f.multiplier === 2 ? 85 : 95) : f.multiplier === 1 ? (dark ? 38 : 185) : dark ? 85 : 95;
          if (distanceToWire(p) < 0.6) v = 170;
          else if (f.multiplier > 1 || f.number === 25) this.hue[y * w + x] += (f.number === 25 ? (f.multiplier === 2 ? 1 : -1) : dark ? 1 : -1) / 4;
        }
        sum += v;
      }
      img[y * w + x] = sum / 4 + g.gauss() * 2;
    }
    return img;
  }
  parts(d, body) {
    const { pitch: p, yaw: q, roll } = d, a = [Math.sin(q) * Math.cos(p), -Math.sin(p), -Math.cos(q) * Math.cos(p)];
    const u0 = [Math.cos(q), 0, Math.sin(q)], v0 = cross(a, u0), c = Math.cos(roll), s = Math.sin(roll);
    const u = u0.map((k, i) => k * c + v0[i] * s), v = u0.map((k, i) => -k * s + v0[i] * c);
    const at = (t, o, k) => [d.tip.x + a[0] * t + o[0] * k, d.tip.y + a[1] * t + o[1] * k, a[2] * t + o[2] * k];
    for (let t = 0; t < 110; t += 0.4) {
      const [r, col] = t < 26 ? [Math.min(1.1, 0.4 + t * 0.06), 125] : t < 76 ? [3.2, d.barrel + ((t / 3 | 0) % 2 ? -18 : 18)] : [2.4, 25];
      body(...at(t, u, 0), r, col);
    }
    for (let t = 106; t < 146; t += 0.6) for (let k = -17; k <= 17; k += 0.6) { body(...at(t, u, k), 0.6, d.flight); body(...at(t, v, k), 0.6, d.flight * 0.85); }
  }
  // exposure: Belichtungsfaktor der Handyautomatik
  render(darts, g, { exposure = 1, hand = false, noise = 2.5 } = {}) {
    const { w, h, focal, light: L } = this, img = Float32Array.from(this.board), shade = new Float32Array(w * h).fill(1);
    const disc = (c, r, f) => {
      for (let y = Math.max(0, Math.floor(c.y - r - .5)); y <= Math.min(h - 1, Math.ceil(c.y + r + .5)); y++)
        for (let x = Math.max(0, Math.floor(c.x - r - .5)); x <= Math.min(w - 1, Math.ceil(c.x + r + .5)); x++) {
          const k = Math.min(1, r + 0.5 - Math.hypot(x - c.x, y - c.y));
          if (k > 0) f(y * w + x, k);
        }
    };
    for (const d of darts) this.parts(d, (x, y, z, r) => {
      const k = L[2] / (L[2] - z), p = this.project(L[0] + (x - L[0]) * k, L[1] + (y - L[1]) * k, 0);
      disc(p, r * focal / p.depth, (i, c) => { shade[i] = Math.min(shade[i], 1 - c * (1 - this.shadow)); });
    });
    for (let i = 0; i < img.length; i++) img[i] *= shade[i];
    for (const d of darts) this.parts(d, (x, y, z, r, v) => { const p = this.project(x, y, z); disc(p, r * focal / p.depth, (i, c) => { img[i] = img[i] * (1 - c) + v * c; }); });
    this.lit = Float32Array.from(this.hue);
    for (const d of darts) this.parts(d, (x, y, z, r) => { const p = this.project(x, y, z); disc(p, r * focal / p.depth, (i, c) => { this.lit[i] *= 1 - c; }); });
    if (hand) for (let y = h * .3 | 0; y < h * .8; y++) for (let x = w * .25 | 0; x < w * .85; x++) img[y * w + x] = 150 + (x + y) % 17;
    return Uint8ClampedArray.from(img, v => 255 * (v / 255 * exposure) ** (1 / (1 + (exposure - 1) * .3)) + g.gauss() * noise);
  }
}

// Farbbild aus der Helligkeit, für die Suche nach der Scheibe
export function colored(scene, gray) {
  const out = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0; i < gray.length; i++) { const v = gray[i], c = (scene.lit ?? scene.hue)[i]; out.set([v + 70 * c, v - 45 * c, v - 25 * Math.abs(c), 255], i * 4); }
  return out;
}

// Verwackelt einen Bildausschnitt: Verschiebung, Drehung und etwas Zoom um die Bildmitte. crop = {x, y, outW, outH, s}
export function shaken(gray, w, h, crop, { dx = 0, dy = 0, rot = 0, zoom = 1, blur = 0 } = {}, hue = null) {
  const data = new Uint8Array(crop.outW * crop.outH), rgba = hue && new Uint8ClampedArray(data.length * 4), c = Math.cos(rot) * zoom, s = Math.sin(rot) * zoom;
  const steps = blur ? 5 : 1;
  for (let y = 0, i = 0; y < crop.outH; y++) for (let x = 0; x < crop.outW; x++, i++) {
    const px = x / crop.s + crop.x - w / 2, py = y / crop.s + crop.y - h / 2;
    let sum = 0;
    for (let k = 0; k < steps; k++) {
      const f = steps > 1 ? (k / (steps - 1) - .5) * blur : 0;
      const qx = Math.min(w - 2, Math.max(0, c * px - s * py + w / 2 + dx + f)), qy = Math.min(h - 2, Math.max(0, s * px + c * py + h / 2 + dy + f / 2));
      const ix = qx | 0, iy = qy | 0, a = qx - ix, b = qy - iy, j = iy * w + ix;
      sum += (gray[j] * (1 - a) + gray[j + 1] * a) * (1 - b) + (gray[j + w] * (1 - a) + gray[j + w + 1] * a) * b;
    }
    data[i] = sum / steps;
    if (hue) {
      const qx = Math.min(w - 1, Math.max(0, Math.round(c * px - s * py + w / 2 + dx))), qy = Math.min(h - 1, Math.max(0, Math.round(s * px + c * py + h / 2 + dy))), k = hue[qy * w + qx], v = data[i];
      rgba.set([v + 70 * k, v - 45 * k, v - 25 * Math.abs(k), 255], i * 4);
    }
  }
  return { data, w: crop.outW, h: crop.outH, ...(hue && { rgba }) };
}

export function randomDart(g, others) {
  for (;;) {
    const tip = g() < 0.5 ? { x: g.gauss() * 25, y: -103 + g.gauss() * 25 } : point(g() * 360, 178 * Math.sqrt(g()));
    if (others.some(o => Math.hypot(o.tip.x - tip.x, o.tip.y - tip.y) < 7)) continue;
    return { tip, pitch: 0.12 + g.gauss() * 0.08, yaw: g.gauss() * 0.08, roll: g() * 1.5, barrel: 60 + g() * 120, flight: [35, 110, 215][g() * 3 | 0] };
  }
}
