import { ORDER, R, point, hitAt, same, boardKind } from './board.js';

const f = n => n.toFixed(1), at = (a, r) => { const p = point(a, r); return `${f(p.x)} ${f(p.y)}`; };
const field = (a, r0, r1, color) => `<path fill="${color}" d="M${at(a - 9, r0)}L${at(a - 9, r1)}A${r1} ${r1} 0 0 1 ${at(a + 9, r1)}L${at(a + 9, r0)}A${r0} ${r0} 0 0 0 ${at(a - 9, r0)}Z"/>`;
const BLACK = '#1d1f21', CREAM = '#dccfaa', RED = '#c7292b', GREEN = '#1f7a4a';
// Bei E-Dart sind die ganzen Felder blau und rot.
const COLORS = { steel: [[BLACK, RED], [CREAM, GREEN], GREEN], soft: [['#1f4fa8', '#9c2f33'], ['#9c2f33', '#1f4fa8'], '#1f4fa8'] };
const drawn = {};
const faceOf = kind => {
  if (drawn[kind]) return drawn[kind];
  const wire = kind === 'soft' ? ['#e9ebee', 2.4] : ['#8d9094', 1];
  return drawn[kind] = `<circle r="212" fill="#0b0c0d"/>${ORDER.map((n, i) => {
    const a = i * 18, [plain, ring] = COLORS[kind][i % 2], p = point(a, 191);
    return field(a, R.outer, R.tripleIn, plain) + field(a, R.tripleIn, R.tripleOut, ring) + field(a, R.tripleOut, R.doubleIn, plain) + field(a, R.doubleIn, R.doubleOut, ring)
      + `<text x="${f(p.x)}" y="${f(p.y)}">${n}</text>`;
  }).join('')}<g fill="none" stroke="${wire[0]}" stroke-width="${wire[1]}">${[R.tripleIn, R.tripleOut, R.doubleIn, R.doubleOut].map(r => `<circle r="${r}"/>`).join('')}${kind === 'soft' ? `<path d="${ORDER.map((_, i) => `M${at(i * 18 + 9, R.outer)}L${at(i * 18 + 9, R.doubleOut)}`).join('')}"/>` : ''}</g>
<circle r="${R.outer}" fill="${COLORS[kind][2]}" stroke="${wire[0]}" stroke-width="${wire[1]}"/><circle r="${R.bull}" fill="${RED}"/>`;
};

// Profilbild oder der Anfangsbuchstabe. Das Bild muss vorher geprüft sein (safeImage).
export function avatarHTML(image, name) {
  if (image) return `<img class="avatar" src="${image}" alt="">`;
  const c = ([...(name ?? '').trim()][0] ?? '?').toUpperCase();
  return `<span class="avatar" aria-hidden="true">&#${c.codePointAt(0)};</span>`;
}

// Wo ein Dart eingezeichnet wird: an der erkannten Spitze. Von Hand eingegebene oder in ein anderes Feld
// korrigierte Darts haben keine passende Stelle und kommen in die Mitte ihres Felds.
export function markOf({ hit, tip }) {
  if (!hit) return null;
  if (tip && same(hitAt(tip), hit)) return { x: tip.x, y: tip.y };
  if (hit.number === 0) return null;
  if (hit.number === 25) return hit.multiplier === 2 ? { x: 0, y: 0 } : { x: 0, y: -11 };
  return point(ORDER.indexOf(hit.number) * 18, [0, 134, 166, 103][hit.multiplier]);
}

// marks: je Dart {x, y} in Millimetern oder null
export function faceSVG(marks, text) {
  const dots = marks.map((m, i) => {
    if (!m) return '';
    const r = Math.hypot(m.x, m.y), k = r > 205 ? 205 / r : 1; // weit daneben: am Rand zeigen
    return `<g class="mark" transform="translate(${f(m.x * k)} ${f(m.y * k)})"><circle r="4"/><path d="M0 0L13 -17"/><circle class="tag" cx="17" cy="-22" r="13"/><text x="17" y="-21.5">${i + 1}</text></g>`;
  }).join('');
  return `<svg class="face" viewBox="-213 -213 426 426" role="img" aria-label="${text}">${faceOf(boardKind())}${dots}</svg>`;
}
