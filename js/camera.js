import { calibrate, cropped, apply } from './homography.js';
import { point } from './board.js';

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

  // calibration wie bei calibrate(); onEvent und onState bekommen die Ergebnisse.
  async detect(calibration, { onEvent, onState }) {
    const run = ++this.run, cal = calibrate(calibration);
    this.worker?.terminate();
    const worker = this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    let busy = false, state = null, setup = null;
    const report = s => { if (s !== state) onState(state = s); };
    report('starting');
    worker.onmessage = ({ data }) => {
      busy = false;
      if (run !== this.run) return;
      if (data.state) report(data.state);
      if (data.event) onEvent(data.event);
    };
    worker.onerror = () => { if (run === this.run) report('failed'); };
    await this.lock(false);
    await new Promise(r => setTimeout(r, 1500)); // Belichtung einpendeln lassen
    if (run !== this.run) return;
    await this.lock(true);

    const tick = () => {
      if (run !== this.run) return;
      setTimeout(tick, FRAME_MS);
      if (busy || !this.live || document.hidden) return;
      const { width, height } = this.size;
      if (!width) return;
      if (!setup || setup.width !== width || setup.height !== height) {
        setup = this.prepare(cal, calibration, width, height);
        if (!setup) { report('rotated'); return; }
        worker.postMessage(setup.message);
      }
      const { x, y, w, h, s } = setup;
      this.canvas.width = Math.round(w * s); this.canvas.height = Math.round(h * s);
      this.ctx.drawImage(this.video, x, y, w, h, 0, 0, this.canvas.width, this.canvas.height);
      const pixels = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data.buffer;
      busy = true;
      worker.postMessage({ type: 'frame', pixels, time: performance.now() / 1000 }, [pixels]);
    };
    tick();
  }
  // Nur der Bereich um die Scheibe wird gelesen. Das spart Zeit und nutzt trotzdem die volle Auflösung.
  prepare(cal, c, width, height) {
    if (!cal || Math.abs(width / height - c.width / c.height) > 0.01) return null;
    const k = width / c.width, m = cropped(cal.m, 0, 0, k);
    const edge = Array.from({ length: 36 }, (_, i) => { const p = point(i * 10, 236); return apply(m, p.x, p.y); });
    const x = Math.max(0, Math.floor(Math.min(...edge.map(p => p.x)))), y = Math.max(0, Math.floor(Math.min(...edge.map(p => p.y))));
    const w = Math.min(width, Math.ceil(Math.max(...edge.map(p => p.x)))) - x, h = Math.min(height, Math.ceil(Math.max(...edge.map(p => p.y)))) - y;
    if (w < 50 || h < 50) return null;
    const s = Math.min(1, 1000 / Math.max(w, h));
    return {
      width, height, x, y, w, h, s,
      message: { type: 'setup', m: cropped(m, x, y, s), width: Math.round(w * s), height: Math.round(h * s), foot: cal.foot, camHeight: cal.height },
    };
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
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null; this.video.srcObject = null;
  }
}
