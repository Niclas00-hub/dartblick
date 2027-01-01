import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, rng, randomDart, colored, shaken } from './scene.js';
import { cropFor } from '../js/crop.js';
import { findBoard } from '../js/finder.js';
import { calibrate, cropped, apply, solve } from '../js/homography.js';
import { point, hitAt, same, CAL_POINTS, KINDS } from '../js/board.js';
import { Detector } from '../js/detector.js';

// Kameraposition in mm (rechts, unten, vor der Scheibe) und Brennweite in Pixeln.
const SETUPS = [
  ['rechts 45°, 4K-Ausschnitt', [900, 100, -900], 2700, 1.95, true],
  ['links 35°, tief', [-750, 350, -1150], 2700, 1.95, true],
  ['rechts 60°', [1100, 0, -640], 2700, 1.95, true],
  ['rechts 45°, Full HD, nah', [600, 60, -600], 1400, 1, true],
  ['links 45°, Full HD, nah', [-600, 100, -600], 1400, 1, true],
  ['unten 40°', [100, 900, -1050], 2700, 1.95, false],
  ['rechts 25°', [550, 50, -1180], 2700, 1.95, false],
];

test('Kameraposition trotz unbekannter Brennweite', () => {
  const g = rng(1);
  for (const [name, cam, f, zoom] of SETUPS.slice(0, 5)) {
    const s = new Scene(cam, f), c = calibrate(s.calibration(0, g, zoom));
    assert.ok(Math.hypot(c.foot.x - cam[0], c.foot.y - cam[1]) < 5 && Math.abs(c.height + cam[2]) < 5, name);
    const p = s.project(30, -80, 0), q = apply(c.m, 30, -80), r = apply(cropped(c.m, 100, 50, .5), 30, -80);
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6);
    assert.ok(Math.abs(r.x - (p.x - 100) * .5) < 1e-6 && Math.abs(r.y - (p.y - 50) * .5) < 1e-6);
  }
  assert.equal(calibrate({ points: [1, 2, 3, 4].map(x => ({ x, y: x })), width: 10, height: 10 }), null);
});

test('Scheibe wird von allein gefunden', () => {
  const g = rng(3);
  for (const [name, cam, f] of SETUPS) {
    const s = new Scene(cam, f), found = findBoard(colored(s, s.render([randomDart(g, [])], g)), s.w, s.h);
    assert.ok(found, name);
    const m = calibrate({ points: found.points, width: s.w, height: s.h }).m;
    const errors = [];
    for (let a = 0; a < 360; a += 30) for (const r of [60, 120, 170]) {
      const p = point(a, r), q = apply(m, p.x, p.y), t = s.project(p.x, p.y, 0), u = s.project(p.x + 1, p.y, 0), v = s.project(p.x, p.y + 1, 0);
      errors.push(Math.hypot(q.x - t.x, q.y - t.y) / Math.max(Math.hypot(u.x - t.x, u.y - t.y), Math.hypot(v.x - t.x, v.y - t.y)));
    }
    console.log(`${name}: gefunden, größte Abweichung ${Math.max(...errors).toFixed(2)} mm`);
    assert.ok(Math.max(...errors) < 1.5, name);
  }
});

