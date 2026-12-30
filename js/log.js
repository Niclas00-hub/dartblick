import { label } from './board.js';

// Merkt sich die letzten Würfe mit Vorher- und Nachher-Bild der Scheibe, damit sich die Erkennung verbessern lässt.
// Alles bleibt auf dem Handy, bis man es selbst teilt.
// RUN steigt mit jeder neuen Fassung der Erkennung; Würfe aus älteren Fassungen werden dann verworfen.
const MAX = 40, SIZE = 580, RUN = 6;
const db = new Promise((ok, no) => {
  const r = indexedDB.open('dartblick', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('throws', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
db.catch(() => {});
async function run(mode, f) {
  const t = (await db).transaction('throws', mode), r = f(t.objectStore('throws'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); });
}

function jpeg(rgb) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const x = c.getContext('2d'), img = x.createImageData(SIZE, SIZE);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { img.data[j] = rgb[i]; img.data[j + 1] = rgb[i + 1]; img.data[j + 2] = rgb[i + 2]; img.data[j + 3] = 255; }
  x.putImageData(img, 0, 0);
  return c.toDataURL('image/jpeg', 0.92);
}

let queue = Promise.resolve();
const later = f => { queue = queue.then(f).catch(e => console.warn('Testdaten', e)); return queue; };

// views: {from, to} als RGB der Draufsicht, info: was die Erkennung gemeldet hat
export function record(id, views, info) {
  if (!views) return;
  later(async () => {
    await run('readwrite', s => s.put({ id, run: RUN, time: Date.now(), ...info, truth: null, from: jpeg(views.from), to: jpeg(views.to) }));
    // Die letzten Würfe behalten, richtige wie falsche. Nur so zeigt sich, wie oft die Erkennung stimmt.
    const all = (await run('readonly', s => s.getAll())).sort((a, b) => b.time - a.time);
    const old = all.filter((e, i) => e.run !== RUN || i >= MAX);
    if (old.length) await run('readwrite', s => { for (const o of old) s.delete(o.id); });
  });
}
// truth: richtiges Feld als Text, oder 'kein Dart'
export const correct = (id, truth) => later(async () => {
  const e = await run('readonly', s => s.get(id));
  if (e) await run('readwrite', s => s.put({ ...e, truth }));
});
export const summary = () => later(async () => { counts = await run('readonly', s => s.getAll()).then(a => a.filter(e => e.run === RUN)).then(a => a.filter(e => e.kind !== 'next')).then(a => ({ all: a.length, fixed: a.filter(e => e.truth && e.truth !== e.found).length })); }).then(() => counts);
let counts = { all: 0, fixed: 0 };

export async function share() {
  await queue;
  const all = (await run('readonly', s => s.getAll())).filter(e => e.run === RUN);
  const file = new File([JSON.stringify({ version: RUN, device: navigator.userAgent, throws: all })], 'dartblick-testdaten.json', { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
export const name = h => h ? label(h) : 'kein Dart';
