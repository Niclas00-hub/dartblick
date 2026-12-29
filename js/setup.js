import { CAL_ANGLES, CAL_LABELS, RINGS, R, point } from './board.js';
import { calibrate, apply } from './homography.js';
import { settings, saveSettings } from './store.js';

const AMBER = '#fab840';

// Zeichnet die eingemessene Scheibe; view(p) rechnet Bildpunkte in Leinwandpunkte um.
function drawRings(ctx, m, view, width) {
  const to = (a, r) => { const p = point(a, r); return view(apply(m, p.x, p.y)); };
  ctx.strokeStyle = AMBER; ctx.lineWidth = width; ctx.beginPath();
  for (const r of RINGS) for (let a = 0; a <= 360; a += 4) { const p = to(a, r); a ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
  for (let i = 0; i < 20; i++) {
    const p = to(i * 18 + 9, R.outer), q = to(i * 18 + 9, R.doubleOut);
    ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
}

function hintFor(cal) {
  if (!cal) return 'Die Punkte ergeben noch keine Scheibe. Achte auf die Zahlen an den Punkten.';
  if (cal.angle < 30) return 'Die Kamera steht zu frontal. Besser etwa 45° seitlich.';
  if (cal.angle > 65) return 'Die Kamera steht zu flach zur Scheibe. Besser etwa 45°.';
  if (Math.abs(cal.foot.y) > Math.abs(cal.foot.x)) return 'Besser seitlich aufstellen: Von oben oder unten stören Schatten.';
  return '';
}

// Kamera ausrichten und einmessen. Gibt die Kalibrierung zurück, oder null für „ohne Kamera".
export function setupCamera(root, camera) {
  return new Promise(resolve => {
    let saved = settings.calibration;
    const done = result => { window.removeEventListener('resize', overlay); resolve(result); };

    function overlay() {
      const canvas = root.querySelector('#overlay'), { width, height } = camera.size;
      if (!canvas || !width) return;
      const box = canvas.parentElement;
      box.style.setProperty('--r', width / height);
      const d = devicePixelRatio, w = canvas.clientWidth;
      canvas.width = w * d; canvas.height = canvas.clientHeight * d;
      const cal = saved && Math.abs(width / height - saved.width / saved.height) < 0.01 && calibrate(saved);
      if (cal) drawRings(canvas.getContext('2d'), cal.m, p => ({ x: p.x * w * d / saved.width, y: p.y * w * d / saved.width }), 1.2 * d);
    }

    function align() {
      root.innerHTML = `
        <h1>${saved ? 'Passen die Linien noch?' : 'Kamera ausrichten'}</h1>
        <p>${saved ? 'Liegen die Linien auf den Drähten, kann es losgehen. Sonst miss die Scheibe neu ein. Es dürfen keine Darts stecken.'
          : 'Stell das iPhone seitlich versetzt auf, etwa 45° zur Scheibe und auf Höhe des Bulls. Die Scheibe soll das Bild möglichst füllen.'}</p>
        <div class="view" id="view"><canvas id="overlay"></canvas></div>
        <p class="warn" id="err" hidden></p>
        <label class="zoom" hidden>Zoom <input type="range" step="0.1"></label>
        <div class="stack">
          ${saved ? '<button class="go" id="ok" disabled>Passt, los geht’s</button><button id="again" disabled>Neu einmessen</button>'
            : '<button class="go" id="measure" disabled>Scheibe einmessen</button>'}
          <button class="link" id="skip">Ohne Kamera spielen</button>
        </div>`;
      root.querySelector('#view').prepend(camera.video);
      root.querySelector('#skip').onclick = () => done(null);
      root.querySelector('#ok')?.addEventListener('click', () => done(saved));
      root.querySelector('#again')?.addEventListener('click', () => { saved = null; align(); });
      root.querySelector('#measure')?.addEventListener('click', measure);
      if (camera.live) ready(); else {
        if (saved) camera.zoom = saved.zoom;
        camera.start().then(ready, e => {
          const box = root.querySelector('#err');
          if (!box) return;
          box.hidden = false;
          box.textContent = e.name === 'NotAllowedError'
            ? 'Die Kamera ist gesperrt. Erlaube sie in den iPhone-Einstellungen unter Safari > Kamera und öffne die App neu.'
            : e.message || 'Die Kamera lässt sich nicht öffnen.';
        });
      }
    }

    function ready() {
      if (!root.querySelector('#overlay')) return;
      camera.video.play().catch(() => {});
      root.querySelectorAll('button').forEach(b => { b.disabled = false; });
      const range = camera.zoomRange, label = root.querySelector('.zoom');
      if (range && !saved) {
        const input = label.querySelector('input');
        label.hidden = false;
        Object.assign(input, { min: range.min, max: range.max });
        input.value = camera.zoom;
        input.oninput = () => camera.setZoom(+input.value);
      }
      overlay();
    }

    function measure() {
      const image = camera.snapshot(), { width, height } = image;
      if (!width) return;
      const c = { x: width / 2, y: height / 2 }, r = Math.min(width, height) * 0.33;
      const cal = { width, height, zoom: camera.zoom, points: CAL_ANGLES.map(a => { const p = point(a, r); return { x: c.x + p.x, y: c.y + p.y }; }) };
      root.innerHTML = `
        <h1>Punkte auf die Drähte ziehen</h1>
        <p>Jeder Punkt gehört an die Außenkante des Doppelrings, genau auf den Draht zwischen den beiden Zahlen.</p>
        <div class="view still" style="--r:${width / height}"><canvas id="board"></canvas></div>
        <p class="warn" id="hint"></p>
        <div class="row"><button id="back">Zurück</button><button class="go" id="ok">Fertig</button></div>`;
      const canvas = root.querySelector('#board'), ctx = canvas.getContext('2d'), d = devicePixelRatio;
      let active = -1, from = null;

      function paint() {
        const w = canvas.clientWidth, h = canvas.clientHeight, k = w / width, result = calibrate(cal);
        canvas.width = w * d; canvas.height = h * d;
        ctx.scale(d, d);
        ctx.drawImage(image, 0, 0, w, h);
        if (result) drawRings(ctx, result.m, p => ({ x: p.x * k, y: p.y * k }), 0.8);
        cal.points.forEach((p, i) => {
          const x = p.x * k, y = p.y * k, o = point(CAL_ANGLES[i], 30);
          ctx.strokeStyle = i === active ? AMBER : '#fff'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.stroke();
          ctx.font = '600 13px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const tw = ctx.measureText(CAL_LABELS[i]).width + 12;
          const lx = Math.min(w - tw / 2, Math.max(tw / 2, x + o.x * 1.3));
          ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(lx - tw / 2, y + o.y - 11, tw, 22);
          ctx.fillStyle = '#fff'; ctx.fillText(CAL_LABELS[i], lx, y + o.y);
        });
        if (active >= 0) { // Lupe auf der gegenüberliegenden Seite
          const p = cal.points[active], q = 72, z = Math.max(1.2, 3 * k), cx = p.x * k < w / 2 ? w - q - 8 : q + 8, cy = q + 8;
          ctx.save();
          ctx.beginPath(); ctx.arc(cx, cy, q, 0, 7); ctx.clip();
          ctx.fillStyle = '#000'; ctx.fillRect(cx - q, cy - q, 2 * q, 2 * q);
          ctx.drawImage(image, p.x - q / z, p.y - q / z, 2 * q / z, 2 * q / z, cx - q, cy - q, 2 * q, 2 * q);
          if (result) drawRings(ctx, result.m, v => ({ x: cx + (v.x - p.x) * z, y: cy + (v.y - p.y) * z }), 1);
          ctx.restore();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, q, 0, 7); ctx.stroke();
          ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - 13, cy); ctx.lineTo(cx + 13, cy); ctx.moveTo(cx, cy - 13); ctx.lineTo(cx, cy + 13); ctx.stroke();
        }
        root.querySelector('#hint').textContent = hintFor(result);
        root.querySelector('#ok').disabled = !result;
      }
      const at = e => { const b = canvas.getBoundingClientRect(), k = width / b.width; return { x: (e.clientX - b.left) * k, y: (e.clientY - b.top) * k }; };
      canvas.onpointerdown = e => {
        canvas.setPointerCapture(e.pointerId);
        const p = at(e), dist = cal.points.map(q => Math.hypot(q.x - p.x, q.y - p.y));
        active = dist.indexOf(Math.min(...dist));
        from = { p, q: { ...cal.points[active] } };
        paint();
      };
      canvas.onpointermove = e => {
        if (active < 0) return;
        const p = at(e); // halbe Geschwindigkeit: genauer, und der Finger verdeckt den Punkt nicht
        cal.points[active] = {
          x: Math.min(width, Math.max(0, from.q.x + (p.x - from.p.x) / 2)),
          y: Math.min(height, Math.max(0, from.q.y + (p.y - from.p.y) / 2)),
        };
        paint();
      };
      canvas.onpointerup = canvas.onpointercancel = () => { active = -1; paint(); };
      root.querySelector('#back').onclick = align;
      root.querySelector('#ok').onclick = () => { settings.calibration = cal; saveSettings(); done(cal); };
      paint();
    }

    window.addEventListener('resize', overlay);
    align();
  });
}
