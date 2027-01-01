import { X01 } from './x01.js';

const KEY = 'dartblick.';
export function load(name, fallback) {
  try { return JSON.parse(localStorage.getItem(KEY + name)) ?? fallback; } catch { return fallback; }
}
export function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
}

export const settings = {
  name: '', localID: crypto.randomUUID(), onlineID: null, announce: true, useCamera: true, autoNext: true,
  rules: { startScore: 501, doubleOut: true, legsToWin: 2 }, guests: [], calibration: null, linkID: null, displayID: null, displaySound: true,
  accountID: null, syncedAt: null, profile: { avatar: null, motto: '', darts: '', double: '' }, profileDirty: false, matchID: null,
  ...load('settings', {}),
};
export const saveSettings = () => save('settings', settings);
saveSettings();

export const me = () => ({ id: settings.localID, name: settings.name.trim() || 'Ich' });
export const myIDs = () => new Set([settings.localID, settings.onlineID].filter(Boolean));
// Mitspieler am selben Gerät werden über den Namen wiedererkannt.
export const guest = name => ({ id: 'gast:' + name.toLowerCase(), name });

export const records = load('records', []).map(r => ({ ...r, game: X01.from(r.game) }));
export const hooks = { changed: null }; // meldet eigene Änderungen an den Abgleich
export function upsertRecord(r) { putRecord(r.id, r); hooks.changed?.(r.id); }
// Ohne Meldung: für Einträge, die vom Server kommen. data = null löscht.
export function putRecord(id, data) {
  const r = data && { ...data, game: data.game instanceof X01 ? data.game : X01.from(data.game) };
  const i = records.findIndex(x => x.id === id);
  if (i >= 0) records.splice(i, 1);
  if (r) { records.push(r); records.sort((a, b) => a.date - b.date); }
  if (r || i >= 0) save('records', records);
}
export function replaceRecords(list) { records.splice(0, records.length, ...list); save('records', records); }
export function removeRecord(id) {
  const i = records.findIndex(r => r.id === id);
  if (i >= 0) { records.splice(i, 1); save('records', records); hooks.changed?.(id); }
}
