import { playerStats } from './x01.js';
import { setBoard } from './board.js';
import { Camera } from './camera.js';
import { setupCamera } from './setup.js';
import { Match } from './match.js';
import { esc, one, STATES, snapshot, playHTML, playActions, perform } from './view.js';
import { Host, Display, newLinkID, qrSVG } from './link.js';
import { Watcher } from './cam.js';
import { scan, linkID } from './scan.js';
import { online, onlineReady } from './online.js';
import { speak, unlock, speakVia } from './speech.js';
import { avatarHTML } from './face.js';
import { screens } from './profile.js';
import { canInstall, guideHTML, invite, copy } from './install.js';
import { avatarOf, fetchPeople, safeImage, signedIn, sync } from './account.js';
import { summary, share } from './log.js';
import { settings, saveSettings, me, myIDs, guest, records } from './store.js';

const app = document.getElementById('app'), dialog = document.getElementById('dialog');
const $ = s => app.querySelector(s);
let screen = 0; // steigt bei jedem Wechsel, damit alte Abfragen nichts mehr zeichnen

function show(html, actions = {}) {
  app.innerHTML = html;
  app.className = '';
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

const { profile, accountScreen, person } = screens({ $, head, ask, dialog, home: () => home(),
  show: (...a) => { const at = show(...a); return () => at === screen; } });

// ---------------------------------------------------------------- Start

// Android bietet die Installation von sich aus an, der Knopf löst sie aus.
let installer = null;
const install = () => installer?.prompt();
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if ($('.intro')) welcome(); else if ($('#install')) $('#install').hidden = false; });
addEventListener('appinstalled', () => { installer = null; if ($('#install')) $('#install').hidden = true; if ($('.intro')) ask('Dartblick ist installiert', 'Öffne es ab jetzt über das neue Symbol bei deinen Apps.'); });
function welcome() { show(guideHTML(Boolean(installer)), { install, skip: home, copy: (_, b) => copy(b) }); }

