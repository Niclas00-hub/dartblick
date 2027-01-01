import { CAL_ANGLES, CAL_LABELS, RINGS, R, point, setBoard } from './board.js';
import { calibrate, apply } from './homography.js';
import { settings, saveSettings } from './store.js';
import { turn, turnsOf } from './camera.js';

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

function drawNumbers(ctx, m, view, size) {
  ctx.font = `700 ${size}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [i, n] of [[0, 20], [5, 6], [10, 3], [15, 11]]) {
    const q = point(i * 18, 200), p = view(apply(m, q.x, q.y));
    ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.beginPath(); ctx.arc(p.x, p.y, size * 0.85, 0, 7); ctx.fill();
    ctx.fillStyle = AMBER; ctx.fillText(n, p.x, p.y);
  }
}

// Kamera ausrichten; die Scheibe wird live gesucht und nur noch bestätigt.
// Gibt die Einmessung zurück, oder null für „ohne Kamera".
export function setupCamera(root, camera) {
  return new Promise(resolve => {
    let found = null, turns = 0, board = settings.calibration?.board ?? 'steel', view = 0; // view steigt bei jedem Wechsel der Ansicht
    camera.prefer = board;
    const done = result => { view++; window.removeEventListener('resize', overlay); resolve(result); };
    const $ = q => root.querySelector(q);

    function overlay() {
      const canvas = $('#overlay'), { width, height } = camera.size;
      if (!canvas || !width) return;
      canvas.parentElement.style.setProperty('--r', width / height);
      const d = devicePixelRatio, w = canvas.clientWidth;
      canvas.width = w * d; canvas.height = canvas.clientHeight * d;
      const cal = found && found.width === width && calibrate(found);
      if (!cal) return;
      setBoard(found.board);
      const ctx = canvas.getContext('2d'), k = w * d / width, to = p => ({ x: p.x * k, y: p.y * k });
      drawRings(ctx, cal.m, to, 1.2 * d);
      drawNumbers(ctx, cal.m, to, 13 * d);
    }

    function align() {
      const at = ++view;
      found = null;
      root.innerHTML = `
        <h1 id="title">Suche die Scheibe …</h1>
        <p id="text">Stell das iPhone seitlich versetzt auf, etwa 45° zur Scheibe und auf Höhe des Bulls. Die Scheibe soll das Bild möglichst füllen.</p>
        <div class="view" id="view"><canvas id="overlay"></canvas></div>
        <p class="warn" id="hint" hidden></p>
        <label class="zoom" hidden>Zoom <input type="range" step="0.1"></label>
        <div class="stack">
          <button class="go" id="ok" disabled>Passt, los geht’s</button>
          <button id="turn" disabled>Die 20 sitzt falsch: Zahlen drehen</button>
          <div class="row"><button class="link" id="manual" disabled>Von Hand</button><button class="link" id="skip">Ohne Kamera</button></div>
        </div>`;
      $('#view').prepend(camera.video);
      $('#skip').onclick = () => done(null);
      $('#ok').onclick = () => { settings.calibration = found; saveSettings(); done(found); };
      $('#turn').onclick = () => { turns = (turns + 1) % turnsOf(found); found = turn(found, 1); overlay(); };
      $('#manual').onclick = measure;
      if (camera.live) ready(at); else {
        camera.start().then(() => ready(at), e => {
          if (at !== view) return;
          $('#title').textContent = 'Kein Kamerabild';
          warn(e.name === 'NotAllowedError'
            ? 'Die Kamera ist gesperrt. Erlaube sie in den iPhone-Einstellungen unter Safari > Kamera und öffne die App neu.'
            : e.message || 'Die Kamera lässt sich nicht öffnen.');
        });
      }
    }
    function warn(text) { const el = $('#hint'); el.textContent = text; el.hidden = !text; }

    async function ready(at) {
      if (at !== view) return;
      camera.video.play().catch(() => {});
      $('#manual').disabled = false;
      const range = camera.zoomRange, label = $('.zoom');
      if (range) {
        const input = label.querySelector('input');
        label.hidden = false;
        Object.assign(input, { min: range.min, max: range.max });
        input.value = camera.zoom;
        input.oninput = () => camera.setZoom(+input.value);
      }
      overlay();
      let misses = 0;
      while (at === view) {
        const used = turns, hit = await camera.find().catch(e => { if (at === view) warn(e.message); return null; });
        if (at !== view) return;
        if (hit && hit.board !== board) { board = hit.board; if (turns) { turns = 0; continue; } }
        if (hit && used === turns) { found = turns ? turn(hit, turns) : hit; misses = 0; }
        else if (!hit && ++misses > 3) found = null;
        const cal = found && calibrate(found);
        $('#title').textContent = cal ? 'Scheibe erkannt' : 'Suche die Scheibe …';
        $('#text').textContent = cal ? 'Liegen die Linien auf den Drähten und die 20 oben richtig? Dann zieh alle Darts und leg los.'
          : 'Stell das iPhone seitlich versetzt auf, etwa 45° zur Scheibe und auf Höhe des Bulls. Die Scheibe soll das Bild möglichst füllen.';
        $('#ok').disabled = $('#turn').disabled = !cal;
        warn(cal ? hintFor(cal) : misses > 12 ? 'Ich finde keine Scheibe mit rot-grünen oder rot-blauen Feldern. Geh näher ran, mach mehr Licht oder miss von Hand ein.' : '');
        overlay();
        await new Promise(r => setTimeout(r, 250));
      }
    }

    function measure() {
      const image = camera.snapshot(), { width, height } = image;
      if (!width) return;
      view++;
      const start = [found, settings.calibration].find(q => q && q.width === width && q.height === height);
      const c = { x: width / 2, y: height / 2 }, r = Math.min(width, height) * 0.33;
      const cal = { width, height, zoom: camera.zoom, board: start?.board ?? board, points: start ? start.points.map(p => ({ ...p })) : CAL_ANGLES.map(a => { const p = point(a, r); return { x: c.x + p.x, y: c.y + p.y }; }) };
      root.innerHTML = `
        <h1>Punkte auf die Drähte ziehen</h1>
        <p>Jeder Punkt gehört an die Außenkante des Doppelrings, genau auf den Draht zwischen den beiden Zahlen.</p>
        <div class="seg" id="kind"><button data-kind="steel">Steeldart</button><button data-kind="soft">E-Dart</button></div>
        <div class="view still" style="--r:${width / height}"><canvas id="board"></canvas></div>
        <p class="warn" id="hint"></p>
        <div class="row"><button id="back">Zurück</button><button class="go" id="ok">Fertig</button></div>`;
      const canvas = root.querySelector('#board'), ctx = canvas.getContext('2d'), d = devicePixelRatio;
      let active = -1, from = null;

      root.querySelectorAll('#kind button').forEach(b => { b.onclick = () => { cal.board = b.dataset.kind; paint(); }; });
      function paint() {
        setBoard(cal.board);
        root.querySelectorAll('#kind button').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === cal.board));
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
