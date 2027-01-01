// Profil und Abgleich. Ohne Konto bleibt alles auf diesem Gerät, mit Konto liegt es zusätzlich auf dem Server.
import { settings, saveSettings, records, hooks, putRecord, replaceRecords, load, save } from './store.js';
import { auth, online, onlineReady } from './online.js';
import { X01 } from './x01.js';

export const signedIn = () => onlineReady && Boolean(auth.session);
// Bilder kommen auch von anderen Leuten: nur echte kleine JPEGs anzeigen.
export const safeImage = s => typeof s === 'string' && s.length <= 16000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(s) ? s : null;

// ---- Profile

const people = new Map();
export const avatarOf = id => id === settings.localID || id === settings.onlineID ? settings.profile.avatar : people.get(id)?.avatar ?? null;
export const personOf = id => people.get(id) ?? null;
export async function fetchPeople(ids, fresh = false) {
  const missing = ids.filter(id => /^[0-9a-f-]{36}$/.test(id) && id !== settings.onlineID && (fresh || !people.has(id)));
  if (!missing.length || !signedIn()) return false;
  for (const p of await online.profiles(missing)) people.set(p.id, { ...p, avatar: safeImage(p.avatar) });
  return true;
}
export const ownProfile = () => ({ name: settings.name.trim() || 'Ich', ...settings.profile });
export function saveProfile(p) {
  settings.name = p.name; settings.profile = { avatar: p.avatar, motto: p.motto, darts: p.darts, double: p.double };
  settings.profileDirty = true; saveSettings();
  return sync();
}

// ---- Spiele

const dirty = new Set(load('dirty', []));
const keepDirty = () => save('dirty', [...dirty]);
export const unsaved = () => dirty.size + (settings.profileDirty ? 1 : 0);
hooks.changed = id => { if (!settings.accountID) return; dirty.add(id); keepDirty(); sync().catch(() => {}); };

let running = null, again = false;
export function sync() {
  if (!signedIn()) return Promise.resolve();
  if (running) { again = true; return running; }
  return running = (async () => {
    do { again = false; await once(); } while (again);
  })().finally(() => { running = null; });
}
async function once() {
  if (settings.profileDirty) { settings.profileDirty = false; saveSettings(); try { await online.setProfile(ownProfile()); } catch (e) { settings.profileDirty = true; saveSettings(); throw e; } }
  while (dirty.size) {
    const ids = [...dirty].slice(0, 50), before = new Map(ids.map(id => [id, JSON.stringify(records.find(r => r.id === id) ?? null)]));
    await online.saveGames(ids.map(id => ({ id, data: JSON.parse(before.get(id)) })));
    // Was sich währenddessen geändert hat, bleibt vorgemerkt.
    for (const id of ids) if (JSON.stringify(records.find(r => r.id === id) ?? null) === before.get(id)) dirty.delete(id);
    keepDirty();
  }
  let since = settings.syncedAt, more = true;
  while (more) {
    const r = await online.listGames(since);
    for (const g of r.games) if (!dirty.has(g.id)) try { putRecord(g.id, g.deleted ? null : g.data); } catch { /* unlesbarer Eintrag */ }
    more = r.more; since = r.at ?? since;
  }
  // Etwas Überlappung, falls ein anderes Gerät gerade gleichzeitig speichert.
  if (since) { settings.syncedAt = new Date(Date.parse(since) - 60000).toISOString(); saveSettings(); }
}

// ---- Konto

// Nach dem Anmelden gehören die Spiele dieses Geräts zum Konto. Die eigene Kennung wird überall dieselbe.
async function enter(isNew) {
  const id = auth.session.id;
  if (settings.accountID && settings.accountID !== id) forget();
  if (settings.accountID !== id) {
    const old = settings.localID, swap = p => p.id === old ? { ...p, id } : p;
    replaceRecords(records.map(r => { const g = r.game.toJSON(); return { ...r, game: X01.from({ ...g, players: g.players.map(swap) }) }; }));
    const tips = load('spitzen', {});
    if (tips[old]) { tips[id] = tips[old]; delete tips[old]; save('spitzen', tips); }
    for (const r of records) dirty.add(r.id);
    keepDirty();
    Object.assign(settings, { localID: id, onlineID: id, accountID: id, syncedAt: null });
  }
  saveSettings();
  const mine = isNew ? null : (await online.profiles([id]))[0];
  if (mine && !settings.profileDirty) {
    settings.name = mine.name;
    settings.profile = { avatar: safeImage(mine.avatar), motto: mine.motto, darts: mine.darts, double: mine.double };
  } else settings.profileDirty = true;
  saveSettings();
  await sync();
}
export const register = async (email, password) => { await auth.signUp(email, password); await enter(true); };
export const login = async (email, password) => { await auth.signIn(email, password); await enter(false); };

function forget() {
  replaceRecords([]); dirty.clear(); keepDirty();
  Object.assign(settings, { localID: crypto.randomUUID(), onlineID: null, accountID: null, syncedAt: null, profileDirty: false, matchID: null, name: '', profile: { avatar: null, motto: '', darts: '', double: '' } });
  people.clear(); saveSettings();
}
export async function logout() { await auth.signOut(); forget(); }
export async function removeAccount() {
  await online.deleteAccount();
  await auth.signOut();
  // Die Spiele bleiben auf diesem Gerät, nur ohne Konto.
  dirty.clear(); keepDirty();
  Object.assign(settings, { accountID: null, onlineID: null, syncedAt: null, profileDirty: false, matchID: null }); saveSettings();
}

addEventListener('online', () => sync().catch(() => {}));
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync().catch(() => {}); });