function home() {
  show(`
    <h1>Dartblick</h1>
    ${canInstall ? '<button data-do="welcome">App installieren</button>' : `<button data-do="install" id="install" ${installer ? '' : 'hidden'}>App installieren</button>`}
    <button data-do="profile" class="me">${avatarHTML(settings.profile.avatar, me().name)}<span class="grow"><b>${esc(settings.name.trim() || 'Dein Profil')}</b><small>${settings.name.trim() ? esc(settings.profile.motto || 'Profil bearbeiten') : 'Name und Bild eintragen'}</small></span></button>
    <div class="stack menu">
      <button class="go" data-do="local">An einer Scheibe spielen</button>
      <button data-do="online">Online spielen</button>
      <button data-do="stats">Statistik und Bestenliste</button>
      <button data-do="pair">Zweites Gerät: Code zeigen</button>
      <button data-do="scanner">Zweites Gerät: Code scannen</button>
      <button data-do="invite">Freunde einladen</button>
    </div>
    <div class="group">
      <label>Kamera erkennt die Darts<input type="checkbox" data-set="useCamera" ${settings.useCamera ? 'checked' : ''}></label>
      <label>Nach dem Ziehen automatisch weiter<input type="checkbox" data-set="autoNext" ${settings.autoNext ? 'checked' : ''}></label>
      <label>Punkte ansagen<input type="checkbox" data-set="announce" ${settings.announce ? 'checked' : ''}></label>
    </div>
    <div id="data" class="stack" hidden><button data-do="share"></button><p class="small">Enthält Bilder deiner Scheibe vor und nach den letzten Würfen. Damit lässt sich die Erkennung verbessern. Ohne Teilen bleibt alles auf dem Handy.</p></div>`, {
    profile, local, online: onlineScreen, stats: () => stats(), pair, scanner, install, welcome, invite: () => invite(dialog),
    share: () => share().catch(e => { if (e.name !== 'AbortError') ask('Teilen hat nicht geklappt', e.message); }),
  });
  const at = screen;
  summary().then(n => {
    if (at !== screen || !n.all) return;
    $('#data').hidden = false;
    $('#data button').textContent = `Testdaten teilen (${n.all} ${n.all === 1 ? 'Wurf' : 'Würfe'}, ${n.fixed} korrigiert)`;
  });
  app.querySelectorAll('[data-set]').forEach(i => { i.onchange = () => { settings[i.dataset.set] = i.checked; saveSettings(); if (i.dataset.set === 'announce' && i.checked) speak('Ansage an'); }; });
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
    <div class="group"><div><span class="who2">${avatarHTML(settings.profile.avatar, me().name)}${esc(me().name)}</span></div>${settings.guests.map((g, i) => `<div>${esc(g)}<button data-do="remove" data-arg="${i}" class="link">Entfernen</button></div>`).join('')}</div>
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

async function play(options) {
  unlock();
  show('');
  let camera = null, view = null, watcher = null;
  const match = new Match(options, () => view?.());
  // Der Bildschirm bleibt an, solange gespielt wird.
  let wake = null;
  const keepAwake = async () => { if (!document.hidden) wake = await navigator.wakeLock?.request('screen').catch(() => null); };
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
  const close = () => {
    match.close(); camera?.stop(); watcher?.close(); watcher = null;
    window.screen.orientation?.unlock?.();
    command = null; host?.show(null);
    if (match.myID) { settings.matchID = null; saveSettings(); }
    document.removeEventListener('visibilitychange', keepAwake);
    wake?.release();
    home();
  };

  let calibration = null, cameraState = 'starting', state = null;
  if (settings.useCamera) {
    const video = document.createElement('video');
    Object.assign(video, { muted: true, playsInline: true, autoplay: true });
    video.setAttribute('playsinline', '');
    camera = new Camera(video);
    // Installiert auf Android dreht sich die App mit; mit Kamera muss sie hochkant bleiben.
    window.screen.orientation?.lock?.('portrait').catch(() => {});
    calibration = await setupCamera(app, camera);
    if (!calibration) { camera.stop(); camera = null; }
  }

  setBoard(calibration?.board);
  const rules = match.game.rules;
  show(`<div class="bar"><button data-do="leave" aria-label="Spiel verlassen">✕</button><div class="title" id="title"></div><button data-do="pair" class="text">Zweites Gerät</button></div>
    ${camera ? '<div class="cam"><div class="thumb"></div><div class="state" aria-live="polite"></div><button data-do="reread">Neu einlesen</button></div>' : ''}
    <div id="play"></div>`, {
    pair,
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
      onState: s => { cameraState = s; if (state) { state.camera = s; host?.show(state); } const el = $('.cam .state'); if (el) { el.textContent = STATES[s]; el.dataset.s = s; } },
    });
  }

  if (match.myID) { watcher = new Watcher(document.body, () => view()); if (!camera) match.showCam(false); else match.tellCam(); }
  const actions = { ...playActions(() => state, c => perform(match, c), dialog, bind), close };
  view = () => {
    if (!match.open) return;
    if (!match.game.finished) camera?.setPlayer(match.game.currentPlayer.id);
    if (match.myID && !match.game.finished && !match.aborted && settings.matchID !== match.id) { settings.matchID = match.id; saveSettings(); }
    state = snapshot(match, camera ? cameraState : null);
    $('#title').textContent = state.title;
    const el = $('#play');
    // Zeigt schon ein zweites Gerät das Kamerabild, holt es das Handy nicht noch einmal.
    watcher?.set(host?.connected ? [] : (state.cams ?? []).map(c => c.cam).filter(Boolean));
    el.innerHTML = playHTML(host?.connected ? { ...state, cams: null } : state, false, avatarOf, id => watcher?.state(id));
    bind(el, actions);
    watcher?.place();
    if (host) for (const p of state.players) host.face(p.id, avatarOf(p.id));
    host?.show(state);
  };
  command = c => perform(match, c);
  refresh = view;
  app.className = 'game';
  view();
  fetchPeople(match.game.players.map(p => p.id)).then(news => { if (news && match.open) view(); }, () => {});
}

// ---------------------------------------------------------------- Zweites Gerät

let joined = false, host = null, command = null, refresh = null, paired = null;
function startHost() {
  host ??= new Host(settings.linkID, { command: c => command?.(c), changed: () => { paired?.(); if (command && host?.connected !== joined) { joined = host?.connected; refresh?.(); } } });
}
speakVia(text => settings.announce && Boolean(host?.say(text)));
const linkURL = () => `${location.origin}${location.pathname}#anzeige=${settings.linkID}`;

async function pair() {
  if (!settings.linkID) { settings.linkID = newLinkID(); saveSettings(); }
  startHost();
  const code = await qrSVG(linkURL()).catch(() => '');
  dialog.innerHTML = `<div class="keys"><h2>Zweites Gerät als Anzeige</h2>
    <p>Installiere und öffne Dartblick auf dem zweiten Gerät. Tippe dort auf „Zweites Gerät: Code scannen“ und scanne diesen Code.</p>
    ${code}<p class="center" id="paired" aria-live="polite"></p>
    <div class="row"><button data-do="fresh">Trennen</button><button class="go" data-do="ok" autofocus>Fertig</button></div></div>`;
  paired = () => {
    const el = dialog.querySelector('#paired');
    if (el) el.textContent = host?.connected ? 'Verbunden' : host?.problem ? 'Keine Verbindung zum Internet. Versuche es weiter …' : 'Warte auf das zweite Gerät …';
  };
  paired();
  bind(dialog, {
    ok: () => dialog.close(),
    // Ein neuer Code sperrt alle bisher verbundenen Geräte aus.
    fresh: () => { host?.close(); host = null; settings.linkID = null; saveSettings(); dialog.close(); },
  });
  dialog.onclose = () => { paired = null; };
  dialog.showModal();
  if (command) refresh();
}

