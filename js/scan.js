// Liest den Kopplungscode mit der Kamera, direkt in der App.
import { loadScript } from './link.js';

export const linkID = text => /#anzeige=([0-9a-f]{32})$/.exec(text)?.[1] ?? null;

// Ruft found(id) beim ersten gültigen Code auf. Gibt eine Funktion zum Beenden zurück.
export function scan(video, { found, note }) {
  let open = true, stream = null;
  const stop = () => { open = false; stream?.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  (async () => {
    try {
      const read = await loadScript('jsqr.js', 'jsQR');
      if (!navigator.mediaDevices?.getUserMedia) throw new Error();
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (!open) { stop(); return; }
      video.srcObject = stream;
      await video.play();
      const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
      while (open) {
        await new Promise(r => setTimeout(r, 150));
        const w = video.videoWidth, h = video.videoHeight;
        if (!open || !w || document.hidden) continue;
        const k = Math.min(1, 900 / Math.max(w, h));
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        x.drawImage(video, 0, 0, c.width, c.height);
        const code = read(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
        if (!code?.data) continue;
        const id = linkID(code.data);
        if (id) { stop(); found(id); } else note('Das ist kein Code von Dartblick.');
      }
    } catch (e) {
      if (!open) return;
      stop();
      note(e.name === 'NotAllowedError' ? 'Kein Zugriff auf die Kamera. Erlaube sie in den Einstellungen des Geräts für Dartblick.' : 'Die Kamera lässt sich nicht öffnen. Schließe andere Apps, die sie benutzen, und versuche es noch einmal.');
    }
  })();
  return stop;
}
