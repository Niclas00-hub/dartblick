import { hit, MISS, label } from './board.js';
import { playerStats } from './x01.js';
import { Camera } from './camera.js';
import { setupCamera } from './setup.js';
import { Match } from './match.js';
import { online, onlineReady } from './online.js';
import { summary, share } from './log.js';
import { settings, saveSettings, me, myIDs, guest, records } from './store.js';

const app = document.getElementById('app'), dialog = document.getElementById('dialog');
const $ = s => app.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const one = n => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
let screen = 0; // steigt bei jedem Wechsel, damit alte Abfragen nichts mehr zeichnen

function show(html, actions = {}) {
  app.innerHTML = html;
  scrollTo(0, 0);
  bind(app, actions);
  return ++screen;
}
function bind(root, actions) {
  root.querySelectorAll('[data-do]').forEach(b => { b.onclick = () => actions[b.dataset.do]?.(b.dataset.arg, b); });
}
const head = title => `<div class="head"><button data-do="home" aria-label="Zurück">‹</button><h1>${title}</h1></div>`;
function ask(title, text, yes, danger) {
  dialog.innerHTML = `<form method="dialog"><h2>${title}</h2><p>${esc(text)}</p><div class="row">${yes ? '<button value="no">Abbrechen</button>' : ''}<button value="yes" class="${danger ? '' : 'go'}">${yes ?? 'OK'}</button></div></form>`;
  dialog.showModal();
  return new Promise(r => { dialog.onclose = () => r(dialog.returnValue === 'yes'); dialog.returnValue = ''; });
}

// ---------------------------------------------------------------- Start

const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const isIOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function home() {
  show(`
    <h1>Dartblick</h1>
    ${isIOS && !standalone ? '<p class="warn">Zuerst installieren: In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Name und Statistik aus Safari werden nicht übernommen.</p>' : ''}
    <label class="stack"><h2>Dein Name</h2><input type="text" id="name" maxlength="24" autocomplete="nickname" value="${esc(settings.name)}"></label>
    <div class="stack menu">
      <button class="go" data-do="local">An einer Scheibe spielen</button>
      <button data-do="online">Online spielen</button>
      <button data-do="stats">Statistik und Bestenliste</button>
    </div>
    <div class="group">
      <label>Kamera erkennt die Darts<input type="checkbox" data-set="useCamera" ${settings.useCamera ? 'checked' : ''}></label>
      <label>Punkte ansagen<input type="checkbox" data-set="announce" ${settings.announce ? 'checked' : ''}></label>
    </div>
    <div id="data" class="stack" hidden><button data-do="share"></button><p class="small">Enthält Bilder deiner Scheibe vor und nach den letzten Würfen. Damit lässt sich die Erkennung verbessern. Ohne Teilen bleibt alles auf dem Handy.</p></div>`, {
    local, online: onlineScreen, stats: () => stats(),
    share: () => share().catch(e => { if (e.name !== 'AbortError') ask('Teilen hat nicht geklappt', e.message); }),
  });
  const at = screen;
  summary().then(n => {
    if (at !== screen || !n.all) return;
    $('#data').hidden = false;
    $('#data button').textContent = `Testdaten teilen (${n.all} ${n.all === 1 ? 'Wurf' : 'Würfe'}, ${n.fixed} korrigiert)`;
  });
  $('#name').oninput = e => { settings.name = e.target.value; saveSettings(); };
  app.querySelectorAll('[data-set]').forEach(i => { i.onchange = () => { settings[i.dataset.set] = i.checked; saveSettings(); }; });
}

const rulesHTML = () => {
  const r = settings.rules;
  return `<h2>Regeln</h2><div class="group">
    <div>Punkte<div class="seg">${[301, 501].map(n => `<button data-do="score" data-arg="${n}" aria-pressed="${r.startScore === n}">${n}</button>`).join('')}</div></div>
    <label>Double Out<input type="checkbox" id="double" ${r.doubleOut ? 'checked' : ''}></label>
    <div>Legs zum Sieg<div class="stepper"><button data-do="legs" data-arg="-1" aria-label="Weniger">−</button><output>${r.legsToWin}</output><button data-do="legs" data-arg="1" aria-label="Mehr">+</button></div></div>
  </div>`;
};
const ruleActions = redraw => ({
  score: n => { settings.rules.startScore = +n; saveSettings(); redraw(); },
  legs: d => { settings.rules.legsToWin = Math.min(11, Math.max(1, settings.rules.legsToWin + +d)); saveSettings(); redraw(); },
});
const bindDouble = () => { $('#double').onchange = e => { settings.rules.doubleOut = e.target.checked; saveSettings(); }; };

