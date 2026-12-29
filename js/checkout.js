import { hit, score, isDouble } from './board.js';

const ALL = [hit(25), hit(25, 2)];
for (let n = 1; n <= 20; n++) ALL.push(hit(n), hit(n, 2), hit(n, 3));

function setupCost(h) {
  if (h.number === 25) return h.multiplier === 2 ? 6 : 3;
  if (h.multiplier === 1) return 1 + (20 - h.number) * 0.02;
  if (h.multiplier === 2) return 7;
  return h.number >= 15 ? 3 + (20 - h.number) * 0.15 : 4 + (20 - h.number) * 0.05;
}
const DOUBLES = { 20: 0, 16: 0.1, 18: 0.8, 12: 0.8, 8: 0.8, 10: 0.8, 4: 1.5, 6: 1.5, 14: 1.5, 2: 1.5 };
function finishCost(h) {
  if (h.number === 25 && h.multiplier === 2) return 5;
  if (h.multiplier === 1) return 0;
  if (h.multiplier === 3) return 4;
  return DOUBLES[h.number] ?? 3;
}
const PER_DART = 2.5; // wenige Darts gehen vor schönen Feldern
const memo = new Map();

function best(rest, darts, doubleOut) {
  const key = `${rest}/${darts}/${doubleOut}`;
  if (memo.has(key)) return memo.get(key);
  let result = null;
  const offer = (path, cost) => { if (!result || cost < result.cost) result = { path, cost }; };
  for (const h of ALL) if (score(h) === rest && (!doubleOut || isDouble(h))) offer([h], finishCost(h) + PER_DART);
  if (darts > 1 && rest <= 60 * darts) {
    for (const h of ALL) {
      const left = rest - score(h);
      if (left <= 0) continue;
      const tail = best(left, darts - 1, doubleOut);
      if (tail) offer([h, ...tail.path], setupCost(h) + PER_DART + tail.cost);
    }
  }
  memo.set(key, result);
  return result;
}

export const checkout = (rest, darts, doubleOut = true) =>
  rest > 0 && darts > 0 ? best(rest, darts, doubleOut)?.path ?? null : null;
