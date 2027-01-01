// Spielansicht. Handy und zweites Gerät zeichnen dieselbe Momentaufnahme.
import { hit, MISS, label, same, boardKind, setBoard } from './board.js';
import { playerStats } from './x01.js';
import { settings } from './store.js';
import { faceSVG, markOf, avatarHTML } from './face.js';

export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const one = n => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const STATES = { starting: 'Kamera liest die leere Scheibe', ready: 'Bereit', moving: 'Bewegung', blocked: 'Sicht verdeckt', rotated: 'Bild gedreht, bitte Spiel neu starten', failed: 'Erkennung gestoppt, App neu laden' };

export function snapshot(m, camera) {
  const g = m.game, p = m.preview, live = m.shown, last = g.visits.at(-1);
  const call = live.waiting ? 'Ein Feld fehlt noch' : live.pulled ? 'Gezogen, tippe auf Weiter' : p.result === 'bust' ? 'Überworfen' : p.result === 'checkout' ? 'Leg gewonnen!'
    : p.result === 'open' && m.checkout ? m.checkout.map(label).join('  ') : `${p.scored} Punkte`;
  return {
    board: boardKind(), visit: g.visits.length, title: `${g.rules.startScore} · Leg ${g.leg + 1}`, legsToWin: g.rules.legsToWin, camera: camera ?? null,
    players: g.players.map((pl, i) => {
      const on = i === g.current && !g.finished, s = playerStats([{ game: g }], new Set([pl.id]));
      return { id: pl.id, name: pl.name, on, legs: g.legsWon[i], rest: on && live.entries.length ? p.remaining : g.remaining[i],
        average: s.average, first9: s.first9, quote: s.tries ? s.legs / s.tries : null,
        visits: g.visits.filter(v => v.playerID === pl.id && v.leg === g.leg).slice(-6).reverse().map(v => v.scored) };
    }),
    auto: camera ? settings.autoNext : null,
    online: Boolean(m.myID), others: m.meta.others.map(o => o.id), cams: m.cams, asking: m.asking, onAir: Boolean(m.caster), hasCamera: Boolean(m.camera),
    thrower: g.finished ? null : g.currentPlayer.id, before: last?.playerID ?? null,
    gate: m.gate ? g.players.map(p => ({ id: p.id, name: p.name, ready: m.meta.ready.includes(p.id), me: p.id === m.myID })) : null,
    nextReady: m.meta.next ? m.meta.nextReady : null,
    message: m.message, finished: g.finished, aborted: m.aborted, sending: m.sending, myTurn: m.myTurn,
    winner: g.finished ? g.players[g.winner].name : null, waitFor: g.currentPlayer.name,
    last: last ? { darts: last.darts, scored: last.scored } : null,
    call, bust: p.result === 'bust', canAdd: m.canAdd, canCommit: m.canCommit, canUndo: m.canUndo,
    entries: live.entries.map(e => ({ hit: e.hit, certain: e.certain, alternatives: e.alternatives, tip: e.tip ? { x: e.tip.x, y: e.tip.y } : null })),
  };
}