function local() {
  show(`${head('Neues Spiel')}
    <h2>Spieler</h2>
    <div class="group"><div>${esc(me().name)}</div>${settings.guests.map((g, i) => `<div>${esc(g)}<button data-do="remove" data-arg="${i}" class="link">Entfernen</button></div>`).join('')}</div>
    ${settings.guests.length < 5 ? '<form class="row" id="add" style="grid-auto-columns:auto;grid-template-columns:1fr auto"><input type="text" maxlength="24" placeholder="Mitspieler" aria-label="Name des Mitspielers"><button>Hinzufügen</button></form>' : ''}
    ${rulesHTML()}
    <button class="go end" data-do="start">Spiel starten</button>`, {
    home, ...ruleActions(local),
    remove: i => { settings.guests.splice(+i, 1); saveSettings(); local(); },
    start: () => play({ players: [me(), ...settings.guests.map(guest)], rules: { ...settings.rules } }),
  });
  bindDouble();
  if ($('#add')) $('#add').onsubmit = e => {
    e.preventDefault();
    const n = $('#add input').value.trim();
    if (!n || settings.guests.some(g => g.toLowerCase() === n.toLowerCase())) return;
    settings.guests.push(n); saveSettings(); local();
  };
}

// ---------------------------------------------------------------- Spiel

const STATES = { starting: 'Kamera liest die leere Scheibe', ready: 'Bereit', moving: 'Bewegung', blocked: 'Sicht verdeckt', rotated: 'Bild gedreht, bitte Spiel neu starten', failed: 'Erkennung gestoppt, App neu laden' };

async function play(options) {
  show('');
  let camera = null, view = null;
  const match = new Match(options, () => view?.());
  // Der Bildschirm bleibt an, solange gespielt wird.
  let wake = null;
  const keepAwake = async () => { if (!document.hidden) wake = await navigator.wakeLock?.request('screen').catch(() => null); };
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
  const close = () => {
    match.close(); camera?.stop();
    document.removeEventListener('visibilitychange', keepAwake);
    wake?.release();
    home();
  };

  let calibration = null;
  if (settings.useCamera) {
    const video = document.createElement('video');
    Object.assign(video, { muted: true, playsInline: true, autoplay: true });
    video.setAttribute('playsinline', '');
    camera = new Camera(video);
    calibration = await setupCamera(app, camera);
    if (!calibration) { camera.stop(); camera = null; }
  }

  const rules = match.game.rules;
  show(`<div class="bar"><button data-do="leave" aria-label="Spiel verlassen">✕</button><div class="title" id="title"></div></div>
    ${camera ? '<div class="cam"><div class="thumb"></div><div class="state" aria-live="polite"></div><button data-do="reread">Neu einlesen</button></div>' : ''}
    <div id="play"></div>`, {
    leave: async () => {
      if (match.game.finished || match.aborted || await ask('Spiel verlassen?', match.myID ? 'Das Online-Spiel wird für alle beendet.' : 'Der Spielstand geht verloren.', 'Verlassen', true)) close();
    },
    reread: async () => { if (await ask('Leere Scheibe neu einlesen?', 'Zieh vorher alle Darts.', 'Einlesen')) camera.reread(); },
  });
  if (camera) {
    $('.thumb').append(camera.video);
    camera.video.play().catch(() => {});
    match.camera = camera;
    camera.detect(calibration, {
      onEvent: e => match.handle(e),
      onState: s => { const el = $('.cam .state'); if (el) { el.textContent = STATES[s]; el.dataset.s = s; } },
    });
  }

  const actions = {
    next: () => match.next(), undo: () => match.undo(), close,
    alt: (arg) => { const [i, n, m] = arg.split(',').map(Number); match.set(i, hit(n, m)); },
    dart: i => keypad(match, +i),
  };
  view = () => {
    if (!match.game.finished) camera?.setPlayer(match.game.currentPlayer.id);
    $('#title').textContent = `${rules.startScore} · Leg ${match.game.leg + 1}`;
    const el = $('#play');
    el.innerHTML = playHTML(match, Boolean(camera));
    bind(el, actions);
  };
  view();
}

