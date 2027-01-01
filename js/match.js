import { X01 } from './x01.js';
import { LiveVisit } from './live.js';
import { checkout } from './checkout.js';
import { online, gameOf } from './online.js';
import { say } from './speech.js';
import { record, correct, name } from './log.js';
import { upsertRecord, removeRecord, settings, saveSettings } from './store.js';
import { Caster, isCamID } from './cam.js';
import { hit } from './board.js';

const wait = s => new Promise(r => setTimeout(r, s * 1000));

const sayVisit = v => say(v.result === 'bust' ? 'Überworfen' : v.result === 'checkout' ? `${v.scored}. Leg gewonnen!` : `${v.scored}`);

// Was neben dem Spielstand online dazugehört: Wer ist bereit, will jemand eine Revanche?
// Von den anderen außerdem: was sie gerade werfen, ob sie Kamerabilder sehen wollen und ob sie ihres zeigen.
const metaOf = (m, myID) => ({ others: m ? m.players.filter(p => p.id !== myID).map(p => ({ id: p.id, name: p.name, live: p.live ?? null, wants: Boolean(p.wants), cam: p.cam ?? null })) : [], ready: m ? m.players.filter(p => p.ready).map(p => p.id) : [], next: m?.next ?? null, nextReady: m?.nextReady ?? [] });

// Ein laufendes Spiel, lokal oder online. onChange zeichnet die Ansicht neu.
export class Match {
  constructor({ players, rules, remote, myID }, onChange) {
    this.id = remote?.id ?? crypto.randomUUID();
    this.game = remote ? gameOf(remote) : new X01(players, rules);
    this.myID = myID ?? null; // gesetzt = online
    this.meta = metaOf(remote, this.myID);
    this.live = new LiveVisit();
    this.started = Date.now();
    this.onChange = () => { onChange(); this.share(); };
    this.cam = { wants: false, show: null }; // show: Kennung der eigenen Kamera, 'nein', 'keine' oder noch nicht entschieden
    this.message = null; this.sending = false; this.aborted = false;
    this.announced = null; this.revision = 0; this.open = true;
    if (this.myID) this.sync();
  }
  // Online geht es erst los, wenn alle auf „Bereit“ getippt haben.
  get gate() { return Boolean(this.myID) && !this.aborted && !this.game.visits.length && this.game.players.some(p => !this.meta.ready.includes(p.id)); }
  get myTurn() { return !this.gate && !this.game.finished && !this.aborted && (!this.myID || this.game.currentPlayer.id === this.myID); }
  // Was gerade auf der Scheibe steckt: die eigene Aufnahme oder die des anderen, der online wirft.
  get shown() {
    const p = this.game.currentPlayer, live = !this.myTurn && this.myID && !this.gate && !this.game.finished && this.meta.others.find(o => o.id === p.id)?.live;
    if (!live || live.seq !== this.game.visits.length || !Array.isArray(live.darts)) return this.live;
    const v = new LiveVisit(), num = (q, lo, hi) => Number.isFinite(q) && q >= lo && q <= hi;
    v.entries = live.darts.slice(0, 3).map(d => ({ hit: num(d?.n, 0, 25) && num(d.m, 1, 3) ? hit(d.n, d.m) : null, alternatives: [], certain: true,
      tip: num(d?.x, -400, 400) && num(d?.y, -400, 400) ? { x: d.x, y: d.y } : null }));
    return v;
  }
  get preview() { return this.game.evaluate(this.shown.hits); }
  get canAdd() { return this.myTurn && !this.sending && this.live.canAdd(this.game); }
  get canCommit() { return this.myTurn && !this.sending && this.live.entries.length > 0 && !this.live.unknown; }
  get canUndo() {
    const last = this.game.visits.at(-1);
    return Boolean(last) && !this.sending && !this.aborted && !this.meta.next && (!this.myID || last.playerID === this.myID);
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
    const darts = this.live.handle(event, this.game, settings.autoNext);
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
    if (settings.autoNext) this.camera?.views().then(d => { if (d?.views) record(crypto.randomUUID(), d.views, { kind: 'next', found: null, tip: null, pose: d.pose }); });
    this.commit(this.live.finish());
    this.onChange();
  }

  setAuto(on) {
    settings.autoNext = on; saveSettings();
    const darts = on && this.live.pulled && this.myTurn && !this.sending ? this.live.finish() : null; // schon gezogen
    if (darts) this.commit(darts); else if (on && this.live.pulled) this.live.waiting = true;
    this.onChange();
  }