// Wessen Kamera wird gezeigt? Die des Werfers, sonst die dessen, der zuletzt geworfen hat.
export function camOf(s) {
  const list = s?.cams ?? [], on = list.filter(c => c.cam);
  return [s?.thrower, s?.before].map(id => on.find(c => c.id === id)).find(Boolean) ?? on[0] ?? list.find(c => c.id === s.thrower) ?? list[0] ?? null;
}
// feed: Zustand der Verbindung zu einer Kamera. image: Kennung des Spielers -> geprüftes Profilbild oder null
export function playHTML(s, remote, image = () => null, feed = () => 'wait') {
  setBoard(s.board); // das zweite Gerät zeichnet dieselbe Bauart
  const players = `<div class="players n${Math.min(3, s.players.length)}">${s.players.map(p => `<div class="player ${p.on ? 'on' : ''}">
    <div class="who"><b>${image(p.id) ? avatarHTML(image(p.id), p.name) : ''}<u>${esc(p.name)}</u></b><span>Legs ${p.legs}/${s.legsToWin}<i> · Ø ${one(p.average)}</i></span></div><output>${p.rest}</output>
    <ol class="log" aria-label="Letzte Aufnahmen">${p.visits.map(v => `<li>${v}</li>`).join('') || '<li>–</li>'}</ol>
    <dl><div><dt>Schnitt</dt><dd>${one(p.average)}</dd></div><div><dt>First 9</dt><dd>${one(p.first9)}</dd></div><div><dt>Checkout</dt><dd>${p.quote === null ? '–' : Math.round(p.quote * 100) + ' %'}</dd></div></dl></div>`).join('')}</div>`;
  const note = s.message ? `<p class="warn">${esc(s.message)}</p>` : '';
  const mine = s.myTurn, shown = mine || s.entries.length ? s.entries : s.last?.darts.map(h => ({ hit: h })) ?? [];
  const face = faceSVG(shown.map(markOf), shown.length ? `Darts auf der Scheibe: ${shown.map(e => e.hit ? label(e.hit) : 'unbekannt').join(', ')}` : 'Leere Scheibe');
  const c = camOf(s);
  const room = c ? `<div class="slot" data-cam="${c.cam ?? ''}" data-name="${esc(c.name)}"><p>${c.cam ? { blocked: `Die Verbindung zur Kamera von ${esc(c.name)} klappt gerade nicht. Am besten sind beide im WLAN. Es wird weiter versucht.` }[feed(c.cam)] ?? `Verbinde mit der Kamera von ${esc(c.name)} …`
    : c.no === 'keine' ? `${esc(c.name)} spielt ohne Kamera.` : c.no ? `${esc(c.name)} zeigt die Kamera gerade nicht.` : `Warte, bis ${esc(c.name)} zustimmt …`}</p></div>` : '';
  const ask = s.asking?.length ? `<div class="ask"><p>${esc(s.asking.join(', '))} ${s.asking.length > 1 ? 'möchten' : 'möchte'} deine Kamera live sehen. Ohne Ton, und du kannst es jederzeit beenden.</p><div class="row"><button data-do="cam" data-arg="">Nein</button><button class="go" data-do="cam" data-arg="1">Kamera zeigen</button></div></div>` : '';
  const camera = s.online ? `<button class="camera ${s.onAir ? 'on' : ''}" data-do="cams" aria-label="${s.onAir ? 'Deine Kamera ist live' : 'Live-Kamera'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10a2 2 0 0 1 2 2v1.5l5-3v11l-5-3V16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" fill="currentColor"/></svg>${s.onAir ? 'Live' : ''}</button>` : '';
  const page = (call, rest) => `${players}<div class="faces ${room ? 'two' : ''}"><div class="plate">${face}</div>${room}${camera}</div><div class="stack end">${note}${ask}${call}${rest}</div>`;

  if (s.gate) {
    const open = s.gate.some(p => p.me && !p.ready);
    return page(`<div class="call">${open ? 'Bist du bereit?' : 'Warte auf die anderen …'}</div>`, `
      <div class="group">${s.gate.map(p => `<div><span class="who2">${avatarHTML(image(p.id), p.name)}${esc(p.name)}</span><b class="${p.ready ? 'yes' : 'no'}">${p.ready ? 'Bereit' : 'Noch nicht'}</b></div>`).join('')}</div>
      ${open ? `<button class="go big" data-do="ready" ${s.sending ? 'disabled' : ''}>Bereit</button>` : ''}`);
  }
  const again = s.nextReady?.length ? `<p class="center">${esc(s.nextReady.join(', '))} ${s.nextReady.length > 1 ? 'wollen' : 'will'} noch einmal spielen.</p>` : '';
  if (s.finished || s.aborted) return page(`<div class="call">${s.finished ? esc(s.winner) + ' gewinnt!' : 'Das Spiel wurde beendet.'}</div>${s.finished ? again : ''}`, `
    ${s.finished ? `<button class="go" data-do="again" ${s.sending ? 'disabled' : ''}>${again ? 'Bereit, noch einmal' : 'Noch einmal spielen'}</button>` : ''}
    ${s.finished && s.canUndo ? '<button data-do="undo">Letzte Aufnahme korrigieren</button>' : ''}
    ${remote ? '' : `<button class="${s.finished ? '' : 'go'}" data-do="close" ${s.sending ? 'disabled' : ''}>Fertig</button>`}`);

  if (!mine) return page(`<div class="call ${s.bust ? 'bust' : ''}">${esc(s.waitFor)}${s.entries.length ? ': ' + s.call : ' wirft …'}</div>`, `
    ${s.entries.length ? `<div class="darts">${[0, 1, 2].map(i => { const e = s.entries[i]; return `<div><div class="dart ${!e ? '' : e.hit ? 'set' : 'unknown'}">${e ? e.hit ? label(e.hit) : '?' : '–'}</div></div>`; }).join('')}</div>` : s.last ? `<p class="center">Zuletzt ${s.last.darts.map(label).join('  ')} = ${s.last.scored}</p>` : ''}
    ${s.canUndo ? '<button data-do="undo">Letzte Aufnahme zurücknehmen</button>' : ''}`);

  const darts = [0, 1, 2].map(i => {
    const e = s.entries[i], next = !e && i === s.entries.length && s.canAdd;
    const cls = !e ? '' : !e.hit ? 'unknown' : e.certain ? 'set' : 'unsure';
    const alts = e && !e.certain ? e.alternatives.slice(0, 2).map(h => `<button class="alt" data-do="alt" data-arg="${i},${h.number},${h.multiplier}">${label(h)}</button>`).join('') : '';
    return `<div><button class="dart ${cls}" data-do="dart" data-arg="${i}" ${e || next ? '' : 'disabled'} aria-label="Dart ${i + 1}: ${e ? e.hit ? label(e.hit) : 'unbekannt' : 'eingeben'}">${e ? e.hit ? label(e.hit) : '?' : next ? '+' : '–'}</button>${alts}</div>`;
  }).join('');
  return page(`<div class="call ${s.bust ? 'bust' : ''}">${s.call}</div>`, `<div class="darts">${darts}</div>
    ${s.auto === null ? '' : `<div class="seg auto">${[['1', 'Automatisch weiter'], ['', 'Manuell weiter']].map(([v, t]) => `<button data-do="auto" data-arg="${v}" aria-pressed="${s.auto === Boolean(v)}">${t}</button>`).join('')}</div>`}
    <div class="row"><button data-do="undo" ${s.canUndo ? '' : 'disabled'}>Rückgängig</button><button class="go" data-do="next" ${s.canCommit ? '' : 'disabled'}>Weiter</button></div>`);
}