function playHTML(m, hasCamera) {
  const g = m.game, live = m.live, p = m.preview;
  const players = g.players.map((pl, i) => {
    const on = i === g.current && !g.finished, s = playerStats([{ game: g }], new Set([pl.id]));
    return `<div class="player ${on ? 'on' : ''}"><div><b>${esc(pl.name)}</b><span>Legs ${g.legsWon[i]}/${g.rules.legsToWin} · Ø ${one(s.average)}</span></div><output>${on && live.entries.length ? p.remaining : g.remaining[i]}</output></div>`;
  }).join('');
  const note = m.message ? `<p class="warn">${esc(m.message)}</p>` : '';
  const top = `<div class="stack ${g.players.length <= 2 ? 'two' : ''}">${players}</div>${note}`;

  if (g.finished || m.aborted) return `${top}<div class="stack end">
    <div class="call">${g.finished ? esc(g.players[g.winner].name) + ' gewinnt!' : 'Das Spiel wurde beendet.'}</div>
    ${g.finished && m.canUndo ? '<button data-do="undo">Letzte Aufnahme korrigieren</button>' : ''}
    <button class="go" data-do="close" ${m.sending ? 'disabled' : ''}>Fertig</button></div>`;

  if (!m.myTurn) {
    const last = g.visits.at(-1);
    return `${top}<div class="stack end"><div class="call">${esc(g.currentPlayer.name)} wirft …</div>
      ${last ? `<p style="text-align:center">Zuletzt ${last.darts.map(label).join('  ')} = ${last.scored}</p>` : ''}
      ${m.canUndo ? '<button data-do="undo">Letzte Aufnahme zurücknehmen</button>' : ''}</div>`;
  }

  const call = live.waiting ? 'Ein Feld fehlt noch' : p.result === 'bust' ? 'Überworfen' : p.result === 'checkout' ? 'Leg gewonnen!'
    : p.result === 'open' && m.checkout ? m.checkout.map(label).join('  ') : `${p.scored} Punkte`;
  const darts = [0, 1, 2].map(i => {
    const e = live.entries[i], next = !e && i === live.entries.length && m.canAdd;
    const cls = !e ? '' : !e.hit ? 'unknown' : e.certain ? 'set' : 'unsure';
    const alts = e && !e.certain ? e.alternatives.slice(0, 2).map(h => `<button class="alt" data-do="alt" data-arg="${i},${h.number},${h.multiplier}">${label(h)}</button>`).join('') : '';
    return `<div><button class="dart ${cls}" data-do="dart" data-arg="${i}" ${e || next ? '' : 'disabled'} aria-label="Dart ${i + 1}: ${e ? e.hit ? label(e.hit) : 'unbekannt' : 'eingeben'}">${e ? e.hit ? label(e.hit) : '?' : next ? '+' : '–'}</button>${alts}</div>`;
  }).join('');
  return `${top}<div class="stack end"><div class="call ${p.result === 'bust' ? 'bust' : ''}">${call}</div><div class="darts">${darts}</div>
    <div class="row"><button data-do="undo" ${m.canUndo ? '' : 'disabled'}>Rückgängig</button><button class="go" data-do="next" ${m.canCommit ? '' : 'disabled'}>Weiter</button></div>
    <p class="small">${hasCamera ? 'Tippe auf einen Dart, um ihn zu ändern. Nach dem Ziehen geht es von selbst weiter.' : 'Tippe auf ein Feld, um den Wurf einzugeben.'}</p></div>`;
}

function keypad(match, index) {
  const entry = match.live.entries[index];
  let mult = 1;
  const pick = h => { dialog.close(); entry ? match.set(index, h) : match.add(h); };
  const draw = () => {
    const key = (h, text = label(h)) => `<button data-do="pick" data-arg="${h.number},${h.multiplier}">${text}</button>`;
    dialog.innerHTML = `<div class="keys">
      ${entry?.alternatives.length ? `<p>Vielleicht</p><div class="grid three">${entry.alternatives.map(h => key(h)).join('')}</div>` : ''}
      <div class="seg">${['Einfach', 'Doppel', 'Triple'].map((t, i) => `<button data-do="mult" data-arg="${i + 1}" aria-pressed="${mult === i + 1}">${t}</button>`).join('')}</div>
      <div class="grid">${Array.from({ length: 20 }, (_, i) => key(hit(i + 1, mult))).join('')}</div>
      <div class="grid three">${key(MISS, 'Daneben')}${key(hit(25))}${key(hit(25, 2))}</div>
      <div class="row">${entry ? '<button data-do="remove">Dart entfernen</button>' : ''}<button data-do="cancel">Abbrechen</button></div></div>`;
    bind(dialog, {
      pick: a => { const [n, m] = a.split(',').map(Number); pick(hit(n, m)); },
      mult: m => { mult = +m; draw(); }, cancel: () => dialog.close(),
      remove: () => { dialog.close(); match.remove(index); },
    });
  };
  draw();
  dialog.onclose = null;
  dialog.showModal();
}

