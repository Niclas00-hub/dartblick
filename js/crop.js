import { calibrate, cropped, apply } from './homography.js';
import { point } from './board.js';

// Rechnet eine Einmessung auf den Bildausschnitt um die Scheibe um. Nur der wird gelesen, das spart Zeit
// und nutzt trotzdem die volle Auflösung. Der Rand lässt Platz für ein Wackeln der Kamera.
export function cropFor(c, width, height) {
  const cal = calibrate(c);
  if (!cal || Math.abs(width / height - c.width / c.height) > 0.01) return null;
  const k = width / c.width, m = cropped(cal.m, 0, 0, k);
  const edge = Array.from({ length: 36 }, (_, i) => { const p = point(i * 10, 262); return apply(m, p.x, p.y); });
  const xs = edge.map(p => p.x), ys = edge.map(p => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
  const w = Math.min(width, Math.ceil(Math.max(...xs))) - x, h = Math.min(height, Math.ceil(Math.max(...ys))) - y;
  if (!(w >= 50 && h >= 50)) return null;
  const s = Math.min(1, 1000 / Math.max(w, h));
  return { width, height, x, y, w, h, s, outW: Math.round(w * s), outH: Math.round(h * s), m: cropped(m, x, y, s), foot: cal.foot, camHeight: cal.height };
}
