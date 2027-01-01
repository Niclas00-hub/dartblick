// Live-Kamera zwischen Mitspielern: direkt von Gerät zu Gerät (WebRTC, verschlüsselt), ohne Ton. Die Kennung ist zufällig,
// der Server gibt sie nur Mitspielern dieses Spiels, und es gibt sie erst, wenn jemand seine Kamera freigegeben hat.
import { loadScript, newLinkID, options } from './link.js';

const PREFIX = 'dartblick-kamera-';
export const isCamID = id => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);

// Zeigt die eigene Kamera allen Mitspielern, die sie ansehen wollen.
export class Caster {
  constructor(camera) { this.id = newLinkID(); this.camera = camera; this.open = true; this.calls = new Set(); camera.onStream = () => this.renew(); this.start(); }
  async start() {
    if (!this.open) return;
    clearTimeout(this.again); this.peer?.destroy();
    try {
      const Peer = await loadScript('peerjs.min.js', 'Peer');
      if (!this.open) return;
      const peer = this.peer = new Peer(PREFIX + this.id, options());
      peer.on('connection', c => c.on('open', () => this.show(c)));
      peer.on('disconnected', () => { if (peer === this.peer && !peer.destroyed) this.retry(() => { try { peer.reconnect(); } catch { this.start(); } }); });
      peer.on('error', e => { if (peer === this.peer && (peer.destroyed || e.type === 'unavailable-id')) this.retry(() => this.start()); });
    } catch { this.retry(() => this.start()); }
  }
  retry(f) { clearTimeout(this.again); this.again = setTimeout(() => this.open && f(), 3000); }
  show(c) {
    const track = this.camera.track;
    if (!this.open || !track || this.calls.size >= 6) { c.close(); return; }
    if ('contentHint' in track) track.contentHint = 'detail'; // lieber scharf als flüssig
    const call = this.peer.call(c.peer, new MediaStream([track]));
    if (!call) return;
    this.calls.add(call);
    const gone = () => { this.calls.delete(call); call.close(); };
    call.on('close', gone); call.on('error', gone); c.on('close', gone);
    this.limit(call);
    call.peerConnection?.addEventListener('connectionstatechange', () => { if (call.peerConnection?.connectionState === 'connected') this.limit(call); });
  }
  sender(call) { return call.peerConnection?.getSenders().find(s => s.track?.kind === 'video' || s.track === null); }
  // Die Kamera liefert bis 4K für die Erkennung. Übertragen wird klein und mit wenigen Bildern, das schont Akku und Leitung.
  limit(call) {
    const s = this.sender(call), size = this.camera.track?.getSettings?.() ?? {}, p = s?.getParameters();
    if (!p?.encodings?.length) return;
    Object.assign(p.encodings[0], { scaleResolutionDownBy: Math.max(1, Math.max(size.width ?? 1920, size.height ?? 1920) / 960), maxBitrate: 900000, maxFramerate: 12 });
    s.setParameters(p).catch(() => {});
  }
  // Die Kamera wurde neu geöffnet, etwa nach einem Wechsel in eine andere App.
  renew() { for (const c of this.calls) this.sender(c)?.replaceTrack(this.camera.track).catch(() => {}); }
  close() { this.open = false; clearTimeout(this.again); this.camera.onStream = null; for (const c of [...this.calls]) c.close(); this.peer?.destroy(); }
}