// Drei Darts, dann ziehen; die Kamera wackelt dabei die ganze Zeit.
for (const [label, amp] of [['leichtes Wackeln', 4], ['starkes Wackeln', 14]]) test(`simulierte Aufnahmen, ${label}`, () => {
  const VISITS = +(process.env.VISITS ?? 5);
  let all = 0, right = 0, reach = 0, missed = 0, wrong = 0, slow = 0;
  for (const [name, cam, f, zoom] of [SETUPS[0], SETUPS[3], SETUPS[4]]) {
    const s = new Scene(cam, f), g = rng(99), cal = s.calibration(0.5, g, zoom), crop = cropFor(cal, s.w, s.h);
    const det = new Detector(crop.m, crop.foot, crop.camHeight);
    let time = 0;
    const feed = (img, n) => {
      const ev = [];
      for (let i = 0; i < n; i++) {
        time += .11;
        const t = time * 9, k = amp * (0.6 + 0.4 * Math.sin(time));
        const e0 = performance.now();
        const e = det.process(shaken(img, s.w, s.h, crop, { dx: Math.sin(t) * k + g.gauss() * amp / 8, dy: Math.sin(t * 1.7) * k * .7, rot: Math.sin(t * .6) * amp / 4000, zoom: 1 + Math.sin(t * .4) * amp / 6000, blur: amp / 6 }, s.lit), time);
        slow = Math.max(slow, performance.now() - e0);
        if (e) ev.push(e);
      }
      return ev;
    };
    assert.deepEqual(feed(s.render([], g), 12), [], name);
    for (let v = 0; v < VISITS; v++) {
      const darts = [];
      for (let k = 0; k < 3; k++) {
        darts.push(randomDart(g, darts));
        const ev = feed(s.render(darts, g, { exposure: 1 + (g() - .5) * .1 }), 14), truth = hitAt(darts[k].tip);
        all++;
        if (!ev.length) missed++;
        if (ev.length > 1) wrong++;
        const ok = ev[0]?.type === 'dart' && same(ev[0].hit, truth);
        right += ok; reach += ok || Boolean(ev[0]?.alternatives?.some(h => same(h, truth)));
      }
      assert.deepEqual(feed(s.render(darts, g, { hand: true }), 8), [], name);
      assert.deepEqual(feed(s.render([], g), 14).map(e => e.type), ['cleared'], name);
    }
  }
  console.log(`${label}: richtig ${right}/${all}, mit Vorschlägen ${reach}, übersehen ${missed}, doppelt gemeldet ${wrong}, längster Schritt ${slow | 0} ms`);
  assert.ok(right / all > .7 && wrong === 0);
});

test('E-Dart-Scheibe mit blauen und roten Feldern wird gefunden', () => {
  const W = 720, H = 1280, g = rng(4), { soft } = KINDS;
  const color = (x, y) => {
    const r = Math.hypot(x, y), a = (Math.atan2(x, -y) * 180 / Math.PI + 369) % 360, i = Math.floor(a / 18), side = r * Math.sin(Math.min(a % 18, 18 - a % 18) * Math.PI / 180);
    if (r > 210) return [205, 190, 168];
    if (r > 171.5) return [28, 30, 32];
    if (Math.min(...[soft.outer, soft.tripleIn, soft.tripleOut, soft.doubleIn, soft.doubleOut].map(q => Math.abs(q - r)), r > soft.outer ? side : 9) < 1.5) return [225, 228, 232];
    const ring = (r > soft.tripleIn && r < soft.tripleOut) || r > soft.doubleIn, red = r < soft.outer ? r < soft.bull : (i % 2 === 0) === ring;
    return red ? [130, 48, 50] : [30, 70, 150];
  };
  for (const [cam, f] of [[[600, 60, -600], 950], [[-500, 120, -800], 1000], [[150, 80, -900], 1000]]) {
    const s = new Scene(cam, f, { w: W, h: H }), want = CAL_POINTS.map(p => s.project(p.x, p.y, 0)), inv = solve(want, CAL_POINTS), px = new Uint8ClampedArray(W * H * 4);
    for (let y = 0, j = 0; y < H; y++) for (let x = 0; x < W; x++, j += 4) { const p = apply(inv, x, y); px.set([...color(p.x, p.y).map(v => v + g.gauss() * 4), 255], j); }
    const found = findBoard(px, W, H);
    assert.equal(found?.kind, 'soft');
    found.points.forEach((p, i) => assert.ok(Math.hypot(p.x - want[i].x, p.y - want[i].y) < 4, `${i}: ${p.x - want[i].x}`));
  }
});

test('Stoß ans Stativ: verloren, neu gefunden, weiter', () => {
  const s = new Scene([600, 60, -600], 1400), g = rng(5), crop = cropFor(s.calibration(0, g, 1), s.w, s.h), det = new Detector(crop.m, crop.foot, crop.camHeight);
  let time = 0;
  const feed = (img, how, n = 12, c = crop) => { const ev = []; for (let i = 0; i < n; i++) { time += .11; const e = det.process(shaken(img, s.w, s.h, c, how, s.lit), time); if (e) ev.push(e); } return ev; };
  const d = randomDart(g, []);
  assert.deepEqual(feed(s.render([], g)), []);
  assert.equal(feed(s.render([d], g)).length, 1);
  const bumped = { dx: 130, dy: -60 };
  assert.deepEqual(feed(s.render([d], g), bumped, 24), []);
  assert.equal(det.state, 'blocked');
  const pts = s.calibration(0, g, 1);
  pts.points = pts.points.map(p => ({ x: p.x - 130, y: p.y + 60 }));
  const moved = cropFor(pts, s.w, s.h);
  det.aim(moved.m, moved.foot, moved.camHeight);
  assert.deepEqual(feed(s.render([d], g), bumped, 12, moved), []);
  assert.equal(feed(s.render([d, { ...randomDart(g, [d]), tip: { x: -60, y: 60 } }], g), bumped, 12, moved)[0]?.type, 'dart');
  assert.deepEqual(feed(s.render([], g), bumped, 12, moved).map(e => e.type), ['cleared']);
});

