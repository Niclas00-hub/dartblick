import { X01 } from './x01.js';

const KEY = 'dartblick.';
export function load(name, fallback) {
  try { return JSON.parse(localStorage.getItem(KEY + name)) ?? fallback; } catch { return fallback; }
}
export function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
}

export const settings = {
  name: '', localID: crypto.randomUUID(), onlineID: null, announce: true, useCamera: true,
  rules: { startScore: 501, doubleOut: true, legsToWin: 2 }, guests: [], calibration: null, linkID: null, displayID: null,
  ...load('settings', {}),
};
export const saveSettings = () => save('settings', settings);
saveSettings();

export const me = () => ({ id: settings.localID, name: settings.name.trim() || 'Ich' });
export const myIDs = () => new Set([settings.localID, settings.onlineID].filter(Boolean));
// Mitspieler am selben Gerät werden über den Namen wiedererkannt.
export const guest = name => ({ id: 'gast:' + name.toLowerCase(), name });

export const records = load('records', []).map(r => ({ ...r, game: X01.from(r.game) }));
export function upsertRecord(r) {
  removeRecord(r.id);
  records.push(r);
  records.sort((a, b) => a.date - b.date);
  save('records', records);
}
export function removeRecord(id) {
  const i = records.findIndex(r => r.id === id);
  if (i >= 0) { records.splice(i, 1); save('records', records); }
}
