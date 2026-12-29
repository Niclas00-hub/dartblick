import { hitAt, alternatives, distanceToWire } from './board.js';
import { apply } from './homography.js';

// Entzerrte Draufsicht: alle Schwellen gelten in mm, unabhängig von Kamera und Abstand.
export const N = 580, MM = 0.8;
const C = (N - 1) / 2;
const toBoard = (x, y) => ({ x: (x - C) * MM, y: (y - C) * MM });

export class Rectifier {
  constructor(m, width, height) {
    this.index = new Int32Array(N * N).fill(-1);
    this.fx = new Float32Array(N * N);
    this.fy = new Float32Array(N * N);
    this.width = width;
    for (let y = 0, i = 0; y < N; y++) {
      for (let x = 0; x < N; x++, i++) {
        const b = toBoard(x, y), p = apply(m, b.x, b.y);
        if (!(p.x >= 0 && p.y >= 0 && p.x < width - 1 && p.y < height - 1)) continue;
        const ix = Math.floor(p.x), iy = Math.floor(p.y);
        this.index[i] = iy * width + ix;
        this.fx[i] = p.x - ix;
        this.fy[i] = p.y - iy;
      }
    }
  }
  rectify(luma) {
    const out = new Uint8Array(N * N), { index, fx, fy, width: w } = this;
    for (let i = 0; i < out.length; i++) {
      const k = index[i];
      if (k < 0) continue;
      const a = fx[i], b = fy[i];
      out[i] = (luma[k] * (1 - a) + luma[k + 1] * a) * (1 - b) + (luma[k + w] * (1 - a) + luma[k + w + 1] * a) * b;
    }
    return out;
  }
}

// Das Handy regelt die Belichtung selbst nach. Je Helligkeitsstufe wird deshalb die übliche Änderung
// bestimmt und abgezogen; ein Dart ist zu klein, um diesen Mittelwert zu verschieben.
function exposureShift(a, b) {
  const BINS = 8, hist = Array.from({ length: BINS }, () => new Int32Array(511)), count = new Int32Array(BINS), mean = new Float64Array(BINS);
  let total = 0;
  for (let i = 0; i < a.length; i += 5) {
    const k = a[i] >> 5;
    hist[k][b[i] - a[i] + 255]++; count[k]++; mean[k] += a[i]; total++;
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

export class Difference {
  constructor(a, b) {
    const shift = exposureShift(a, b), raw = new Float32Array(N * N), v = new Float32Array(N * N);
    for (let i = 0; i < raw.length; i++) raw[i] = b[i] - a[i] - shift[a[i]];
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        v[i] = Math.abs(raw[i] * 4 + (raw[i - 1] + raw[i + 1] + raw[i - N] + raw[i + N]) * 2
          + raw[i - N - 1] + raw[i - N + 1] + raw[i + N - 1] + raw[i + N + 1]) / 16;
      }
    }
    this.before = a; this.after = b; this.values = v; this.raw = raw;
    const levels = new Int32Array(2048);
    let m = 0;
    for (let i = 0; i < v.length; i += 7) { levels[Math.min(2047, v[i] * 8 | 0)]++; m++; }
    let sum = 0, k = 0;
    while ((sum += levels[k]) * 2 < m) k++;
    this.threshold = Math.min(30, Math.max(12, (k + 1) / 8 * 8));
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
  // Helligkeit nachher/vorher über 3x3 Punkte; null auf dunklem Grund.
  ratio(x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 1 || y < 1 || x >= N - 1 || y >= N - 1) return null;
    let a = 0, b = 0;
    for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) { a += this.before[j * N + i]; b += this.after[j * N + i]; }
    return a < 9 * 24 ? null : b / a;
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
    const step = Math.max(1, d.points.length / 2500 | 0);
    let best = { score: 7 }; // etwa ein Drittel der Länge muss sichtbar sein
    for (let k = 0; k < d.points.length; k += step) {
      const i = d.points[k], t = toBoard(i % N, i / N | 0);
      for (const pose of POSES) {
        let s = this.score(t.x, t.y, pose, d, best.score);
        if (s > best.score && this.looksLikeShadow(t.x, t.y, pose, d)) s *= 0.5;
        if (s > best.score) best = { score: s, tip: t, pose };
      }
    }
    return best.tip ? this.refine(best.tip, best.pose, d) : null;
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

  refine(tip, pose, d) {
    let [ox, oy] = this.px(tip.x, tip.y, pose, 0);
    const [ex, ey] = this.px(tip.x, tip.y, pose, 95); // bis vor den Flight, der würde die Achse verfälschen
    const reach = Math.max(8, Math.hypot(ex - ox, ey - oy));
    let ux = (ex - ox) / reach, uy = (ey - oy) / reach;
    for (let pass = 0; pass < 4; pass++) {
      const band = pass < 2 ? 5 : 3.5, pts = [];
      let w = 0, cx = 0, cy = 0;
      for (const i of d.points) {
        const x = i % N, y = i / N | 0, rx = x - ox, ry = y - oy, t = rx * ux + ry * uy;
        if (t < -3 || t > reach || Math.abs(rx * uy - ry * ux) > band) continue;
        const q = Math.min(d.values[i], 50);
        pts.push([x, y, q]); w += q; cx += x * q; cy += y * q;
      }
      if (pts.length < 12) break;
      cx /= w; cy /= w;
      let xx = 0, xy = 0, yy = 0;
      for (const [x, y, q] of pts) { xx += (x - cx) ** 2 * q; xy += (x - cx) * (y - cy) * q; yy += (y - cy) ** 2 * q; }
      const a = 0.5 * Math.atan2(2 * xy, xx - yy), sign = Math.cos(a) * ux + Math.sin(a) * uy < 0 ? -1 : 1;
      const nx = Math.cos(a) * sign, ny = Math.sin(a) * sign;
      if (nx * ux + ny * uy < 0.9) break;
      const t = (ox - cx) * nx + (oy - cy) * ny;
      ox = cx + nx * t; oy = cy + ny * t; ux = nx; uy = ny;
    }
    // Entlang der Achse zum Ende der Spitze: dort fällt die Differenz auf die Hälfte ihres Werts.
    const strength = t => {
      let m = 0;
      for (let o = -1.5; o <= 1.5; o += 0.75) m = Math.max(m, d.at(ox + ux * t - uy * o, oy + uy * t + ux * o));
      return m;
    };
    const front = [];
    for (let t = 1; t <= 9; t += 0.5) front.push(strength(t));
    front.sort((a, b) => a - b);
    const low = Math.max(7, front[front.length >> 1] * 0.5);
    let end = 5;
    for (let t = end; t > end - 9;) { t -= 0.25; if (strength(t) > low) end = t; }
    return toBoard(ox + ux * (end + 0.5), oy + uy * (end + 0.5));
  }
}

