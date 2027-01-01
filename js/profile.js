// Bildschirme für Profil und Konto
import { esc } from './view.js';
import { avatarHTML } from './face.js';
import { settings } from './store.js';
import { auth, onlineReady } from './online.js';
import { ownProfile, saveProfile, signedIn, register, login, logout, removeAccount, sync, unsaved, safeImage, personOf } from './account.js';

// Quadratisch zuschneiden und so weit verkleinern, dass es überall schnell lädt.
async function picture(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); } catch { throw new Error('Dieses Bild lässt sich nicht öffnen.'); } finally { URL.revokeObjectURL(url); }
  const c = document.createElement('canvas'), x = c.getContext('2d'), side = Math.min(img.naturalWidth, img.naturalHeight);
  for (const [size, quality] of [[192, .8], [160, .75], [144, .65], [112, .55], [80, .5]]) {
    c.width = c.height = size; x.fillStyle = '#212326'; x.fillRect(0, 0, size, size);
    x.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const s = c.toDataURL('image/jpeg', quality);
    if (s.length <= 12000 && safeImage(s)) return s;
  }
  throw new Error('Dieses Bild lässt sich nicht verkleinern.');
}
const doubles = ['', ...Array.from({ length: 20 }, (_, i) => `D${i + 1}`), 'Bull'];