// Holt die freigegebenen Kameras der anderen und legt das Bild über den Platz in der Spielansicht.
export class Watcher {
  constructor(parent, changed) {
    this.feeds = new Map(); this.changed = changed;
    this.box = document.createElement('button');
    this.box.className = 'live'; this.box.hidden = true; this.box.setAttribute('aria-label', 'Kamerabild groß zeigen');
    this.video = document.createElement('video');
    Object.assign(this.video, { muted: true, playsInline: true, autoplay: true });
    this.video.setAttribute('playsinline', '');
    this.tag = document.createElement('span');
    this.box.append(this.video, this.tag);
    this.box.onclick = () => { this.box.classList.toggle('big'); this.place(); };
    parent.append(this.box);
    this.onResize = () => this.place();
    addEventListener('resize', this.onResize);
    this.watch = new ResizeObserver(this.onResize);
    this.beat = setInterval(() => this.tick(), 2000);
  }
  // ids: Kennungen der Kameras, die gerade gezeigt werden dürfen
  set(ids) {
    for (const id of [...this.feeds.keys()]) if (!ids.includes(id)) this.drop(id);
    for (const id of ids) if (isCamID(id) && !this.feeds.has(id)) { this.feeds.set(id, { since: Date.now(), tried: 0 }); }
    if (this.feeds.size) this.connect(); else { this.peer?.destroy(); this.peer = null; }
  }
  drop(id) { const f = this.feeds.get(id); this.feeds.delete(id); f?.call?.close(); f?.link?.close(); }
  state(id) { const f = this.feeds.get(id); return f?.stream ? 'live' : f && Date.now() - f.since > 20000 ? 'blocked' : 'wait'; }
  async connect() {
    if (this.loading) return;
    if (!this.peer || this.peer.destroyed) {
      this.loading = true;
      const Peer = await loadScript('peerjs.min.js', 'Peer').catch(() => null);
      this.loading = false;
      if (!Peer || this.closed || !this.feeds.size) return;
      const peer = this.peer = new Peer(options());
      peer.on('open', () => this.connect());
      peer.on('error', () => {}); // tick() versucht es weiter
      peer.on('call', call => {
        const f = [...this.feeds].find(([id]) => PREFIX + id === call.peer)?.[1];
        if (!f) { call.close(); return; }
        f.call = call; call.answer();
        call.on('stream', s => { f.stream = s; this.changed(); });
        call.on('close', () => { if (f.call === call) { f.call = f.stream = null; f.since = Date.now(); this.changed(); } });
      });
      return;
    }
    if (!this.peer.open) return;
    for (const [id, f] of this.feeds) {
      if (f.stream || Date.now() - f.tried < 8000) continue;
      f.tried = Date.now(); f.link?.close(); f.call?.close();
      f.link = this.peer.connect(PREFIX + id, { reliable: true, serialization: 'json' });
    }
  }
  tick() {
    if (document.hidden) return;
    let lost = false;
    for (const f of this.feeds.values()) {
      const state = f.call?.peerConnection?.connectionState;
      if (!f.stream || !['failed', 'disconnected', 'closed', undefined].includes(state)) { f.bad = 0; continue; }
      if ((f.bad = (f.bad ?? 0) + 1) > 2) { f.call?.close(); f.call = f.stream = null; f.since = Date.now(); f.bad = 0; lost = true; }
    }
    if (this.peer?.disconnected && !this.peer.destroyed) { try { this.peer.reconnect(); } catch { this.peer.destroy(); } }
    if (this.feeds.size) this.connect();
    // Auch ohne Ereignis neu prüfen: Aus „verbinde“ kann „klappt nicht“ geworden sein.
    const now = [...this.feeds.keys()].map(id => this.state(id)).join();
    if (lost || now !== this.was) { this.was = now; this.changed(); }
  }
  // Der Platz steht in der Spielansicht, die bei jedem Wurf neu gezeichnet wird. Das Video selbst bleibt, sonst flackert es.
  place() {
    const slot = document.querySelector('#play .slot'), id = slot?.dataset.cam, stream = this.feeds.get(id)?.stream;
    this.watch.disconnect();
    if (!stream) { this.box.hidden = true; this.box.classList.remove('big'); if (this.video.srcObject) this.video.srcObject = null; return; }
    this.watch.observe(slot);
    if (this.video.srcObject !== stream) { this.video.srcObject = stream; this.video.play().catch(() => {}); }
    this.tag.textContent = slot.dataset.name;
    this.box.hidden = false;
    const r = slot.getBoundingClientRect();
    Object.assign(this.box.style, this.box.classList.contains('big') ? { left: '', top: '', width: '', height: '' }
      : { left: r.left + scrollX + 'px', top: r.top + scrollY + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  close() { this.closed = true; clearInterval(this.beat); removeEventListener('resize', this.onResize); this.watch.disconnect(); this.set([]); this.box.remove(); }
}
