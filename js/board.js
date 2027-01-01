// Scheibe in Millimetern: Ursprung im Bull, x nach rechts, y nach unten, 20 oben.
// Ein Treffer ist {number, multiplier}; number 0 = daneben, 25 = Bull.
export const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
// Zwei Bauarten. E-Dart-Scheiben (weiche Spitzen, breite Stege) haben etwas andere Ringe; gemessen wird bis zur
// Stegmitte. Alle Maße beziehen sich auf einen Außenradius von 170, auch wenn eine E-Dart-Scheibe größer ist.
export const KINDS = {
  steel: { bull: 6.35, outer: 15.9, tripleIn: 99, tripleOut: 107, doubleIn: 162, doubleOut: 170, board: 225.5 },
  soft: { bull: 5.5, outer: 18, tripleIn: 95.4, tripleOut: 105.5, doubleIn: 160.3, doubleOut: 170, board: 210 },
};
export const R = { ...KINDS.steel };
export const RINGS = [];
let kind = 'steel';
export const boardKind = () => kind;
// Gilt für alles danach, in der App und im Hintergrund jeweils getrennt.
export function setBoard(k) {
  kind = KINDS[k] ? k : 'steel';
  Object.assign(R, KINDS[kind]);
  RINGS.splice(0, 6, R.bull, R.outer, R.tripleIn, R.tripleOut, R.doubleIn, R.doubleOut);
}
setBoard('steel');

export const hit = (number, multiplier = 1) => ({ number, multiplier: number === 0 ? 1 : multiplier });
export const MISS = hit(0);
export const score = h => h.number * h.multiplier;
export const isDouble = h => h.number !== 0 && h.multiplier === 2;
export const same = (a, b) => a.number === b.number && a.multiplier === b.multiplier;
export const label = h =>
  h.number === 0 ? '0' : h.number === 25 && h.multiplier === 2 ? 'Bull' : ['', '', 'D', 'T'][h.multiplier] + h.number;

export function point(angle, radius) {
  const a = angle * Math.PI / 180;
  return { x: Math.sin(a) * radius, y: -Math.cos(a) * radius };
}

// Einmesspunkte: Außenkante des Doppelrings auf vier Drähten.
export const CAL_ANGLES = [9, 99, 189, 279];
export const CAL_LABELS = ['20 | 1', '6 | 10', '3 | 19', '11 | 14'];
export const CAL_POINTS = CAL_ANGLES.map(a => point(a, R.doubleOut));

export function hitAt(p) {
  const r = Math.hypot(p.x, p.y);
  if (r <= R.bull) return hit(25, 2);
  if (r <= R.outer) return hit(25);
  if (r > R.doubleOut) return MISS;
  const angle = (Math.atan2(p.x, -p.y) * 180 / Math.PI + 360) % 360;
  const n = ORDER[Math.floor((angle + 9) / 18) % 20];
  if (r >= R.tripleIn && r <= R.tripleOut) return hit(n, 3);
  return hit(n, r >= R.doubleIn ? 2 : 1);
}

export function distanceToWire(p) {
  const r = Math.hypot(p.x, p.y);
  let best = Math.min(...RINGS.map(q => Math.abs(q - r)));
  if (r > R.outer && r < R.doubleOut) {
    const a = (Math.atan2(p.x, -p.y) * 180 / Math.PI + 369) % 18;
    best = Math.min(best, r * Math.sin(Math.min(a, 18 - a) * Math.PI / 180));
  }
  return best;
}

// Andere Felder im Umkreis, das nächste zuerst.
export function alternatives(p, within = 6) {
  const main = hitAt(p), found = [];
  for (let r = 0.5; r <= within; r += 0.5) {
    for (let a = 0; a < 360; a += 15) {
      const d = point(a, r), h = hitAt({ x: p.x + d.x, y: p.y + d.y });
      if (!same(h, main) && !found.some(f => same(f, h))) found.push(h);
    }
  }
  return found;
}