// ---------------------------------------------------------------- Online

function onlineScreen() {
  if (!onlineReady) {
    show(`${head('Online')}<p>Online-Spiele sind noch nicht eingerichtet. Trage dafür die Supabase-Zugangsdaten in <b>config.js</b> ein, die Anleitung steht in der README.</p>`, { home });
    return;
  }
  if (!settings.name.trim()) {
    show(`${head('Online')}<p>Trage zuerst auf der Startseite deinen Namen ein, damit deine Freunde dich erkennen.</p><button class="go" data-do="home">Zur Startseite</button>`, { home });
    return;
  }
  const run = async f => {
    app.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const at = screen;
    try {
      settings.onlineID = await online.userID(); saveSettings();
      await online.setName(settings.name.trim());
      const m = await f();
      if (at === screen) lobby(m);
    } catch (e) {
      if (at !== screen) return;
      onlineScreen();
      ask('Das hat nicht geklappt', e.message);
    }
  };
  show(`${head('Online')}
    <h2>Spiel beitreten</h2>
    <form class="row" id="join" style="grid-auto-columns:auto;grid-template-columns:1fr auto"><input type="text" maxlength="8" placeholder="Code, z. B. K7PQ2" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" aria-label="Spielcode"><button>Beitreten</button></form>
    ${rulesHTML()}
    <button class="go end" data-do="create">Neues Online-Spiel erstellen</button>`,
  { home, ...ruleActions(onlineScreen), create: () => run(() => online.create(settings.rules)) });
  bindDouble();
  $('#join').onsubmit = e => { e.preventDefault(); const c = $('#join input').value.trim(); if (c) run(() => online.join(c)); };
}

function lobby(m) {
  if (m.status === 'playing') { play({ remote: m, myID: settings.onlineID }); return; }
  if (m.status !== 'waiting') { onlineScreen(); ask('Spiel beendet', 'Das Spiel ist schon beendet.'); return; }
  const host = m.hostID === settings.onlineID, text = `Spiel mit mir Darts in Dartblick. Code: ${m.code}`;
  const at = show(`<h1>Spielcode</h1><div class="code">${esc(m.code)}</div>
    <button data-do="share">Code teilen</button>
    <div class="group" id="players"></div>
    <p>${m.startScore} · ${m.doubleOut ? 'Double Out' : 'Single Out'} · Legs zum Sieg: ${m.legsToWin}</p>
    <div class="stack end">${host ? '<button class="go" data-do="start">Spiel starten</button>' : '<p>Warte, bis das Spiel gestartet wird …</p>'}<button data-do="leave">Verlassen</button></div>`, {
    share: async (_, b) => {
      if (navigator.share) { navigator.share({ text }).catch(() => {}); return; }
      try { await navigator.clipboard.writeText(text); b.textContent = 'Kopiert'; } catch { b.textContent = m.code; }
    },
    start: async (_, b) => {
      b.disabled = true;
      try { const fresh = await online.start(m.id); if (at === screen) lobby(fresh); } catch (e) { b.disabled = false; ask('Das hat nicht geklappt', e.message); }
    },
    leave: () => { online.leave(m.id).catch(() => {}); onlineScreen(); },
  });
  const players = fresh => {
    $('#players').innerHTML = fresh.players.map(p => `<div>${esc(p.name)}</div>`).join('');
    if (host) $('[data-do=start]').disabled = fresh.players.length < 2;
  };
  players(m);
  (async function poll() {
    await new Promise(r => setTimeout(r, 2000));
    if (at !== screen) return;
    try {
      const fresh = await online.get(m.id);
      if (at !== screen) return;
      if (fresh.status !== 'waiting') { lobby(fresh); return; }
      players(fresh);
    } catch { /* nächster Versuch folgt */ }
    poll();
  })();
}

// ---------------------------------------------------------------- Statistik