export function screens({ show, head, ask, home, $, dialog }) {
  function profile() {
    const p = ownProfile(), draft = { ...p, name: settings.name.trim() };
    const account = !onlineReady ? '<p class="small">Dein Profil liegt auf diesem Gerät. Ein Konto zum Sichern und Online-Spielen kommt, sobald der Server eingerichtet ist.</p>'
      : signedIn() ? `<h2>Konto</h2><div class="group"><div><span>Angemeldet als</span><span class="grow right">${esc(auth.session.email ?? '')}</span></div><div><span>Gesichert</span><span id="synced" class="right"></span></div></div>
        <button data-do="password">Passwort ändern</button><button data-do="logout">Abmelden</button><button data-do="erase" class="link">Konto löschen</button>`
      : `<h2>Konto</h2><p>${settings.accountID ? 'Deine Anmeldung ist abgelaufen. Melde dich neu an, damit deine Spiele gesichert werden.' : 'Mit einem Konto spielst du online, und Profil und Spiele bleiben auch auf einem neuen Handy erhalten.'}</p><button data-do="login">Anmelden oder registrieren</button>`;
    const at = show(`${head('Profil')}
      <form class="stack" id="profile">
        <div class="portrait"><span id="face">${avatarHTML(p.avatar, draft.name)}</span><div class="stack"><label class="button">Bild wählen<input type="file" accept="image/*" id="file"></label><button type="button" data-do="noimage" id="noimage" ${p.avatar ? '' : 'hidden'}>Bild entfernen</button></div></div>
        <label class="stack"><h2>Name</h2><input type="text" id="name" maxlength="24" autocomplete="nickname" value="${esc(draft.name)}" required></label>
        <label class="stack"><h2>Motto</h2><input type="text" id="motto" maxlength="60" value="${esc(p.motto)}"></label>
        <label class="stack"><h2>Meine Darts</h2><input type="text" id="darts" maxlength="40" placeholder="z. B. 24 g, schwarz" value="${esc(p.darts)}"></label>
        <div class="group"><label>Lieblingsdoppel<select id="double">${doubles.map(d => `<option value="${d}" ${d === p.double ? 'selected' : ''}>${d || 'Keins'}</option>`).join('')}</select></label></div>
        <button class="go">Speichern</button><p class="center" id="saved" aria-live="polite"></p>
      </form>${account}`, {
      home, login: () => accountScreen(),
      noimage: () => { draft.avatar = null; face(); },
      password: async () => {
        dialog.innerHTML = '<form class="keys" id="pw"><h2>Neues Passwort</h2><input type="password" autocomplete="new-password" minlength="8" required aria-label="Neues Passwort, mindestens 8 Zeichen" placeholder="Mindestens 8 Zeichen"><p class="warn" role="alert"></p><div class="row"><button type="button">Abbrechen</button><button class="go">Ändern</button></div></form>';
        dialog.onclose = null; dialog.showModal();
        const f = dialog.querySelector('form');
        f.querySelector('[type=button]').onclick = () => dialog.close();
        f.onsubmit = async e => { e.preventDefault(); try { await auth.setPassword(f.querySelector('input').value); dialog.close(); ask('Passwort geändert', 'Auf anderen Geräten meldest du dich ab jetzt damit an.'); } catch (x) { f.querySelector('.warn').textContent = x.message; } };
      },
      logout: async () => {
        await sync().catch(() => {});
        const n = unsaved();
        if (await ask('Abmelden?', n ? 'Es ist noch nicht alles gesichert, zum Beispiel weil das Internet fehlt. Beim Abmelden geht das verloren.' : 'Deine Spiele sind gesichert und verschwinden nur von diesem Gerät.', 'Abmelden', n > 0)) { await logout(); home(); }
      },
      erase: async () => {
        if (!await ask('Konto löschen?', 'Profil, gesicherte Spiele und deine Online-Spiele werden vom Server gelöscht. Das lässt sich nicht rückgängig machen. Auf diesem Gerät bleiben deine Spiele.', 'Endgültig löschen', true)) return;
        try { await removeAccount(); home(); } catch (e) { ask('Das hat nicht geklappt', e.message); }
      },
    });
    const face = () => { $('#face').innerHTML = avatarHTML(draft.avatar, $('#name').value); $('#noimage').hidden = !draft.avatar; };
    const state = () => { if ($('#synced')) $('#synced').textContent = unsaved() ? 'noch nicht alles' : 'alles'; };
    $('#file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) try { const s = await picture(f); draft.avatar = s; if (at()) face(); } catch (x) { ask('Bild nicht übernommen', x.message); } };
    $('#profile').onsubmit = async e => {
      e.preventDefault();
      const v = id => $('#' + id).value.trim();
      if (!v('name')) return;
      const done = saveProfile({ ...draft, name: v('name'), motto: v('motto'), darts: v('darts'), double: $('#double').value });
      $('#saved').textContent = 'Gespeichert'; state();
      await done.catch(x => { if (at()) $('#saved').textContent = `Auf diesem Gerät gespeichert. ${x.message}`; });
      if (at()) state();
    };
    state();
    sync().then(() => { if (at()) state(); }, () => {});
  }

  function accountScreen(next = profile, mode = 'login') {
    if (!onlineReady) { profile(); return; }
    const isNew = mode === 'new';
    show(`${head('Konto')}<div class="seg"><button data-do="mode" data-arg="login" aria-pressed="${!isNew}">Anmelden</button><button data-do="mode" data-arg="new" aria-pressed="${isNew}">Registrieren</button></div>
      <form class="stack" id="account">
        ${isNew ? `<label class="stack"><h2>Name</h2><input type="text" id="name" maxlength="24" autocomplete="nickname" value="${esc(settings.name)}" required></label>` : ''}
        <label class="stack"><h2>E-Mail</h2><input type="email" id="email" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
        <label class="stack"><h2>Passwort</h2><input type="password" id="password" autocomplete="${isNew ? 'new-password' : 'current-password'}" ${isNew ? 'minlength="8" placeholder="Mindestens 8 Zeichen"' : ''} required></label>
        <p class="warn" id="error" role="alert"></p>
        <button class="go">${isNew ? 'Konto anlegen' : 'Anmelden'}</button></form>
      <p class="small">${isNew ? 'Gespeichert werden E-Mail, Profil und deine Spiele. Andere angemeldete Spieler sehen dein Profil und deine Online-Werte, aber nicht deine E-Mail. Die bisherigen Spiele auf diesem Gerät kommen in dein Konto.' : 'Passwort vergessen? Wer Dartblick für euch eingerichtet hat, kann dir ein neues setzen.'}</p>`, {
      home, mode: m => accountScreen(next, m),
    });
    $('#account').onsubmit = async e => {
      e.preventDefault();
      const b = $('#account .go'), v = id => $('#' + id).value.trim(), at = $('#account');
      b.disabled = true; $('#error').textContent = '';
      try {
        if (isNew) { settings.name = v('name'); await register(v('email'), $('#password').value); } else await login(v('email'), $('#password').value);
        if (at.isConnected) next();
      } catch (x) {
        if (!at.isConnected) return;
        // Angemeldet, nur der erste Abgleich fehlt noch: Der läuft später von selbst weiter.
        if (signedIn()) { next(); return; }
        b.disabled = false; $('#error').textContent = x.message;
      }
    };
  }

  function person(id, name, rows = []) {
    const p = personOf(id) ?? (id === settings.onlineID ? ownProfile() : {});
    const line = (a, b) => b ? `<div>${a}<span class="grow right">${esc(b)}</span></div>` : '';
    dialog.innerHTML = `<form method="dialog" class="keys"><div class="portrait">${avatarHTML(p.avatar, name)}<div><h1>${esc(name)}</h1>${p.motto ? `<p>${esc(p.motto)}</p>` : ''}</div></div>
      <div class="group">${line('Darts', p.darts)}${line('Lieblingsdoppel', p.double)}${rows.map(([a, b]) => line(a, String(b))).join('')}</div><button class="go">Schließen</button></form>`;
    dialog.onclose = null; dialog.showModal();
  }
  return { profile, accountScreen, person };
}