// Tasten der Spielansicht. send bekommt {visit, do, ...}; visit verhindert, dass eine späte Eingabe die nächste Aufnahme trifft.
export function playActions(state, send, dialog, bind) {
  const go = (what, more) => send({ visit: state().visit, do: what, ...more });
  return {
    ready: () => go('ready'), again: () => go('again'), next: () => go('next'), undo: () => go('undo'),
    auto: v => go('auto', { on: Boolean(v) }), cam: v => go('cam', { on: Boolean(v) }), cams: () => cameras(dialog, bind, state(), go),
    alt: a => { const [i, n, m] = a.split(',').map(Number); go('set', { i, hit: hit(n, m) }); },
    dart: i => keypad(dialog, bind, state().entries[+i], (() => { const { visit } = state(); return (what, more) => send({ visit, do: what, i: +i, ...more }); })()),
  };
}

function cameras(dialog, bind, s, go) {
  const names = esc(s.players.filter(p => s.others.includes(p.id)).map(p => p.name).join(', '));
  dialog.innerHTML = `<div class="keys"><h2>Live-Kamera</h2><div class="group">
    <label>Kamera von ${names} ansehen<input type="checkbox" id="wants" ${s.cams ? 'checked' : ''}></label>
    ${s.hasCamera ? `<label>Meine Kamera zeigen<input type="checkbox" id="shows" ${s.onAir ? 'checked' : ''}></label>` : ''}</div>
    <p class="small">Zum Ansehen muss der andere zustimmen. Das Bild geht verschlüsselt direkt zwischen euren Geräten, ohne Ton, und wird nirgends gespeichert.</p>
    <button class="go" data-do="ok" autofocus>Fertig</button></div>`;
  bind(dialog, { ok: () => dialog.close() });
  dialog.querySelector('#wants').onchange = e => go('watch', { on: e.target.checked });
  if (s.hasCamera) dialog.querySelector('#shows').onchange = e => go('cam', { on: e.target.checked });
  dialog.onclose = null;
  dialog.showModal();
}