function stats(who = '', tab = 'me') {
  const seg = `${head('Statistik')}<div class="seg"><button data-do="tab" data-arg="me" aria-pressed="${tab === 'me'}">Statistik</button><button data-do="tab" data-arg="board" aria-pressed="${tab === 'board'}">Bestenliste</button></div>`;
  const actions = { home, tab: t => stats('', t) };
  if (tab === 'board') {
    const at = show(`${seg}<div id="board"><p>Lädt …</p></div>`, actions);
    if (!onlineReady) { $('#board').innerHTML = '<p>Die Bestenliste zählt Online-Spiele. Die sind noch nicht eingerichtet.</p>'; return; }
    online.leaderboard().then(rows => {
      if (at !== screen) return;
      $('#board').innerHTML = rows.length ? `<div class="group">${rows.map((r, i) => `<div><span class="rank">${i + 1}</span><div class="grow"><b>${esc(r.name)}</b><p class="small">${r.wins} von ${r.matches} gewonnen · 180er: ${r.s180} · Checkout: ${r.highestCheckout}</p></div><span class="num">Ø ${one(r.average)}</span></div>`).join('')}</div>`
        : '<p>Noch keine beendeten Online-Spiele.</p>';
    }, e => { if (at === screen) $('#board').innerHTML = `<p class="warn">${esc(e.message)}</p>`; });
    return;
  }
  const guests = new Map(records.flatMap(r => r.game.players).filter(p => p.id.startsWith('gast:')).map(p => [p.id, p.name]));
  const ids = who ? new Set([who]) : myIDs(), mine = records.filter(r => r.game.players.some(p => ids.has(p.id)));
  const s = playerStats(mine, ids), row = (a, b) => `<div>${a}<span class="num">${b}</span></div>`;
  const pick = guests.size ? `<label class="group"><span>Spieler<select id="who"><option value="">${esc(me().name)}</option>${[...guests].map(([id, n]) => `<option value="${esc(id)}" ${id === who ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></span></label>` : '';
  show(`${seg}${pick}${!mine.length ? '<p>Nach dem ersten beendeten Spiel stehen hier deine Werte.</p>' : `
    <div class="group">${row('3-Dart-Average', one(s.average))}${row('First-9-Average', one(s.first9))}${row('Spiele / Siege', `${s.matches} / ${s.wins}`)}${row('Höchster Checkout', s.highCheckout || '–')}${row('Bestes Leg', s.bestLeg ? s.bestLeg + ' Darts' : '–')}${row('180er', s.s180)}${row('140+ / 100+', `${s.s140} / ${s.s100}`)}</div>
    ${mine.length > 1 ? `<h2>Average der letzten Spiele</h2>${chart(mine.slice(-20).map(r => playerStats([r], ids).average))}` : ''}
    <h2>Letzte Spiele</h2><div class="group">${mine.slice(-20).reverse().map(r => `<div><div class="grow"><b>${r.game.players.map((p, i) => `${esc(p.name)} ${r.game.legsWon[i]}`).join(' : ')}</b><p class="small">${new Date(r.date).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })} · ${r.game.rules.startScore}${r.online ? ' · online' : ''}</p></div></div>`).join('')}</div>`}`, actions);
  if ($('#who')) $('#who').onchange = e => stats(e.target.value);
}

function chart(v) {
  const lo = Math.floor(Math.min(...v) / 10) * 10, hi = Math.max(lo + 10, Math.ceil(Math.max(...v) / 10) * 10);
  const x = i => 34 + i * 316 / (v.length - 1), y = q => 140 - (q - lo) / (hi - lo) * 125;
  return `<svg class="chart" viewBox="0 0 360 156" role="img" aria-label="Average von ${one(v[0])} bis zuletzt ${one(v.at(-1))}">
    ${[lo, (lo + hi) / 2, hi].map(q => `<line x1="34" x2="350" y1="${y(q)}" y2="${y(q)}" stroke="#35383c"/><text x="28" y="${y(q) + 4}" text-anchor="end" font-size="12" fill="#a9a595">${q}</text>`).join('')}
    <polyline points="${v.map((q, i) => `${x(i)},${y(q)}`).join(' ')}" fill="none" stroke="#f2e6c7" stroke-width="2"/>${v.map((q, i) => `<circle cx="${x(i)}" cy="${y(q)}" r="3.5" fill="#f2e6c7"/>`).join('')}</svg>`;
}

navigator.serviceWorker?.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
home();
