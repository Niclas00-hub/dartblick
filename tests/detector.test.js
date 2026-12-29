import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, rng, randomDart } from './scene.js';
import { calibrate, cropped, apply } from '../js/homography.js';
import { point, hitAt, same } from '../js/board.js';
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

test('simulierte Aufnahmen mit nachregelnder Belichtung', () => {
  const VISITS = +(process.env.VISITS ?? 5);
  let all = 0, allRight = 0, allReach = 0;
  for (const [name, cam, f, zoom, counts] of SETUPS) {
    const s = new Scene(cam, f), g = rng(4242), c = calibrate(s.calibration(1, g, zoom));
    const det = new Detector(c.m, s.w, s.h, c.foot, c.height);
    let time = 0, right = 0, reach = 0, sure = 0, sureRight = 0, total = 0, ms = 0;
    const errors = [];
    const feed = img => { const ev = []; for (let i = 0; i < 6; i++) { time += .1; const t = performance.now(), e = det.process(img, time); ms = Math.max(ms, performance.now() - t); if (e) ev.push(e); } return ev; };
    assert.deepEqual(feed(s.render([], g)), []);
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