function keypad(dialog, bind, entry, go) {
  let mult = 1;
  const draw = () => {
    const key = (h, text = label(h)) => `<button data-do="pick" data-arg="${h.number},${h.multiplier}">${text}</button>`;
    dialog.innerHTML = `<div class="keys">
      ${entry?.alternatives.length ? `<p>Vielleicht</p><div class="grid three">${entry.alternatives.slice(0, 6).map(h => key(h)).join('')}</div>` : ''}
      <div class="seg">${['Einfach', 'Doppel', 'Triple'].map((t, i) => `<button data-do="mult" data-arg="${i + 1}" aria-pressed="${mult === i + 1}">${t}</button>`).join('')}</div>
      <div class="grid">${Array.from({ length: 20 }, (_, i) => key(hit(i + 1, mult))).join('')}</div>
      <div class="grid three">${key(MISS, 'Daneben')}${key(hit(25))}${key(hit(25, 2))}</div>
      <div class="row">${entry ? '<button data-do="remove">Dart entfernen</button>' : ''}<button data-do="cancel">Abbrechen</button></div></div>`;
    bind(dialog, {
      pick: a => { const [n, m] = a.split(',').map(Number); dialog.close(); go(entry ? 'set' : 'add', { hit: hit(n, m) }); },
      mult: m => { mult = +m; draw(); }, cancel: () => dialog.close(),
      remove: () => { dialog.close(); go('remove'); },
    });
  };
  draw();
  dialog.onclose = null;
  dialog.showModal();
}

// Führt eine Eingabe aus, egal von welchem Gerät. Fremde Daten werden geprüft.
export function perform(match, c) {
  if (!c) return;
  // Gelten unabhängig von der Aufnahme
  if (c.do === 'auto') { match.setAuto(c.on === true); return; }
  if (c.do === 'cam') { match.showCam(c.on === true); return; }
  if (c.do === 'watch') { match.watchCam(c.on === true); return; }
  if (c.visit !== match.game.visits.length) return;
  const h = c.hit && hit(c.hit.number, c.hit.multiplier), index = Number.isInteger(c.i) && c.i >= 0 && c.i < 3;
  const ok = h && (same(h, MISS) || (h.number === 25 && [1, 2].includes(h.multiplier)) || (Number.isInteger(h.number) && h.number >= 1 && h.number <= 20 && [1, 2, 3].includes(h.multiplier)));
  if (c.do === 'next') match.next();
  else if (c.do === 'undo') match.undo();
  else if (c.do === 'ready') match.ready();
  else if (c.do === 'again') match.again();
  else if (c.do === 'add' && ok) match.add(h);
  else if (c.do === 'set' && ok && index) match.set(c.i, h);
  else if (c.do === 'remove' && index && match.live.entries[c.i]) match.remove(c.i);
}