const SETTLE = 0.35, MIN_AREA = 70, MAX_AREA = 16000;

// Wartet auf Ruhe und vergleicht dann mit dem letzten ruhigen Bild.
// Ereignisse: {type:'dart', hit, alternatives, certain, tip}, {type:'unclear'}, {type:'cleared'}
export class Detector {
  constructor(m, width, height, foot, camHeight) {
    this.rectifier = new Rectifier(m, width, height);
    this.locator = new DartLocator(foot, camHeight);
    this.cells = null;
    this.reset();
  }
  // Das nächste ruhige Bild gilt als leere Scheibe.
  reset() {
    this.reference = this.empty = null;
    this.darts = 0; this.stillSince = null; this.checked = false; this.state = 'starting';
  }
  process(luma, time) {
    const image = this.rectifier.rectify(luma);
    if (this.moved(image)) {
      this.stillSince = null; this.checked = false;
      if (this.reference) this.state = 'moving';
      return null;
    }
    this.stillSince ??= time;
    if (time - this.stillSince < SETTLE) return null;
    if (!this.reference) {
      this.reference = this.empty = image;
      this.state = 'ready'; this.checked = true; this.refreshed = time;
      return null;
    }
    if (this.checked) {
      if (this.state === 'ready' && time - this.refreshed > 1) { // langsame Lichtänderung nachführen
        this.refreshed = time;
        const d = new Difference(this.reference, image);
        if (d.area < MIN_AREA / 3) {
          this.reference = image;
          if (!this.darts) this.empty = image;
        } else if (d.area > MIN_AREA) this.checked = false;
      } else if (this.state === 'blocked' && time - this.stillSince > 8) this.reset(); // Umgebung hat sich geändert
      return null;
    }
    this.checked = true; this.refreshed = time;
    if (this.darts && new Difference(this.empty, image).area < MIN_AREA) {
      this.reference = this.empty = image;
      this.darts = 0; this.state = 'ready';
      return { type: 'cleared' };
    }
    const d = new Difference(this.reference, image);
    if (d.area < MIN_AREA) { this.state = 'ready'; return null; }
    if (d.area > MAX_AREA) { this.state = 'blocked'; return null; }
    this.state = 'ready';
    this.reference = image;
    if (this.darts) { // sieht die Stelle wieder leer aus, wurde ein Dart gezogen
      const bare = new Difference(this.empty, image).raw;
      if (d.points.filter(i => Math.abs(bare[i]) < 14).length > d.points.length * 0.7) return null;
    }
    this.darts++;
    const tip = this.locator.locate(d);
    if (!tip) return { type: 'unclear' };
    return { type: 'dart', tip, hit: hitAt(tip), alternatives: alternatives(tip).slice(0, 3), certain: distanceToWire(tip) >= 2 };
  }
  // Grobe Zellen (4x4 Punkte) mitteln das Rauschen heraus.
  moved(image) {
    const c = N / 4, cells = new Int32Array(c * c);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0, row = (y >> 2) * c; x < N; x++, i++) cells[row + (x >> 2)] += image[i];
    const old = this.cells;
    this.cells = cells;
    if (!old) return true;
    let changed = 0;
    for (let i = 0; i < cells.length; i++) if (Math.abs(cells[i] - old[i]) > 128) changed++;
    return changed > 8;
  }
}