const WHY = {
  absent: 'Handy nicht gefunden. Öffne dort Dartblick. Wurde inzwischen getrennt, scanne den neuen Code.',
  blocked: 'Handy gefunden, aber die Direktverbindung klappt nicht. Bring beide Geräte ins selbe WLAN, kein Gastnetz und kein VPN.',
  network: 'Keine Verbindung zum Internet. Versuche es weiter …',
};
function scanner() {
  let stop = null;
  const back = () => { stop(); home(); };
  show(`<div class="head"><button data-do="back" aria-label="Zurück">‹</button><h1>Code scannen</h1></div>
    <p>Tippe auf dem Handy an der Scheibe auf „Zweites Gerät“ und halte dieses Gerät auf den Code.</p>
    <div class="scan"><video muted playsinline autoplay></video><i></i></div><p class="warn center" id="note" aria-live="polite"></p>`, { back });
  stop = scan($('video'), { found: display, note: t => { if ($('#note')) $('#note').textContent = t; } });
}

function display(id) {
  // Bleibt gemerkt: Beim nächsten Start ist das Gerät gleich wieder Anzeige, bis man sie beendet.
  settings.displayID = id; saveSettings();
  if (location.hash) history.replaceState(null, '', location.pathname);
  let state = null, link = null, watcher = null;
  const faces = new Map();
  // Nach einem Neustart lässt der Browser Sprache erst zu, wenn einmal getippt wurde.
  let allowed = navigator.userActivation?.hasBeenActive ?? false;
  const tone = () => {
    $('#sound').textContent = !settings.displaySound ? 'Ton aus' : allowed ? 'Ton an' : 'Ton einschalten';
    link?.setSound(settings.displaySound && allowed);
  };
  const touched = e => { if (allowed || e.target.closest?.('#sound')) return; allowed = true; unlock(); tone(); };
  const leave = to => { link.close(); watcher.close(); document.removeEventListener('click', touched, true); window.speechSynthesis?.cancel(); document.removeEventListener('visibilitychange', keepAwake); wake?.release(); settings.displayID = null; saveSettings(); to(); };
  show(`<div class="bar"><button data-do="leave" aria-label="Anzeige beenden">✕</button><div class="title" id="title">Dartblick</div>
    <button data-do="install" id="install" class="text" ${installer ? '' : 'hidden'}>App installieren</button><button data-do="sound" id="sound" class="text"></button><div class="state" id="link"></div></div><div id="play"></div>`, {
    install, sound: () => { settings.displaySound = !(settings.displaySound && allowed); allowed = true; saveSettings(); tone(); if (settings.displaySound) speak('Ton an'); else window.speechSynthesis?.cancel(); },
    leave: async () => { if (await ask('Anzeige beenden?', 'Zum erneuten Verbinden musst du den Code wieder scannen.', 'Beenden')) leave(home); },
  });
  app.className = 'game';
  const actions = { ...playActions(() => state, c => link.send(c), dialog, bind), rescan: () => leave(scanner) };
  let drawn = null;
  watcher = new Watcher(document.body, () => draw());
  const draw = () => {
    const el = $('#play'), on = link?.connected, cam = state?.camera;
    $('#title').textContent = state?.title ?? 'Dartblick';
    $('#link').textContent = !on ? 'Verbinde …' : cam ? STATES[cam] : 'Verbunden';
    $('#link').dataset.s = !on ? 'blocked' : cam ?? 'ready';
    // Nur neu zeichnen, wenn sich etwas geändert hat, sonst gehen Tipper verloren.
    const ids = (on && state?.cams || []).map(c => c.cam).filter(Boolean);
    watcher.set(ids);
    const now = JSON.stringify([on, link?.problem, ids.map(id => watcher.state(id)), { ...state, camera: null }, state?.players.map(p => faces.get(p.id)?.length)]);
    if (now === drawn) return;
    drawn = now;
    el.innerHTML = state ? playHTML(state, true, id => faces.get(id) ?? null, id => watcher.state(id)) : `<div class="call idle">${on ? 'Verbunden. Starte das Spiel auf dem Handy an der Scheibe.' : WHY[link?.problem] ?? (link?.problem ? WHY.network : 'Verbinde mit dem Handy an der Scheibe …')}${!on && link?.problem === 'absent' ? '<button data-do="rescan">Neuen Code scannen</button>' : ''}</div>`;
    el.classList.toggle('off', !on && Boolean(state));
    if (!on && state) el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    bind(el, actions);
    watcher.place();
  };
  let wake = null;
  const keepAwake = async () => { if (!document.hidden) wake = await navigator.wakeLock?.request('screen').catch(() => null); };
  link = new Display(id, { state: s => { if (dialog.open && s?.visit !== state?.visit) dialog.close(); state = s; draw(); },
    face: (id, src) => { faces.set(id, safeImage(src)); draw(); }, say: t => { if (settings.displaySound) speak(t.slice(0, 80)); }, changed: draw });
  document.addEventListener('click', touched, true);
  tone();
  draw();
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
}

