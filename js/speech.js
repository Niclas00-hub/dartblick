import { settings } from './store.js';

// Ansage. Ist ein zweites Gerät mit Ton verbunden, spricht dieses, sonst das Handy selbst.
let other = null;
export const speakVia = f => { other = f; };

export function speak(text, volume = 1) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text), voice = speechSynthesis.getVoices().find(v => /^de/i.test(v.lang));
  u.lang = 'de-DE'; u.volume = volume;
  if (voice) u.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
// Browser erlauben Sprache erst nach einem Tipper. Muss direkt in dessen Behandlung laufen.
export const unlock = () => speak(' ', 0);
export function say(text) {
  if (other?.(text)) return;
  if (settings.announce) speak(text);
}
