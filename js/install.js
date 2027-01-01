// Geführte Installation, passend zum Gerät, und Einladung für Freunde
import { esc } from './view.js';
import { qrSVG } from './link.js';

const ua = navigator.userAgent;
export const standalone = Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches;
const isIOS = /iPhone|iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
// Browser innerhalb anderer Apps und fremde Browser auf dem iPhone können nicht oder nur umständlich installieren.
const inApp = /FBAN|FBAV|Instagram|Line\/|TikTok|Snapchat|GSA\//.test(ua) || (isAndroid && /; wv\)/.test(ua));
const safari = isIOS && !inApp && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo/.test(ua);
export const canInstall = !standalone && (isIOS || isAndroid);
export const appURL = `${location.origin}${location.pathname}`;

const svg = d => `<svg class="sign" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SHARE = svg('<path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2"/>'), PLUS = svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>');
const DOTS = svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>'), DOTS_V = svg('<path d="M12 5v.01M12 12v.01M12 19v.01" stroke-width="3.5"/>');
const steps = list => `<ol class="steps">${list.map(([sign, text, more]) => `<li>${sign}<div><b>${text}</b>${more ? `<p class="small">${more}</p>` : ''}</div></li>`).join('')}</ol>`;
const ICON = '<img class="sign" src="icons/192.png" alt="">';

// ready: Android bietet die Installation per Knopf an
export function guideHTML(ready) {
  let body;
  if (isIOS ? !safari : inApp) body = `<p>Hier lässt sich Dartblick nicht installieren. Kopiere den Link und öffne ihn in <b>${isIOS ? 'Safari' : 'Chrome'}</b>.</p><button class="go" data-do="copy">Link kopieren</button><p class="code link-text">${esc(appURL)}</p>`;
  else if (isIOS) body = steps([
    [SHARE, 'Tippe in Safari auf „Teilen“', `Siehst du das Symbol nicht, tippe zuerst auf die drei Punkte ${DOTS}`],
    [PLUS, 'Wähle „Zum Home-Bildschirm“', 'Steht es nicht da, wische nach oben oder tippe auf „Mehr“.'],
    [svg('<path d="M5 13l4 4L19 7"/>'), 'Tippe auf „Hinzufügen“', 'Lass „Als Web-App öffnen“ eingeschaltet.'],
    [ICON, 'Öffne Dartblick über das neue Symbol', 'Dein Profil legst du erst dort an.'],
  ]);
  else if (ready) body = '<button class="go big" data-do="install">App installieren</button><p>Danach findest du Dartblick bei deinen Apps.</p>';
  else body = steps([
    [DOTS_V, 'Tippe in Chrome oben rechts auf die drei Punkte'],
    [PLUS, 'Wähle „Zum Startbildschirm hinzufügen“', 'Je nach Gerät heißt es auch „App installieren“.'],
    [svg('<path d="M5 13l4 4L19 7"/>'), 'Tippe auf „Installieren“'],
    [ICON, 'Öffne Dartblick über das neue Symbol'],
  ]);
  return `<div class="intro"><img src="icons/192.png" alt="" width="84" height="84"><div><h1>Dartblick installieren</h1><p>Kostenlos, dauert unter einer Minute.</p></div></div>${body}<button class="link end" data-do="skip">Ohne Installation ausprobieren</button>`;
}

export const copy = async b => { try { await navigator.clipboard.writeText(appURL); b.textContent = 'Kopiert'; } catch { b.textContent = 'Link unten gedrückt halten'; } };

export async function invite(dialog) {
  const code = await qrSVG(appURL).catch(() => '');
  dialog.innerHTML = `<div class="keys"><h2>Freunde einladen</h2><p>Code scannen lassen oder Link schicken. Die Seite zeigt dann Schritt für Schritt, wie man Dartblick installiert.</p>${code}
    <div class="row"><button id="done">Fertig</button><button class="go" id="send">Link schicken</button></div></div>`;
  dialog.querySelector('#done').onclick = () => dialog.close();
  dialog.querySelector('#send').onclick = e => {
    if (navigator.share) navigator.share({ title: 'Dartblick', text: 'Spiel mit mir Darts. Hier bekommst du die App:', url: appURL }).catch(() => {});
    else copy(e.target);
  };
  dialog.onclose = null;
  dialog.showModal();
}
