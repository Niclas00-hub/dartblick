import { hitAt, alternatives, distanceToWire } from './board.js';
import { Tracker } from './align.js';
import { refineBoard } from './finder.js';

// Entzerrte Draufsicht: alle Schwellen gelten in mm, unabhängig von Kamera und Abstand.
export const N = 580, MM = 0.8;
const C = (N - 1) / 2;
const toBoard = (x, y) => ({ x: (x - C) * MM, y: (y - C) * MM });

// Rechnet den Kameraausschnitt in die Draufsicht um. 0 heißt: liegt außerhalb des Bilds.
export function rectify({ data, w, h }, H) {
  const out = new Uint8Array(N * N);
  for (let y = 0, i = 0; y < N; y++) {
    const by = (y - C) * MM;
    let X = H[0] * -C * MM + H[1] * by + H[2], Y = H[3] * -C * MM + H[4] * by + H[5], W = H[6] * -C * MM + H[7] * by + H[8];
    for (let x = 0; x < N; x++, i++, X += H[0] * MM, Y += H[3] * MM, W += H[6] * MM) {
      const px = X / W, py = Y / W;
      if (!(px >= 0 && py >= 0 && px < w - 1 && py < h - 1)) continue;
      const ix = px | 0, iy = py | 0, a = px - ix, b = py - iy, k = iy * w + ix;
      out[i] = Math.max(1, (data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + w] * (1 - a) + data[k + w + 1] * a) * b);
    }
  }
  return out;
}

// Das Handy regelt die Belichtung selbst nach. Je Helligkeitsstufe wird deshalb die übliche Änderung
// bestimmt und abgezogen; ein Dart ist zu klein, um diesen Mittelwert zu verschieben.
function exposureShift(a, b) {
  const BINS = 8, hist = Array.from({ length: BINS }, () => new Int32Array(511)), count = new Int32Array(BINS), mean = new Float64Array(BINS);
  let total = 0;
  for (let i = 0; i < a.length; i += 5) {
    if (!a[i] || !b[i]) continue;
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

const EDGE = 0.1, WEAK = 2.5, GAP = 5, TIP = 2.2;

export class Difference {
  constructor(a, b) {
    const shift = exposureShift(a, b), raw = new Float32Array(N * N), v = new Float32Array(N * N);
    for (let i = 0; i < raw.length; i++) raw[i] = a[i] && b[i] ? b[i] - a[i] - shift[a[i]] : 0;
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        v[i] = Math.abs(raw[i] * 4 + (raw[i - 1] + raw[i + 1] + raw[i - N] + raw[i + N]) * 2
          + raw[i - N - 1] + raw[i - N + 1] + raw[i + N - 1] + raw[i + N + 1]) / 16;
      }
    }
    this.smooth = Float32Array.from(v);
    // An Kanten der Scheibe reicht ein winziger Versatz für einen Unterschied, dort gilt mehr Spielraum.
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        if (v[i] < 6) continue;
        let lo = 255, hi = 0;
        for (const j of [i, i - 1, i + 1, i - N, i + N, i - N - 1, i - N + 1, i + N - 1, i + N + 1]) { if (a[j] < lo) lo = a[j]; if (a[j] > hi) hi = a[j]; }
        v[i] = Math.max(0, v[i] - (hi - lo) * EDGE);
      }
    }
    this.before = a; this.after = b; this.values = v; this.raw = raw;
    const levels = new Int32Array(2048);
    let m = 0;
    for (let i = 0; i < v.length; i += 7) { levels[Math.min(2047, v[i] * 8 | 0)]++; m++; }
    let sum = 0, k = 0;
    while ((sum += levels[k]) * 2 < m) k++;
    this.noise = Math.min(4, (k + 1) / 8); // typische Abweichung auf unveränderten Flächen
    this.threshold = Math.min(30, Math.max(12, this.noise * 8));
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
    // Entlang der Achse zum Ende der Spitze laufen. Eine graue Spitze hebt sich oft kaum ab. Deshalb zählt,
    // ob die Achse über ein paar Millimeter gemittelt stärker abweicht als die Streifen links und rechts davon.
    const line = (t, o) => d.soft(ox + ux * t - uy * o, oy + uy * t + ux * o);
    const signal = t => (line(t, -0.7) + line(t, 0) + line(t, 0.7)) / 3 - Math.min(line(t, -5) + line(t, -6), line(t, 5) + line(t, 6)) / 2;
    const STEP = 0.5, AHEAD = 70, values = [];
    for (let t = 8; t >= -AHEAD; t -= STEP) values.push(signal(t));
    const mean = (i, n) => { let v = 0; for (let k = 0; k < n; k++) v += values[Math.min(values.length - 1, i + k)]; return v / n; };
    let end = 8, gap = 0;
    for (let i = 0; i < values.length - 8 && gap <= GAP / STEP; i++) {
      if (mean(i, 8) > d.noise * WEAK) { end = 8 - i * STEP; gap = 0; } else gap++;
    }
    // Genaues Ende: letzter Punkt im Fenster, der noch halb so stark ist wie die Spitze davor
    const from = Math.round((8 - end) / STEP), level = Math.max(d.noise * 1.5, mean(Math.max(0, from), 8) * 0.5);
    for (let i = Math.min(values.length - 1, from + 8); i >= Math.max(3, from); i--) if (values[i] > level && values[i - 1] > level && values[i - 2] > level && values[i - 3] > level) { end = 8 - i * STEP; break; }
    return toBoard(ox + ux * (end + TIP), oy + uy * (end + TIP));
  }
}

const SETTLE = 0.35, MIN_AREA = 70, MAX_AREA = 16000;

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
    this.start = m; this.tracker = null; this.lostSince = null; this.adopt = true;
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
    if (this.moved(view)) {
      this.stillSince = null; this.checked = false;
      this.state = this.reference ? 'moving' : 'starting';
      return null;
    }
    this.stillSince ??= time;
    if (time - this.stillSince < SETTLE) return null;
    if (!this.reference || this.adopt) {
      this.adopt = false;
      // Lage am Farbmuster der Scheibe nachjustieren, falls die Kamera seit dem Einmessen gewackelt hat.
      const exact = image.rgba && refineBoard(image, H);
      if (exact) view = rectify(image, exact);
      this.tracker = new Tracker(image, exact || H); // scharfes, ruhiges Bild als Muster
      this.cells = null;
      if (!this.reference || !this.darts) this.empty = view;
      this.reference = view;
      this.state = 'ready'; this.checked = true; this.refreshed = time;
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
    if (this.darts && new Difference(this.empty, view).area < MIN_AREA) {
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
    const tip = this.locator.locate(d);
    if (!tip) {
      // Erst melden, wenn es bleibt: Eine Hand oder ein verwackeltes Bild ist gleich wieder weg.
      this.failedSince ??= time;
      if (time - this.failedSince < 1.2) { this.checked = false; return null; }
    }
    this.failedSince = null;
    this.reference = view;
    this.darts++;
    if (!tip) return { type: 'unclear' };
    return { type: 'dart', tip, hit: hitAt(tip), alternatives: alternatives(tip).slice(0, 3), certain: distanceToWire(tip) >= 2 };
  }
  // Grobe Zellen (4x4 Punkte) mitteln das Rauschen heraus.
  moved(image) {
    const c = N / 4, cells = new Int32Array(c * c);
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
