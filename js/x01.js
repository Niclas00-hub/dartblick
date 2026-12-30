import { MISS, score, isDouble } from './board.js';

// Rest, der sich mit einem Dart ausmachen lässt
const finishable = (rest, double) => double ? rest === 50 || (rest <= 40 && rest % 2 === 0) : rest <= 20 || rest === 25 || rest === 50 || (rest <= 40 && rest % 2 === 0) || (rest <= 60 && rest % 3 === 0);

// 301/501. Der Zustand entsteht immer aus der Liste der Aufnahmen. Dadurch sind Rückgängig,
// Korrektur und Online-Abgleich derselbe Vorgang.
export class X01 {
  constructor(players, rules, dartsPerVisit = []) {
    this.players = players;
    this.rules = rules; // {startScore, doubleOut, legsToWin}
    this.visits = [];
    this.remaining = players.map(() => rules.startScore);
    this.legsWon = players.map(() => 0);
    this.current = 0;
    this.leg = 0;
    this.winner = null;
    for (const d of dartsPerVisit) this.commit(d);
  }
  static from(o) { return new X01(o.players, o.rules, o.darts); }
  toJSON() { return { players: this.players, rules: this.rules, darts: this.visits.map(v => v.darts) }; }

  get currentPlayer() { return this.players[this.current]; }
  get finished() { return this.winner !== null; }

  // Bewertet eine auch unvollständige Aufnahme. result: open, complete, bust, checkout
  evaluate(darts) {
    const start = this.remaining[this.current], out = this.rules.doubleOut;
    let rest = start, result = 'open';
    const used = [];
    for (const d of darts.slice(0, 3)) {
      used.push(d);
      rest -= score(d);
      if (rest === 0 && (!out || isDouble(d))) { result = 'checkout'; break; }
      if (rest <= 0 || (out && rest === 1)) { result = 'bust'; break; }
    }
    if (result === 'open' && used.length === 3) result = 'complete';
    const scored = result === 'bust' ? 0 : start - rest;
    return { playerID: this.currentPlayer.id, leg: this.leg, darts: used, result, scored, remaining: start - scored };
  }

  // Schließt die Aufnahme ab; fehlende Darts zählen 0.
  commit(darts) {
    if (this.finished) return null;
    const full = [...darts];
    let v = this.evaluate(full);
    while (v.result === 'open') { full.push(MISS); v = this.evaluate(full); }
    this.visits.push(v);
    const i = this.current, n = this.players.length;
    if (v.result !== 'checkout') {
      this.remaining[i] = v.remaining;
      this.current = (i + 1) % n;
    } else if (++this.legsWon[i] >= this.rules.legsToWin) {
      this.remaining[i] = 0;
      this.winner = i;
    } else {
      this.leg++;
      this.remaining = this.players.map(() => this.rules.startScore);
      this.current = this.leg % n;
    }
    return v;
  }

  undone() { return new X01(this.players, this.rules, this.visits.slice(0, -1).map(v => v.darts)); }
}

// Kennzahlen eines Spielers über mehrere Spiele. records: [{game}]
export function playerStats(records, ids) {
  const s = { matches: 0, wins: 0, points: 0, darts: 0, p9: 0, d9: 0, s180: 0, s140: 0, s100: 0, highCheckout: 0, bestLeg: null, tries: 0, legs: 0 };
  for (const { game } of records) {
    const index = game.players.findIndex(p => ids.has(p.id));
    if (index < 0) continue;
    s.matches++;
    if (game.winner === index) s.wins++;
    const legDarts = {}, left = {};
    for (const v of game.visits) {
      if (v.playerID !== game.players[index].id) continue;
      const thrown = v.result === 'bust' ? 3 : v.darts.length; // üblich: ein Bust zählt als drei Darts
      const before = legDarts[v.leg] ?? 0;
      // Checkoutquote: Würfe, mit denen das Leg hätte enden können
      let rest = game.rules.startScore - (left[v.leg] ?? 0);
      for (const d of v.darts) { if (finishable(rest, game.rules.doubleOut)) s.tries++; rest -= score(d); }
      left[v.leg] = (left[v.leg] ?? 0) + v.scored;
      s.points += v.scored; s.darts += thrown;
      if (before < 9) { s.p9 += v.scored; s.d9 += thrown; }
      legDarts[v.leg] = before + thrown;
      if (v.scored === 180) s.s180++; else if (v.scored >= 140) s.s140++; else if (v.scored >= 100) s.s100++;
      if (v.result === 'checkout') {
        s.legs++;
        s.highCheckout = Math.max(s.highCheckout, v.scored);
        s.bestLeg = Math.min(s.bestLeg ?? Infinity, legDarts[v.leg]);
      }
    }
  }
  s.average = s.darts ? s.points / s.darts * 3 : 0;
  s.first9 = s.d9 ? s.p9 / s.d9 * 3 : 0;
  return s;
}
