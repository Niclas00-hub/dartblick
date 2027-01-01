// Laufende Aufnahme: Kameraereignisse und Korrekturen. Ein Eintrag ist {hit, alternatives, certain};
// hit ist null, wenn die Kamera den Dart sah, das Feld aber nicht bestimmen konnte.
const manual = hit => ({ hit, alternatives: [], certain: true });

export class LiveVisit {
  constructor(darts = []) { this.entries = darts.map(manual); this.waiting = this.pulled = false; }
  get unknown() { return this.entries.some(e => !e.hit); }
  get hits() { const i = this.entries.findIndex(e => !e.hit); return this.entries.slice(0, i < 0 ? 3 : i).map(e => e.hit); }

  canAdd(game) { return this.entries.length < 3 && (this.unknown || game.evaluate(this.hits).result === 'open'); }
  add(hit, game) { if (this.canAdd(game)) this.entries.push(manual(hit)); }
  set(i, hit, game) {
    if (!this.entries[i]) return;
    this.entries[i] = { ...manual(hit), log: this.entries[i].log, tip: this.entries[i].tip };
    // Nach einer Korrektur kann die Aufnahme schon früher zu Ende sein.
    if (!this.unknown) this.entries.length = game.evaluate(this.hits).darts.length;
  }
  remove(i) { this.entries.splice(i, 1); }

  // Gibt die fertigen Darts zurück, sobald sie gezogen wurden, sonst null. Ohne auto wartet die Aufnahme auf „Weiter“.
  handle(event, game, auto = true) {
    if (event.type === 'cleared') {
      if (!this.entries.length) return null;
      if (!auto) { this.pulled = true; return null; }
      if (this.unknown) { this.waiting = true; return null; }
      return this.finish();
    }
    if (this.canAdd(game)) {
      this.entries.push(event.type === 'dart' ? { hit: event.hit, alternatives: event.alternatives, certain: event.certain, log: event.log, tip: event.tip }
        : { hit: null, alternatives: [], certain: false, log: event.log });
    }
    return null;
  }
  finish() {
    if (this.unknown) return null;
    const darts = this.hits;
    this.entries = []; this.waiting = this.pulled = false;
    return darts;
  }
}