// ---------------------------------------------------------------- Online

function onlineScreen() {
  if (!onlineReady) {
    show(`${head('Online')}<p>Online-Spiele sind noch nicht eingerichtet. Trage dafür die Supabase-Zugangsdaten in <b>config.js</b> ein, die Anleitung steht in der README.</p>`, { home });
    return;
  }
  if (!signedIn()) { accountScreen(onlineScreen); return; }
  const run = async f => {
    app.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const at = screen;
    try {
      if (settings.profileDirty) await sync(); // ohne Profil kein Spiel
      const m = await f();
      if (at === screen) lobby(m);
    } catch (e) {
      if (at !== screen) return;
      if (e.status === 401) { accountScreen(onlineScreen); return; }
      onlineScreen();
      ask('Das hat nicht geklappt', e.message);
    }
  };
  show(`${head('Online')}
    ${settings.matchID ? '<button class="go" data-do="resume">Letztes Spiel fortsetzen</button>' : ''}
    <h2>Spiel beitreten</h2>
    <form class="row" id="join" style="grid-auto-columns:auto;grid-template-columns:1fr auto"><input type="text" maxlength="8" placeholder="Code, z. B. K7PQ2" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" aria-label="Spielcode"><button>Beitreten</button></form>
    ${rulesHTML()}
    <button class="go end" data-do="create">Neues Online-Spiel erstellen</button>`,
  { home, ...ruleActions(onlineScreen), create: () => run(() => online.create(settings.rules)),
    resume: () => { const id = settings.matchID; settings.matchID = null; saveSettings(); run(() => online.get(id)); } });
  bindDouble();
  $('#join').onsubmit = e => { e.preventDefault(); const c = $('#join input').value.trim(); if (c) run(() => online.join(c)); };
}

function lobby(m) {
  if (m.status === 'waiting' || m.status === 'playing') { settings.matchID = m.id; saveSettings(); }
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
    leave: () => { settings.matchID = null; saveSettings(); online.leave(m.id).catch(() => {}); onlineScreen(); },
  });
  const names = new Map();
  const players = fresh => {
    for (const p of fresh.players) names.set(p.id, p.name);
    $('#players').innerHTML = fresh.players.map(p => `<button class="who2" data-id="${esc(p.id)}">${avatarHTML(avatarOf(p.id), p.name)}${esc(p.name)}</button>`).join('');
    $('#players').querySelectorAll('button').forEach(b => { b.onclick = () => person(b.dataset.id, names.get(b.dataset.id)); });
    fetchPeople(fresh.players.map(p => p.id)).then(news => { if (news && at === screen) players(fresh); }, () => {});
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
    if (!signedIn()) { $('#board').innerHTML = '<p>Die Bestenliste zählt Online-Spiele. Melde dich an, um sie zu sehen.</p><button class="go">Anmelden oder registrieren</button>'; $('#board button').onclick = () => accountScreen(() => stats('', 'board')); return; }
    online.leaderboard().then(async rows => {
      await fetchPeople(rows.map(r => r.id), true).catch(() => {});
      if (at !== screen) return;
      $('#board').innerHTML = rows.length ? `<div class="group">${rows.map((r, i) => `<button class="entry" data-i="${i}"><span class="rank">${i + 1}</span>${avatarHTML(avatarOf(r.id), r.name)}<div class="grow"><b>${esc(r.name)}</b><p class="small">${r.wins} von ${r.matches} gewonnen</p></div><span class="num">Ø ${one(r.average)}</span></button>`).join('')}</div>`
        : '<p>Noch keine beendeten Online-Spiele.</p>';
      $('#board').querySelectorAll('.entry').forEach(b => { const r = rows[b.dataset.i]; b.onclick = () => person(r.id, r.name, [['Online-Spiele', r.matches], ['Siege', r.wins], ['Average', one(r.average)], ['180er', r.s180], ['Höchster Checkout', r.highestCheckout || '–']]); });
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
const shown = linkID(location.hash) ?? settings.displayID;
if (shown) display(shown);
else {
  if (canInstall) welcome(); else home();
  if (settings.linkID) startHost();
}
if (!shown) sync().catch(() => {});
addEventListener('hashchange', () => location.reload());
