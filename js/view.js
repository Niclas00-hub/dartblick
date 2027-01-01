// Spielansicht. Handy und zweites Gerät zeichnen dieselbe Momentaufnahme.
import { hit, MISS, label, same, boardKind, setBoard } from './board.js';
import { playerStats } from './x01.js';
import { faceSVG, markOf, avatarHTML } from './face.js';

export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const one = n => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const STATES = { starting: 'Kamera liest die leere Scheibe', ready: 'Bereit', moving: 'Bewegung', blocked: 'Sicht verdeckt', rotated: 'Bild gedreht, bitte Spiel neu starten', failed: 'Erkennung gestoppt, App neu laden' };

export function snapshot(m, camera) {
  const g = m.game, p = m.preview, live = m.live, last = g.visits.at(-1);
  const call = live.waiting ? 'Ein Feld fehlt noch' : p.result === 'bust' ? 'Überworfen' : p.result === 'checkout' ? 'Leg gewonnen!'
    : p.result === 'open' && m.checkout ? m.checkout.map(label).join('  ') : `${p.scored} Punkte`;
  return {
    board: boardKind(), visit: g.visits.length, title: `${g.rules.startScore} · Leg ${g.leg + 1}`, legsToWin: g.rules.legsToWin, camera: camera ?? null,
    players: g.players.map((pl, i) => {
      const on = i === g.current && !g.finished, s = playerStats([{ game: g }], new Set([pl.id]));
      return { id: pl.id, name: pl.name, on, legs: g.legsWon[i], rest: on && live.entries.length ? p.remaining : g.remaining[i],
        average: s.average, first9: s.first9, quote: s.tries ? s.legs / s.tries : null,
        visits: g.visits.filter(v => v.playerID === pl.id && v.leg === g.leg).slice(-6).reverse().map(v => v.scored) };
    }),
    gate: m.gate ? g.players.map(p => ({ id: p.id, name: p.name, ready: m.meta.ready.includes(p.id), me: p.id === m.myID })) : null,
    nextReady: m.meta.next ? m.meta.nextReady : null,
    message: m.message, finished: g.finished, aborted: m.aborted, sending: m.sending, myTurn: m.myTurn,
    winner: g.finished ? g.players[g.winner].name : null, waitFor: g.currentPlayer.name,
    last: last ? { darts: last.darts, scored: last.scored } : null,
    call, bust: p.result === 'bust', canAdd: m.canAdd, canCommit: m.canCommit, canUndo: m.canUndo,
    entries: live.entries.map(e => ({ hit: e.hit, certain: e.certain, alternatives: e.alternatives, tip: e.tip ? { x: e.tip.x, y: e.tip.y } : null })),
  };
}

