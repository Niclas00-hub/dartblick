import { X01 } from './x01.js';
import { LiveVisit } from './live.js';
import { checkout } from './checkout.js';
import { online, gameOf } from './online.js';
import { record, correct, name } from './log.js';
import { settings, upsertRecord, removeRecord } from './store.js';

const wait = s => new Promise(r => setTimeout(r, s * 1000));

export function say(text) {
  if (!settings.announce || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
const sayVisit = v => say(v.result === 'bust' ? 'Überworfen' : v.result === 'checkout' ? `${v.scored}. Leg gewonnen!` : `${v.scored}`);

// Ein laufendes Spiel, lokal oder online. onChange zeichnet die Ansicht neu.
export class Match {
  constructor({ players, rules, remote, myID }, onChange) {
    this.id = remote?.id ?? crypto.randomUUID();
    this.game = remote ? gameOf(remote) : new X01(players, rules);
    this.myID = myID ?? null; // gesetzt = online
    this.live = new LiveVisit();
    this.started = Date.now();
    this.onChange = onChange;
    this.message = null; this.sending = false; this.aborted = false;
    this.announced = null; this.revision = 0; this.open = true;
    if (this.myID) this.sync();
  }
  get myTurn() { return !this.game.finished && !this.aborted && (!this.myID || this.game.currentPlayer.id === this.myID); }
  get preview() { return this.game.evaluate(this.live.hits); }
  get canAdd() { return this.myTurn && !this.sending && this.live.canAdd(this.game); }
  get canCommit() { return this.myTurn && !this.sending && this.live.entries.length > 0 && !this.live.unknown; }
  get canUndo() {
    const last = this.game.visits.at(-1);
    return Boolean(last) && !this.sending && !this.aborted && (!this.myID || last.playerID === this.myID);
  }
  get checkout() {
    const p = this.preview;
    return this.myTurn && !this.live.unknown && p.result === 'open'
      ? checkout(p.remaining, 3 - this.live.entries.length, this.game.rules.doubleOut) : null;
  }

  handle(event) {
    if (!this.myTurn || this.sending) return;
    if (event.views && this.live.canAdd(this.game)) {
      event.log = crypto.randomUUID();
      record(event.log, event.views, { kind: event.type, found: event.hit ? name(event.hit) : null, tip: event.tip ?? null, pose: event.pose });
    }
    const darts = this.live.handle(event, this.game);
    if (darts) this.commit(darts); else this.announce();
    this.onChange();
  }
  add(hit) {
    if (!this.canAdd) return;
    // Von Hand ergänzt, obwohl die Kamera läuft: Dann hat sie den Dart übersehen.
    this.camera?.views().then(d => {
      if (!d?.views) return;
      const id = crypto.randomUUID();
      record(id, d.views, { kind: 'missed', found: null, tip: null, pose: d.pose });
      correct(id, name(hit));
    });
    this.live.add(hit, this.game);
    this.announce(); this.onChange();
  }
  set(i, hit) {
    if (!this.myTurn || this.sending) return;
    const log = this.live.entries[i]?.log;
    if (log) correct(log, name(hit));
    this.live.set(i, hit, this.game);
    const darts = this.live.waiting ? this.live.finish() : null; // schon gezogen, nur dieses Feld fehlte noch
    if (darts) this.commit(darts); else this.announce();
    this.onChange();
  }
  remove(i) { if (!this.sending) { if (this.live.entries[i]?.log) correct(this.live.entries[i].log, name(null)); this.live.remove(i); this.onChange(); } }
  next() {
    if (!this.canCommit) return;
    // Von Hand weiter, obwohl die Kamera läuft: festhalten, was sie gerade sieht.
    this.camera?.views().then(d => { if (d?.views) record(crypto.randomUUID(), d.views, { kind: 'next', found: null, tip: null, pose: d.pose }); });
    this.commit(this.live.finish());
    this.onChange();
  }

  async undo() {
    if (!this.canUndo) return;
    const seq = this.game.visits.length - 1, darts = this.game.visits[seq].darts;
    this.message = null; this.announced = null;
    if (this.myID) {
      this.sending = true; this.revision++; this.onChange();
      try { this.game = gameOf(await online.undo(this.id, seq)); } catch (e) {
        this.message = e.message; this.sending = false; this.onChange();
        return;
      }
      this.sending = false;
    } else this.game = this.game.undone();
    this.live = new LiveVisit(darts);
    removeRecord(this.id);
    this.onChange();
  }

  commit(darts) {
    this.announce(darts);
    this.announced = null; this.message = null;
    const seq = this.game.visits.length, visit = this.game.commit(darts);
    if (!visit) return;
    this.saveIfFinished();
    if (this.myID) this.transmit(seq, visit, this.game.finished);
  }
  // Bei schlechter Verbindung weiter versuchen; eine doppelte Übertragung erkennt der Server.
  async transmit(seq, visit, finishes) {
    this.sending = true; this.revision++;
    for (let i = 0; i < 30; i++) {
      try {
        await online.submit(this.id, seq, visit, finishes);
        this.message = null; this.sending = false; this.onChange();
        return;
      } catch (e) {
        this.message = e.message; this.onChange();
        if (!e.retry) break;
        await wait(Math.min(1 + i, 5));
      }
    }
    try { this.game = gameOf(await online.get(this.id)); } catch { /* der Abgleich holt es nach */ }
    if (!this.game.finished) removeRecord(this.id);
    this.sending = false; this.onChange();
  }
  async sync() {
    while (this.open) {
      await wait(1.5);
      if (!this.open || this.sending || document.hidden) continue;
      const before = this.revision;
      try {
        const m = await online.get(this.id);
        if (before !== this.revision || this.sending || !this.open) continue;
        const fresh = gameOf(m), old = this.game, aborted = m.status === 'aborted';
        const changed = JSON.stringify(fresh) !== JSON.stringify(old);
        if (!changed && aborted === this.aborted && !this.message) continue;
        this.aborted = aborted; this.message = null;
        if (changed) {
          const last = fresh.visits.at(-1);
          if (fresh.visits.length > old.visits.length && last.playerID !== this.myID) sayVisit(last);
          if (fresh.current !== old.current || fresh.leg !== old.leg) this.live = new LiveVisit();
          this.game = fresh;
          if (fresh.finished) this.saveIfFinished(); else removeRecord(this.id);
        }
      } catch (e) { this.message = e.message; }
      if (this.open) this.onChange();
    }
  }
  close() {
    this.open = false;
    window.speechSynthesis?.cancel();
    if (this.myID && !this.game.finished && !this.aborted) online.leave(this.id).catch(() => {});
  }
  saveIfFinished() {
    if (this.game.finished) upsertRecord({ id: this.id, date: this.started, online: Boolean(this.myID), game: this.game });
  }
  announce(darts) {
    if (!darts && this.live.unknown) return;
    const v = this.game.evaluate(darts ?? this.live.hits), key = JSON.stringify(v);
    if ((!darts && v.result === 'open') || key === this.announced) return;
    this.announced = key;
    sayVisit(v);
  }
}
