import test from 'node:test';
import assert from 'node:assert/strict';
import { hit, hitAt, label, score, isDouble, MISS, point, ORDER, alternatives } from '../js/board.js';
import { checkout } from '../js/checkout.js';
import { X01, playerStats } from '../js/x01.js';

const T20 = hit(20, 3), BULL = hit(25, 2), P = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const miss = [MISS, MISS, MISS], max = [T20, T20, T20], out121 = [hit(17, 3), hit(20), BULL];

test('Felder', () => {
  assert.deepEqual(hitAt({ x: 0, y: -103 }), T20);
  assert.deepEqual(hitAt({ x: 0, y: 166 }), hit(3, 2));
  assert.deepEqual(hitAt({ x: 0, y: 0 }), BULL);
  assert.deepEqual(hitAt({ x: 0, y: -171 }), MISS);
  ORDER.forEach((n, i) => [-8.9, 8.9].forEach(o => assert.deepEqual(hitAt(point(i * 18 + o, 130)), hit(n))));
  assert.deepEqual(alternatives({ x: 0, y: -98 })[0], T20);
});

test('Checkouts', () => {
  const no = new Set([1, 159, 162, 163, 165, 166, 168, 169]);
  for (let r = 1; r <= 180; r++) {
    const c = checkout(r, 3);
    if (r > 170 || no.has(r)) { assert.equal(c, null); continue; }
    assert.equal(c.reduce((s, h) => s + score(h), 0), r);
    assert.ok(isDouble(c.at(-1)));
  }
  const t = (r, d = 3) => checkout(r, d).map(label).join(' ');
  assert.equal(t(170), 'T20 T20 Bull'); assert.equal(t(100), 'T20 D20'); assert.equal(t(60), '20 D20'); assert.equal(t(50, 1), 'Bull');
});

test('Bust, Checkout, Rückgängig, Statistik', () => {
  let g = new X01(P, { startScore: 301, doubleOut: true, legsToWin: 2 });
  g.commit(max); g.commit(miss);
  assert.equal(g.evaluate([T20, T20]).result, 'bust');
  assert.equal(g.evaluate([T20, hit(17, 3), hit(10)]).result, 'bust');
  g.commit(out121);
  assert.deepEqual([g.leg, g.current, g.remaining], [1, 1, [301, 301]]);
  g.commit([hit(5)]); g.commit(max); g.commit(miss); g.commit(out121);
  assert.equal(g.winner, 0);
  const s = playerStats([{ game: g }], new Set(['a']));
  assert.deepEqual([s.s180, s.highCheckout, s.bestLeg, s.wins, s.average], [2, 121, 6, 1, 150.5]);
  const copy = X01.from(JSON.parse(JSON.stringify(g)));
  assert.deepEqual(copy, g);
  g = g.undone();
  assert.deepEqual([g.winner, g.current, g.remaining], [null, 0, [121, 296]]);
});

test('Darts werden an der Spitze gezeichnet, korrigierte in der Mitte ihres Felds', async () => {
  const { markOf, faceSVG } = await import('../js/face.js');
  const { hitAt, hit, same } = await import('../js/board.js');
  const tip = { x: -5, y: -103 };
  assert.deepEqual(markOf({ hit: hit(20, 3), tip }), tip);
  for (const n of [1, 5, 13, 20, 25]) for (const m of n === 25 ? [1, 2] : [1, 2, 3]) assert.ok(same(hitAt(markOf({ hit: hit(n, m), tip: { x: 0, y: 170 } })), hit(n, m)));
  assert.equal(markOf({ hit: null, tip }), null);
  assert.equal(faceSVG([tip, null, { x: 300, y: 0 }], '').match(/class="mark"/g).length, 2);
});

test('Checkoutquote zählt nur Darts, die das Leg beenden konnten', () => {
  const d = (number, multiplier = 1) => ({ number, multiplier });
  const g = new X01([{ id: 'a', name: 'A' }], { startScore: 101, doubleOut: true, legsToWin: 1 });
  g.commit([d(20, 3), d(1), d(20)]); // 101 -> 41 -> 40 -> 20: ein Versuch
  g.commit([d(5), d(5), d(5, 2)]); // 20 -> 15 -> 10 -> 0: zwei Versuche
  const s = playerStats([{ game: g }], new Set(['a']));
  assert.equal(s.tries, 3); assert.equal(s.legs, 1);
});

test('Eingaben vom zweiten Gerät treffen nie die falsche Aufnahme und werden geprüft', async () => {
  const { perform } = await import('../js/view.js');
  const done = [], match = { game: { visits: [1, 2] }, live: { entries: [{}] }, next: () => done.push('next'), undo() {}, add: h => done.push(h), set: (i, h) => done.push([i, h]), remove() {} };
  perform(match, { visit: 1, do: 'next' }); perform(match, null); perform(match, { visit: 2, do: 'set', i: 7, hit: { number: 20, multiplier: 3 } });
  perform(match, { visit: 2, do: 'add', hit: { number: '<b>', multiplier: 1 } }); perform(match, { visit: 2, do: 'add', hit: { number: 25, multiplier: 3 } });
  assert.deepEqual(done, []);
  perform(match, { visit: 2, do: 'set', i: 0, hit: { number: 20, multiplier: 3 } });
  assert.deepEqual(done, [[0, { number: 20, multiplier: 3 }]]);
});

test('Nur echte kleine JPEGs werden als Profilbild angezeigt', async () => {
  globalThis.addEventListener ??= () => {}; globalThis.document ??= { addEventListener() {} };
  const { safeImage } = await import('../js/account.js');
  assert.ok(safeImage('data:image/jpeg;base64,/9j/4AAQ=='));
  for (const s of [null, 5, 'https://x.de/a.jpg', 'data:image/svg+xml;base64,AAAA', 'data:image/jpeg;base64,AA" onerror="x', 'data:image/jpeg;base64,' + 'A'.repeat(20000)]) assert.equal(safeImage(s), null);
});

test('E-Dart-Scheiben haben eigene Ringmaße', async () => {
  const { setBoard, boardKind, hitAt, hit, same } = await import('../js/board.js');
  const p = { x: 0, y: -97 }, q = { x: 0, y: -161 }, b = { x: 17, y: 0 };
  assert.ok(same(hitAt(p), hit(20)) && same(hitAt(q), hit(20)) && same(hitAt(b), hit(6)));
  setBoard('soft');
  assert.ok(same(hitAt(p), hit(20, 3)) && same(hitAt(q), hit(20, 2)) && same(hitAt(b), hit(25)));
  setBoard('quatsch'); assert.equal(boardKind(), 'steel');
});

test('Automatisch weiter nach dem Ziehen, auf Wunsch erst mit „Weiter“', async () => {
  const { LiveVisit } = await import('../js/live.js');
  const game = new X01([{ id: 'a', name: 'A' }], { startScore: 501, doubleOut: true, legsToWin: 1 }), dart = { type: 'dart', hit: hit(20), alternatives: [], certain: true };
  const auto = new LiveVisit(), manual = new LiveVisit();
  for (const v of [auto, manual]) for (let i = 0; i < 3; i++) v.handle(dart, game, v === auto);
  assert.equal(auto.handle({ type: 'cleared' }, game, true).length, 3);
  assert.equal(manual.handle({ type: 'cleared' }, game, false), null);
  assert.ok(manual.pulled && manual.entries.length === 3);
  assert.equal(manual.finish().length, 3);
  assert.equal(manual.pulled, false);
});