  // Schickt die laufende Aufnahme an die Mitspieler. Immer nur der neueste Stand, ein verlorener kommt mit dem nächsten.
  async share() {
    if (!this.myID || !this.myTurn || this.sharing || !this.open) return;
    const seq = this.game.visits.length, darts = this.live.entries.map(e => ({ n: e.hit?.number ?? null, m: e.hit?.multiplier ?? null, x: e.tip ? Math.round(e.tip.x * 10) / 10 : null, y: e.tip ? Math.round(e.tip.y * 10) / 10 : null }));
    const now = JSON.stringify([this.id, seq, darts]);
    if (now === this.shared || (!darts.length && !this.shared?.startsWith(JSON.stringify([this.id, seq]).slice(0, -1)))) return;
    this.sharing = true;
    try { await online.live(this.id, seq, darts); this.shared = now; } catch { await wait(2); }
    this.sharing = false;
    this.share();
  }
  // Eigene Kamera zeigen oder nicht mehr zeigen, und die der anderen ansehen wollen
  showCam(on) {
    if (!this.myID) return;
    this.caster?.close(); this.caster = null;
    if (on && this.camera) this.caster = new Caster(this.camera);
    this.cam.show = this.caster?.id ?? (this.camera ? 'nein' : 'keine');
    this.tellCam(); this.onChange();
  }
  watchCam(on) { if (this.myID) { this.cam.wants = on; this.tellCam(); this.onChange(); } }
  async tellCam() {
    const turn = this.camTurn = (this.camTurn ?? 0) + 1, id = this.id;
    while (this.open && turn === this.camTurn && id === this.id) {
      try { await online.cam(id, this.cam.wants, this.cam.show); return; } catch { await wait(3); }
    }
  }
  get cams() { return this.cam.wants ? this.meta.others.map(o => ({ id: o.id, name: o.name, cam: isCamID(o.cam) ? o.cam : null, no: o.cam === 'nein' || o.cam === 'keine' ? o.cam : null })) : null; }
  // Wer möchte meine Kamera sehen, ohne dass ich schon geantwortet habe?
  get asking() { return this.camera && this.cam.show === null ? this.meta.others.filter(o => o.wants).map(o => o.name) : []; }

  async ready() { if (this.gate && !this.meta.ready.includes(this.myID)) await this.call(() => online.ready(this.id)); }
  // Noch ein Spiel mit denselben Spielern und Regeln, der Nächste beginnt.
  async again() {
    if (!this.game.finished || this.sending) return;
    if (this.myID) { await this.call(() => online.rematch(this.id)); return; }
    const [first, ...rest] = this.game.players;
    this.id = crypto.randomUUID(); this.game = new X01([...rest, first], this.game.rules);
    this.fresh();
    this.starts(); this.onChange();
  }
  fresh() { this.live = new LiveVisit(); this.started = Date.now(); this.announced = null; this.message = null; }
  starts() { if (this.game.players.length > 1) say(`${this.game.currentPlayer.name} beginnt`); }
  async call(f) {
    if (this.sending) return;
    this.sending = true; this.message = null; this.revision++; this.onChange();
    try { const m = await f(); if (this.open) this.take(m); } catch (e) { this.message = e.message; }
    this.sending = false;
    if (this.open) this.onChange();
  }
  take(m) {
    const gate = this.gate, other = m.id !== this.id;
    if (other) { this.id = m.id; this.game = gameOf(m); this.fresh(); if (this.cam.wants || this.cam.show) this.tellCam(); }
    this.meta = metaOf(m, this.myID); this.aborted = m.status === 'aborted';
    if ((gate || other) && !this.gate && !this.aborted && !this.game.visits.length) this.starts();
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
      await wait(this.myTurn || this.game.finished ? 1.5 : 0.8); // beim Zusehen öfter
      if (!this.open || this.sending || document.hidden) continue;
      const before = this.revision;
      try {
        const m = await online.get(this.id);
        if (before !== this.revision || this.sending || !this.open) continue;
        const fresh = gameOf(m), old = this.game, aborted = m.status === 'aborted';
        const changed = JSON.stringify(fresh) !== JSON.stringify(old), news = JSON.stringify(metaOf(m, this.myID)) !== JSON.stringify(this.meta);
        if (!changed && !news && aborted === this.aborted && !this.message) continue;
        this.take(m); this.message = null;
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
    this.caster?.close(); this.caster = null;
    window.speechSynthesis?.cancel();
    if (this.myID && !this.aborted) online.leave(this.id).catch(() => {});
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
