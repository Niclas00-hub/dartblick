import { CAL_POINTS } from './board.js';

// Projektive Abbildung Scheibe (mm) -> Bild (Pixel), 3x3 zeilenweise.
export function solve(src, dst) {
  const a = [];
  src.forEach((s, i) => {
    const d = dst[i];
    a.push([s.x, s.y, 1, 0, 0, 0, -d.x * s.x, -d.x * s.y, d.x], [0, 0, 0, s.x, s.y, 1, -d.y * s.x, -d.y * s.y, d.y]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-9) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let k = c; k < 9; k++) a[r][k] -= f * a[c][k];
    }
  }
  return [...a.map((row, i) => row[8] / row[i]), 1];
}

export function apply(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

// Verschiebt und skaliert das Ergebnis: p -> (p - offset) * s
export function cropped(m, ox, oy, s) {
  return [
    (m[0] - ox * m[6]) * s, (m[1] - ox * m[7]) * s, (m[2] - ox * m[8]) * s,
    (m[3] - oy * m[6]) * s, (m[4] - oy * m[7]) * s, (m[5] - oy * m[8]) * s, m[6], m[7], m[8]];
}

// Browser nennen die Brennweite nicht. Sie folgt aus der Verzerrung der Scheibe, ist bei kleinen
// Fehlern aber empfindlich. Handy-Hauptkameras liegen eng beieinander, das begrenzt sie sinnvoll.
function estimateFocal(m, cx, cy, long, zoom) {
  const c = i => [m[i] - cx * m[6 + i], m[3 + i] - cy * m[6 + i], m[6 + i]];
  const [a, b] = [c(0), c(1)];
  const A1 = a[0] * b[0] + a[1] * b[1], W1 = a[2] * b[2];
  const A2 = a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2, W2 = a[2] ** 2 - b[2] ** 2;
  const x = -(A1 * W1 + A2 * W2) / (A1 * A1 + A2 * A2);
  const f = x > 0 ? 1 / Math.sqrt(x) : NaN;
  const usual = long * zoom;
  return Number.isFinite(f) ? Math.min(0.9 * usual, Math.max(0.6 * usual, f)) : 0.73 * usual;
}

// calibration: {points: 4x{x,y}, width, height, zoom}. null, wenn die Punkte keine Scheibe ergeben.
export function calibrate({ points, width, height, zoom = 1 }) {
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 400) return null;
  }
  const m = solve(CAL_POINTS, points);
  if (!m || !m.every(Number.isFinite)) return null;
  const cx = width / 2, cy = height / 2, f = estimateFocal(m, cx, cy, Math.max(width, height), zoom);
  const col = i => [(m[i] - cx * m[6 + i]) / f, (m[3 + i] - cy * m[6 + i]) / f, m[6 + i]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [c1, c2, c3] = [col(0), col(1), col(2)];
  const s = Math.sqrt(Math.hypot(...c1) * Math.hypot(...c2)) * (c3[2] < 0 ? -1 : 1);
  const [r1, r2, t] = [c1, c2, c3].map(v => v.map(q => q / s));
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const height3 = dot(r3, t); // Abstand vor der Scheibe
  if (!(height3 > 150)) return null;
  const foot = { x: -dot(r1, t), y: -dot(r2, t) }; // Lot der Kamera auf die Scheibe
  return { m, foot, height: height3, angle: Math.atan2(Math.hypot(foot.x, foot.y), height3) * 180 / Math.PI };
}