test('Steckten beim Einlesen noch Darts, wird das Ziehen trotzdem erkannt', () => {
  const s = new Scene([600, 60, -600], 1400), g = rng(11), crop = cropFor(s.calibration(0, g, 1), s.w, s.h), det = new Detector(crop.m, crop.foot, crop.camHeight);
  let time = 0;
  const feed = darts => { const ev = [], img = shaken(s.render(darts, g), s.w, s.h, crop, {}, s.lit); for (let i = 0; i < 24; i++) { time += .11; const e = det.process(img, time); if (e) ev.push(e.type); } return ev; };
  const at = (x, y) => ({ ...randomDart(g, []), tip: { x, y } }), old = [at(-60, -75), at(30, -110)], next = [at(0, 120), at(90, 20), at(-40, 60)];
  assert.deepEqual(feed(old), []); // als leere Scheibe eingelesen
  assert.ok(!feed([]).some(t => t !== 'cleared'));
  for (let round = 0; round < 2; round++) {
    for (let i = 1; i <= 3; i++) assert.deepEqual(feed(next.slice(0, i)), ['dart']);
    assert.deepEqual(feed([]), ['cleared']);
  }
});

test('simulierte Aufnahmen mit nachregelnder Belichtung', () => {
  const VISITS = +(process.env.VISITS ?? 5);
  let all = 0, allRight = 0, allReach = 0;
  for (const [name, cam, f, zoom, counts] of SETUPS) {
    const s = new Scene(cam, f), g = rng(4242), crop = cropFor(s.calibration(1, g, zoom), s.w, s.h);
    const det = new Detector(crop.m, crop.foot, crop.camHeight);
    let time = 0, right = 0, reach = 0, sure = 0, sureRight = 0, total = 0, ms = 0;
    const errors = [];
    const feed = full => { const img = shaken(full, s.w, s.h, crop, {}, s.lit), ev = []; for (let i = 0; i < 6; i++) { time += .1; const t = performance.now(), e = det.process(img, time); ms = Math.max(ms, performance.now() - t); if (e) ev.push(e); } return ev; };
    for (let k = 0; k < 3; k++) assert.deepEqual(feed(s.render([], g)), []); // leere Scheibe einlesen
    for (let v = 0; v < VISITS; v++) {
      const darts = [], ex = () => ({ exposure: 1 + (g() - .5) * .16 });
      for (let k = 0; k < 3; k++) {
        const d = randomDart(g, darts), truth = hitAt(d.tip);
        darts.push(d); total++;
        const e = feed(s.render(darts, g, ex()))[0];
        if (e?.type !== 'dart') continue;
        errors.push(Math.hypot(e.tip.x - d.tip.x, e.tip.y - d.tip.y));
        const ok = same(e.hit, truth);
        right += ok; reach += ok || e.alternatives.some(h => same(h, truth));
        sure += e.certain; sureRight += e.certain && ok;
      }
      assert.deepEqual(feed(s.render(darts, g, { hand: true })), [], name);
      assert.deepEqual(feed(s.render([], g, ex())).map(e => e.type), ['cleared'], name);
    }
    errors.sort((a, b) => a - b);
    console.log(`${name}: richtig ${right}/${total}, mit Vorschlägen ${reach}, sicher ${sure} (davon richtig ${sureRight}), Median ${errors[errors.length >> 1]?.toFixed(1)} mm, längster Schritt ${ms | 0} ms`);
    if (counts) { all += total; allRight += right; allReach += reach; }
  }
  console.log(`Empfohlene Aufstellungen: ${allRight}/${all}, mit Vorschlägen ${allReach}`);
  assert.ok(allRight / all > .72);
});