// image: Kennung des Spielers -> geprüftes Profilbild oder null
export function playHTML(s, remote, image = () => null) {
  setBoard(s.board); // das zweite Gerät zeichnet dieselbe Bauart
  const players = `<div class="players n${Math.min(3, s.players.length)}">${s.players.map(p => `<div class="player ${p.on ? 'on' : ''}">
    <div class="who"><b>${image(p.id) ? avatarHTML(image(p.id), p.name) : ''}<u>${esc(p.name)}</u></b><span>Legs ${p.legs}/${s.legsToWin}<i> · Ø ${one(p.average)}</i></span></div><output>${p.rest}</output>
    <ol class="log" aria-label="Letzte Aufnahmen">${p.visits.map(v => `<li>${v}</li>`).join('') || '<li>–</li>'}</ol>
    <dl><div><dt>Schnitt</dt><dd>${one(p.average)}</dd></div><div><dt>First 9</dt><dd>${one(p.first9)}</dd></div><div><dt>Checkout</dt><dd>${p.quote === null ? '–' : Math.round(p.quote * 100) + ' %'}</dd></div></dl></div>`).join('')}</div>`;
  const note = s.message ? `<p class="warn">${esc(s.message)}</p>` : '';
  const mine = s.myTurn, shown = mine ? s.entries : s.last?.darts.map(h => ({ hit: h })) ?? [];
  const face = faceSVG(shown.map(markOf), shown.length ? `Darts auf der Scheibe: ${shown.map(e => e.hit ? label(e.hit) : 'unbekannt').join(', ')}` : 'Leere Scheibe');
  const page = (call, rest) => `${players}<div class="faces">${face}</div><div class="stack end">${note}${call}${rest}</div>`;

  if (s.gate) {
    const open = s.gate.some(p => p.me && !p.ready);
    return page(`<div class="call">${open ? 'Bist du bereit?' : 'Warte auf die anderen …'}</div>`, `
      <div class="group">${s.gate.map(p => `<div><span class="who2">${avatarHTML(image(p.id), p.name)}${esc(p.name)}</span><b class="${p.ready ? 'yes' : 'no'}">${p.ready ? 'Bereit' : 'Noch nicht'}</b></div>`).join('')}</div>
      ${open ? `<button class="go big" data-do="ready" ${s.sending ? 'disabled' : ''}>Bereit</button>` : ''}`);
  }
  const ask = s.nextReady?.length ? `<p class="center">${esc(s.nextReady.join(', '))} ${s.nextReady.length > 1 ? 'wollen' : 'will'} noch einmal spielen.</p>` : '';
  if (s.finished || s.aborted) return page(`<div class="call">${s.finished ? esc(s.winner) + ' gewinnt!' : 'Das Spiel wurde beendet.'}</div>${s.finished ? ask : ''}`, `
    ${s.finished ? `<button class="go" data-do="again" ${s.sending ? 'disabled' : ''}>${ask ? 'Bereit, noch einmal' : 'Noch einmal spielen'}</button>` : ''}
    ${s.finished && s.canUndo ? '<button data-do="undo">Letzte Aufnahme korrigieren</button>' : ''}
    ${remote ? '' : `<button class="${s.finished ? '' : 'go'}" data-do="close" ${s.sending ? 'disabled' : ''}>Fertig</button>`}`);

  if (!mine) return page(`<div class="call">${esc(s.waitFor)} wirft …</div>`, `
    ${s.last ? `<p class="center">Zuletzt ${s.last.darts.map(label).join('  ')} = ${s.last.scored}</p>` : ''}
    ${s.canUndo ? '<button data-do="undo">Letzte Aufnahme zurücknehmen</button>' : ''}`);

  const darts = [0, 1, 2].map(i => {
    const e = s.entries[i], next = !e && i === s.entries.length && s.canAdd;
    const cls = !e ? '' : !e.hit ? 'unknown' : e.certain ? 'set' : 'unsure';
    const alts = e && !e.certain ? e.alternatives.slice(0, 2).map(h => `<button class="alt" data-do="alt" data-arg="${i},${h.number},${h.multiplier}">${label(h)}</button>`).join('') : '';
    return `<div><button class="dart ${cls}" data-do="dart" data-arg="${i}" ${e || next ? '' : 'disabled'} aria-label="Dart ${i + 1}: ${e ? e.hit ? label(e.hit) : 'unbekannt' : 'eingeben'}">${e ? e.hit ? label(e.hit) : '?' : next ? '+' : '–'}</button>${alts}</div>`;
  }).join('');
  return page(`<div class="call ${s.bust ? 'bust' : ''}">${s.call}</div>`, `<div class="darts">${darts}</div>
    <div class="row"><button data-do="undo" ${s.canUndo ? '' : 'disabled'}>Rückgängig</button><button class="go" data-do="next" ${s.canCommit ? '' : 'disabled'}>Weiter</button></div>`);
}

// Tasten der Spielansicht. send bekommt {visit, do, ...}; visit verhindert, dass eine späte Eingabe die nächste Aufnahme trifft.
export function playActions(state, send, dialog, bind) {
  const go = (what, more) => send({ visit: state().visit, do: what, ...more });
  return {
    ready: () => go('ready'), again: () => go('again'), next: () => go('next'), undo: () => go('undo'),
    alt: a => { const [i, n, m] = a.split(',').map(Number); go('set', { i, hit: hit(n, m) }); },
    dart: i => keypad(dialog, bind, state().entries[+i], (() => { const { visit } = state(); return (what, more) => send({ visit, do: what, i: +i, ...more }); })()),
  };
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
  if (!c || c.visit !== match.game.visits.length) return;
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
