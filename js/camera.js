import { solve, apply } from './homography.js';
import { CAL_POINTS, setBoard } from './board.js';
import { cropFor } from './crop.js';
import { turned } from './align.js';
import { load, save } from './store.js';

const FRAME_MS = 110;

// Kamerabild holen und Ausschnitte an die Erkennung im Hintergrund geben.
export class Camera {
  constructor(video) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.zoom = 1;
    this.run = 0;
    this.onVisible = () => { if (!document.hidden && this.active && !this.live) this.open().catch(() => {}); };
  }
  get track() { return this.stream?.getVideoTracks()[0]; }
  get live() { return this.track?.readyState === 'live' && !this.video.paused; }
  get size() { return { width: this.video.videoWidth, height: this.video.videoHeight }; }
  // {min, max}, falls der Browser den Kamerazoom freigibt.
  get zoomRange() {
    const z = this.track?.getCapabilities?.().zoom;
    return z && z.max > 1 ? { min: Math.max(1, z.min), max: Math.min(4, z.max) } : null;
  }

  async start() {
    this.active = true;
    document.addEventListener('visibilitychange', this.onVisible);
    await this.open();
  }
  async open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Dieser Browser gibt keine Kamera frei.');
    this.track?.stop();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 25, max: 30 } },
    });
    if (!this.active) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    this.onStream?.();
    if (this.zoom !== 1) await this.setZoom(this.zoom);
  }
  async setZoom(z) {
    this.zoom = this.zoomRange ? z : 1;
    if (this.zoomRange) await this.track.applyConstraints({ advanced: [{ zoom: z }] }).catch(() => {});
  }
  // Schärfe und Belichtung festhalten, soweit der Browser es zulässt.
  async lock(on) {
    const can = this.track?.getCapabilities?.() ?? {}, mode = on ? 'manual' : 'continuous', set = {};
    for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode']) if (can[k]?.includes?.(mode)) set[k] = mode;
    if (Object.keys(set).length) await this.track.applyConstraints({ advanced: [this.zoomRange ? { ...set, zoom: this.zoom } : set] }).catch(() => {});
  }
  snapshot() {
    const c = document.createElement('canvas');
    c.width = this.video.videoWidth; c.height = this.video.videoHeight;
    c.getContext('2d').drawImage(this.video, 0, 0);
    return c;
  }

  // Sucht die Scheibe im aktuellen Bild. Gibt eine Einmessung oder null zurück.
  async find() {
    const { width, height } = this.size;
    if (!this.live || !width || this.finding) return null;
    this.finding = true;
    const k = Math.min(1, 1280 / Math.max(width, height)), w = Math.round(width * k), h = Math.round(height * k);
    this.findCanvas ??= document.createElement('canvas');
    Object.assign(this.findCanvas, { width: w, height: h });
    const ctx = this.findCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data.buffer;
    const finder = this.finder ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    try {
      const found = await new Promise((resolve, reject) => {
        finder.onmessage = e => resolve(e.data.found);
        finder.onerror = () => reject(new Error('Die Suche ist fehlgeschlagen.'));
        this.cancelFind = () => resolve(null);
        finder.postMessage({ type: 'find', pixels, w, h, prefer: this.prefer }, [pixels]);
      });
      return found && { points: found.points.map(p => ({ x: p.x / k, y: p.y / k })), width, height, zoom: this.zoom, board: found.kind };
    } finally { this.finding = false; }
  }

  // calibration wie bei calibrate(); onEvent und onState bekommen die Ergebnisse.
  async detect(calibration, { onEvent, onState }) {
    const run = ++this.run;
    setBoard(calibration.board);
    this.worker?.terminate();
    const worker = this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.tellPlayer();
    let busy = false, state = null, setup = null, blockedSince = 0;
    const report = s => { if (s !== state) onState(state = s); };
    report('starting');
    worker.onmessage = ({ data }) => {
      if ('views' in data) { for (const f of this.waiting ?? []) f(data); this.waiting = []; return; }
      busy = false;
      if (run !== this.run) return;
      if (data.state) {
        report(data.state);
        if (data.state !== 'blocked') blockedSince = 0;
        else if (!blockedSince) blockedSince = performance.now();
        else if (performance.now() - blockedSince > 2500) { blockedSince = performance.now(); again(); }
      }
      const learned = data.event?.learned;
      if (learned?.player && learned.lengths) save('spitzen', { ...load('spitzen', {}), [learned.player]: learned.lengths });
      if (data.event) onEvent(data.event);
    };
    worker.onerror = () => { if (run === this.run) report('failed'); };
    // Lange keine Sicht: Vielleicht wurde das Stativ verschoben, dann die Scheibe neu suchen.
    const again = async () => {
      const found = await this.find().catch(() => null);
      if (!found || run !== this.run || !setup || found.board !== (calibration.board ?? 'steel')) return;
      const next = nearestTurn(found, calibration), size = Math.hypot(next.points[0].x - next.points[2].x, next.points[0].y - next.points[2].y);
      const shift = Math.max(...next.points.map((p, i) => { const q = calibration.points[i], k = next.width / calibration.width; return Math.hypot(p.x - q.x * k, p.y - q.y * k); }));
      if (shift < size * 0.01) return; // steht noch richtig, es war nur jemand davor
      const crop = cropFor(next, next.width, next.height);
      if (!crop) return;
      calibration = next; setup = crop;
      worker.postMessage({ type: 'aim', m: crop.m, foot: crop.foot, camHeight: crop.camHeight });
    };
    await this.lock(false);
    await new Promise(r => setTimeout(r, 1000)); // Belichtung einpendeln lassen
    if (run !== this.run) return;
    await this.lock(true);

    const tick = () => {
      if (run !== this.run) return;
      setTimeout(tick, FRAME_MS);
      if (busy || !this.live || document.hidden) return;
      const { width, height } = this.size;
      if (!width) return;
      if (!setup || setup.width !== width || setup.height !== height) {
        setup = cropFor(calibration, width, height);
        if (!setup) { report('rotated'); return; }
        worker.postMessage({ type: 'setup', m: setup.m, foot: setup.foot, camHeight: setup.camHeight, board: calibration.board });
      }
      const { x, y, w, h, outW, outH } = setup;
      this.canvas.width = outW; this.canvas.height = outH;
      this.ctx.drawImage(this.video, x, y, w, h, 0, 0, outW, outH);
      const pixels = this.ctx.getImageData(0, 0, outW, outH).data.buffer;
      busy = true;
      worker.postMessage({ type: 'frame', pixels, w: outW, h: outH, time: performance.now() / 1000 }, [pixels]);
    };
    tick();
  }
  // Wer gerade wirft: Die Erkennung lernt je Spieler, wie lang die Stahlspitzen sind.
  setPlayer(id) {
    if (id === this.player) return;
    this.player = id;
    this.tellPlayer();
  }
  // Das Gelernte bleibt über Spiele und Neustarts hinweg gespeichert.
  tellPlayer() {
    if (this.player) this.worker?.postMessage({ type: 'player', id: this.player, lengths: load('spitzen', {})[this.player] });
  }
  // Leere Scheibe und letztes ruhiges Bild, wenn ein Dart übersehen wurde
  views() {
    return new Promise(resolve => {
      if (!this.worker) { resolve(null); return; }
      (this.waiting ??= []).push(resolve);
      setTimeout(() => resolve(null), 3000);
      this.worker.postMessage({ type: 'views' });
    });
  }
  async reread() {
    await this.lock(false);
    await new Promise(r => setTimeout(r, 1500));
    await this.lock(true);
    this.worker?.postMessage({ type: 'reset' });
  }
  stop() {
    this.active = false; this.run++;
    document.removeEventListener('visibilitychange', this.onVisible);
    this.worker?.terminate(); this.worker = null;
    this.cancelFind?.(); this.finder?.terminate(); this.finder = null;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.video.srcObject = null;
  }
}

// Dreht die Zuordnung der Zahlen, bis das Farbmuster wieder passt: 36°. Bei E-Dart ist nicht sicher, welche Farbe die
// 20 hat, darum geht es dort in Schritten von 18°.
export const turnsOf = calibration => calibration.board === 'soft' ? 20 : 10;
export function turn(calibration, steps) {
  const H = turned(solve(CAL_POINTS, calibration.points), steps * 10 / turnsOf(calibration));
  return { ...calibration, points: CAL_POINTS.map(p => apply(H, p.x, p.y)) };
}
// Das Farbmuster wiederholt sich alle 36°; nimmt die Drehung, die am besten zur bisherigen Lage passt.
function nearestTurn(found, before) {
  const c = q => ({ x: (q.points[0].x + q.points[2].x) / 2 / q.width, y: (q.points[0].y + q.points[2].y) / 2 / q.width });
  const dir = q => { const m = c(q); return Math.atan2(q.points[0].y / q.width - m.y, q.points[0].x / q.width - m.x); };
  const want = dir(before);
  return Array.from({ length: turnsOf(found) }, (_, k) => turn(found, k)).sort((a, b) => Math.cos(dir(b) - want) - Math.cos(dir(a) - want))[0];
}
