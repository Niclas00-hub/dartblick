// Zweites Gerät als Anzeige. Die beiden Geräte sprechen direkt miteinander (WebRTC, verschlüsselt); der
// öffentliche PeerJS-Server vermittelt nur den Aufbau. Wer den Code gescannt hat, darf auch korrigieren.
const PREFIX = 'dartblick-', BEAT = 3000, LOST = 10000;
export const newLinkID = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

const libs = {};
export const loadScript = (file, name) => libs[name] ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = new URL('../lib/' + file, import.meta.url).href;
  s.onload = () => ok(window[name]);
  s.onerror = () => { delete libs[name]; s.remove(); no(new Error('Programmteil nicht geladen')); };
  document.head.append(s);
});
export const options = () => ({ debug: 0, ...window.DARTBLICK_PEER });

class Link {
  constructor(id) { this.id = id; this.open = true; this.links = new Map(); this.beat = setInterval(() => this.tick(), BEAT); this.start(); }
  // Baut die Vermittlung auf und nach jedem Abbruch wieder neu.
  async start() {
    if (!this.open) return;
    clearTimeout(this.again);
    this.peer?.destroy(); this.peer = null;
    try {
      const Peer = await loadScript('peerjs.min.js', 'Peer');
      if (!this.open) return;
      const peer = this.peer = this.create(Peer);
      peer.on('error', e => {
        if (peer !== this.peer) return;
        if (e.type === 'peer-unavailable') { this.problem = 'absent'; this.retry(); this.changed?.(); return; } // das andere Gerät ist gerade nicht da
        this.problem = e.type; this.retry(); this.changed?.();
      });
      peer.on('disconnected', () => { if (peer === this.peer && !peer.destroyed) this.retry(); });
      this.ready(peer);
    } catch { this.problem = 'network'; this.retry(); }
    this.changed?.();
  }
  retry() {
    clearTimeout(this.again);
    // Eine stehende Direktverbindung braucht den Vermittler nicht mehr.
    this.again = setTimeout(() => {
      if (!this.connected) this.start();
      else if (this.peer?.disconnected && !this.peer.destroyed) { try { this.peer.reconnect(); } catch { /* später erneut */ } }
    }, 3000);
  }
  attach(c) {
    c.on('open', () => { this.links.set(c, Date.now()); this.problem = null; this.opened?.(c); this.changed?.(); });
    c.on('data', d => { if (!this.links.has(c)) return; this.links.set(c, Date.now()); if (d !== 'da') this.receive(d, c); });
    c.on('close', () => this.drop(c));
    c.on('error', () => this.drop(c));
  }
  drop(c) {
    const had = this.links.delete(c);
    try { c.close(); } catch { /* war schon zu */ }
    if (had) this.changed?.();
    if (this.redial) this.retry();
  }
  tick() {
    for (const [c, seen] of this.links) {
      if (Date.now() - seen > LOST && !document.hidden) { this.drop(c); continue; }
      try { c.send('da'); } catch { this.drop(c); }
    }
  }
  get connected() { return this.links.size > 0; }
  send(d) { for (const c of this.links.keys()) { try { c.send(d); } catch { this.drop(c); } } }
  close() { this.open = false; clearInterval(this.beat); clearTimeout(this.again); this.links.clear(); this.peer?.destroy(); this.changed?.(); }
}

// Das Handy an der Scheibe. Schickt jeden neuen Stand, bekommt Eingaben zurück.
export class Host extends Link {
  constructor(id, { command, changed }) {
    super(id);
    this.receive = (d, c) => { if (typeof d?.sound === 'boolean') c.loud = d.sound; else command?.(d); };
    this.changed = changed; this.state = null; this.faces = new Map();
  }
  create(Peer) { return new Peer(PREFIX + this.id, options()); }
  ready(peer) { peer.on('open', () => { this.problem = null; this.changed?.(); }); peer.on('connection', c => this.attach(c)); }
  opened(c) { for (const face of this.faces) c.send({ face }); c.send({ state: this.state }); }
  // Bilder gehen einzeln und nur bei Änderung, eine Nachricht darf höchstens 16 KB haben.
  face(id, src) { if ((this.faces.get(id) ?? null) === src) return; this.faces.set(id, src); this.send({ face: [id, src] }); }
  // Spricht ein zweites Gerät? Dann bleibt das Handy still.
  say(text) {
    const loud = [...this.links.keys()].filter(c => c.loud);
    for (const c of loud) try { c.send({ say: text }); } catch { this.drop(c); }
    return loud.length > 0;
  }
  show(state) { this.state = state; this.send({ state }); }
}

// Das zweite Gerät
export class Display extends Link {
  constructor(id, { state, face, say, changed }) {
    super(id); this.redial = true; this.sound = false;
    this.receive = d => { d = Object(d); if ('state' in d) state(d.state); else if (Array.isArray(d.face)) face(...d.face); else if (typeof d.say === 'string') say(d.say); };
    this.changed = changed;
  }
  opened(c) { c.send({ sound: this.sound }); }
  setSound(on) { this.sound = on; this.send({ sound: on }); }
  create(Peer) { return new Peer(options()); }
  ready(peer) {
    peer.on('open', () => {
      const c = peer.connect(PREFIX + this.id, { reliable: true, serialization: 'json' });
      let absent = false;
      peer.on('error', e => { if (e.type === 'peer-unavailable') absent = true; });
      this.attach(c);
      setTimeout(() => { if (this.open && peer === this.peer && !this.connected && !absent) { this.problem = 'blocked'; this.start(); } }, 12000);
    });
  }
}

export async function qrSVG(text) {
  const { qrcode } = await import('../lib/qrcode.js');
  const q = qrcode(0, 'M');
  q.addData(text); q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg class="qr" viewBox="-4 -4 ${n + 8} ${n + 8}" role="img" aria-label="QR-Code zum Verbinden" shape-rendering="crispEdges"><path fill="#fff" d="M-4 -4h${n + 8}v${n + 8}h-${n + 8}z"/><path d="${d}"/></svg>`;
}
