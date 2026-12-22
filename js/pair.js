// Phone ↔ tablet pairing over WebRTC (PeerJS public broker for the handshake only;
// the video itself flows directly between the two devices in the local network).
/* global Peer */
const PREFIX = 'dartapp-v1-';
// optional own signalling server (e.g. for tests): localStorage 'dartapp.peerServer' = {"host":..,"port":..,"path":..,"secure":..}
const SERVER = (() => { try { return JSON.parse(localStorage.getItem('dartapp.peerServer')) || {}; } catch { return {}; } })();

export function pairCode() {
  let c = localStorage.getItem('dartapp.pair');
  if (!c) {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    c = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join('');
    localStorage.setItem('dartapp.pair', c);
  }
  return c;
}
export function newPairCode() { localStorage.removeItem('dartapp.pair'); return pairCode(); }
// same link for every phone; the tablet assigns the place (see phoneFor in app.js)
export const remoteUrl = (code) => `${location.origin}${location.pathname}?cam=${code}`;

// Host side (tablet): waits for phones; calls onStream(stream, peerId, slot) for each phone.
export class PairHost {
  constructor(code, { onStream, onStatus, onClose, onTv }) {
    this.code = code; this.onStream = onStream; this.onStatus = onStatus; this.onClose = onClose; this.onTv = onTv;
    this.calls = new Map(); this.tvs = new Set();
    this.start();
  }
  start() {
    if (typeof Peer === 'undefined') { this.onStatus?.('error', 'Kopplungs-Bibliothek nicht geladen'); return; }
    this.peer = new Peer(PREFIX + this.code, { debug: 1, ...SERVER });
    this.peer.on('open', () => this.onStatus?.('ready', 'Bereit – Handy kann sich verbinden'));
    this.peer.on('call', (call) => {
      call.answer();
      const slot = Number(call.metadata?.slot) || 0;
      call.on('stream', (s) => { this.calls.set(call.peer, call); this.onStream?.(s, call.peer, slot, call); this.onStatus?.('connected', 'Handy verbunden'); });
      let gone = false;
      const lost = () => { if (gone) return; gone = true; if (this.calls.get(call.peer) === call) this.calls.delete(call.peer); this.onClose?.(call.peer, call); this.onStatus?.('ready', 'Handy getrennt – wartet'); };
      call.on('close', lost);
      // a phone that is switched off or loses WLAN often sends no "close": watch the connection itself
      const pc = call.peerConnection;
      pc?.addEventListener('iceconnectionstatechange', () => {
        const st = pc.iceConnectionState;
        if (st === 'failed' || st === 'closed') lost();
        else if (st === 'disconnected') setTimeout(() => { if (pc.iceConnectionState === 'disconnected') lost(); }, 4000);
      });
      call.on('error', lost);
    });
    this.peer.on('connection', (conn) => {
      if (conn.metadata?.role !== 'tv') return;
      conn.on('open', () => { this.tvs.add(conn); this.onTv?.(conn); });
      conn.on('close', () => this.tvs.delete(conn));
      conn.on('error', () => this.tvs.delete(conn));
    });
    this.peer.on('disconnected', () => { clearTimeout(this.rt); this.rt = setTimeout(() => { try { if (!this.peer.destroyed) this.peer.reconnect(); } catch {} }, 5000); });
    this.peer.on('error', (e) => {
      if (e.type === 'unavailable-id') this.onStatus?.('error', 'Code ist schon in Benutzung (App in anderem Tab offen?)');
      else this.onStatus?.('error', ['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type) ? 'Keine Verbindung zum Kopplungs-Dienst. Ist das Internet an?' : 'Verbindungsfehler: ' + e.type);
    });
  }
  destroy() { clearTimeout(this.rt); try { this.peer?.destroy(); } catch {} }
}

// Phone side: sends its camera stream to the tablet.
export class PairClient {
  constructor(code, stream, { onStatus, slot = 0, dev = '' }) {
    this.code = code; this.stream = stream; this.onStatus = onStatus; this.slot = slot; this.dev = dev;
    this.connect();
  }
  connect() {
    if (typeof Peer === 'undefined') { this.onStatus?.('error', 'Kopplungs-Bibliothek nicht geladen'); return; }
    this.peer = new Peer({ debug: 1, ...SERVER });
    this.peer.on('open', () => this.callHost());
    // lost the broker (only needed to (re)connect): get it back
    this.peer.on('disconnected', () => { setTimeout(() => { try { if (!this.peer.destroyed) this.peer.reconnect(); } catch {} }, 2000); });
    this.peer.on('error', (e) => {
      this.onStatus?.('error', e.type === 'peer-unavailable' ? 'Tablet nicht gefunden – ist die App dort offen?' : 'Fehler: ' + e.type);
      clearTimeout(this.retry); this.retry = setTimeout(() => this.callHost(), 4000);
    });
  }
  callHost() {
    if (!this.peer || this.peer.destroyed) return;
    this.onStatus?.('connecting', 'Verbinde mit Tablet …');
    const old = this.call; this.call = null;
    try { old?.close(); } catch {} // closed on purpose: its close event must not start another call
    const call = this.peer.call(PREFIX + this.code, this.stream, { metadata: { slot: this.slot, dev: this.dev } });
    if (!call) return;
    this.call = call;
    call.on('close', () => { if (this.call !== call) return; this.onStatus?.('error', 'Verbindung getrennt – versuche erneut …'); clearTimeout(this.retry); this.retry = setTimeout(() => this.callHost(), 3000); });
    // PeerJS has no "answered" event on the caller; detect via ICE state
    const pc = this.call.peerConnection;
    const check = () => {
      const s = pc?.iceConnectionState;
      if (s === 'connected' || s === 'completed') this.onStatus?.('connected', 'Verbunden – Kamera wird übertragen');
      if (s === 'failed') this.onStatus?.('error', 'Verbindung fehlgeschlagen – gleiches WLAN?');
    };
    pc?.addEventListener('iceconnectionstatechange', check);
    // connection lost without a "close" (WLAN hiccup, phone was asleep): call again
    pc?.addEventListener('iceconnectionstatechange', () => {
      const st = pc.iceConnectionState;
      if (this.call !== call) return;
      if (st === 'failed') this.redial();
      else if (st === 'disconnected') { clearTimeout(this.dt); this.dt = setTimeout(() => { if (this.call === call && pc.iceConnectionState === 'disconnected') this.redial(); }, 3000); }
    });
  }
  redial() { this.onStatus?.('connecting', 'Verbindung weg – verbinde neu …'); clearTimeout(this.retry); this.retry = setTimeout(() => this.callHost(), 500); }
  // after the phone was in the background: is the line still up?
  checkAlive() {
    if (!this.peer || this.peer.destroyed) return this.connect();
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch {} }
    const st = this.call?.peerConnection?.iceConnectionState;
    if (!this.call || st === 'failed' || st === 'disconnected' || st === 'closed') this.redial();
  }
  replaceStream(stream) {
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    const sender = this.call?.peerConnection?.getSenders().find((s) => s.track?.kind === 'video');
    if (sender && track) sender.replaceTrack(track); else this.callHost();
  }
  destroy() { clearTimeout(this.retry); try { this.peer?.destroy(); } catch {} }
}

// Send state to all connected TVs; (re)start video calls to them.
PairHost.prototype.broadcast = function (msg) { for (const c of this.tvs) { try { c.open && c.send(msg); } catch {} } };
PairHost.prototype.callTv = function (conn, stream) {
  if (!stream || !this.peer) return;
  try { conn._call?.close(); } catch {}
  conn._call = this.peer.call(conn.peer, stream);
};

// TV side: shows state + video sent by the tablet.
export class TvClient {
  constructor(code, { onState, onStream, onStatus }) {
    this.code = code; this.onState = onState; this.onStream = onStream; this.onStatus = onStatus;
    this.connect();
  }
  connect() {
    if (typeof Peer === 'undefined') { this.onStatus?.('error', 'Bibliothek nicht geladen'); return; }
    this.peer = new Peer({ debug: 1, ...SERVER });
    this.peer.on('open', () => this.join());
    this.peer.on('call', (call) => { call.answer(); call.on('stream', (s) => this.onStream?.(s)); });
    this.peer.on('error', (e) => { this.onStatus?.('error', e.type === 'peer-unavailable' ? 'Tablet nicht gefunden – ist die App dort offen?' : 'Fehler: ' + e.type); this.retry(); });
  }
  join() {
    this.onStatus?.('connecting', 'Verbinde mit dem Tablet …');
    const c = this.peer.connect(PREFIX + this.code, { metadata: { role: 'tv' }, reliable: true });
    c.on('open', () => this.onStatus?.('connected', 'Verbunden'));
    c.on('data', (d) => this.onState?.(d));
    c.on('close', () => { this.onStatus?.('error', 'Verbindung getrennt – versuche erneut …'); this.retry(); });
  }
  retry() { clearTimeout(this.rt); this.rt = setTimeout(() => { if (this.peer && !this.peer.destroyed) this.join(); }, 3000); }
}

// ---------- Online games (peer to peer, one host and one guest) ----------
const ONLINE = PREFIX + 'on-';
export function onlineCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join('');
}
export class OnlineHost {
  constructor(code, { onMsg, onStatus, onJoin }) {
    this.code = code; this.onMsg = onMsg; this.onStatus = onStatus; this.onJoin = onJoin;
    if (typeof Peer === 'undefined') { onStatus?.('error', 'Bibliothek nicht geladen'); return; }
    this.peer = new Peer(ONLINE + code, { debug: 1, ...SERVER });
    this.peer.on('open', () => onStatus?.('ready', 'Warte auf Gegner …'));
    this.peer.on('connection', (conn) => {
      conn.on('open', () => { try { this.conn?.close(); } catch {} this.conn = conn; onStatus?.('connected', 'Gegner verbunden'); });
      conn.on('data', (d) => { if (conn === this.conn) this.onMsg?.(d); });
      conn.on('close', () => { if (conn === this.conn) onStatus?.('lost', 'Gegner getrennt – wartet auf Wiederverbindung …'); });
    });
    this.peer.on('disconnected', () => { clearTimeout(this.rt); this.rt = setTimeout(() => { try { if (!this.peer.destroyed) this.peer.reconnect(); } catch {} }, 3000); });
    this.peer.on('error', (e) => onStatus?.('error', e.type === 'unavailable-id' ? 'Raum-Code belegt' : 'Verbindungsfehler: ' + e.type));
  }
  send(m) { try { this.conn?.open && this.conn.send(m); } catch {} }
  get connected() { return !!this.conn?.open; }
  destroy() { clearTimeout(this.rt); try { this.peer?.destroy(); } catch {} }
}
export class OnlineGuest {
  constructor(code, { onMsg, onStatus, onOpen }) {
    this.code = code; this.onMsg = onMsg; this.onStatus = onStatus; this.onOpen = onOpen;
    if (typeof Peer === 'undefined') { onStatus?.('error', 'Bibliothek nicht geladen'); return; }
    this.peer = new Peer({ debug: 1, ...SERVER });
    this.peer.on('open', () => this.join());
    this.peer.on('error', (e) => { onStatus?.('error', e.type === 'peer-unavailable' ? 'Spiel nicht gefunden – ist der Link richtig und das Spiel beim Gastgeber offen?' : 'Verbindungsfehler: ' + e.type); this.retry(); });
    this.peer.on('disconnected', () => { try { if (!this.peer.destroyed) this.peer.reconnect(); } catch {} });
  }
  join() {
    this.onStatus?.('connecting', 'Verbinde …');
    const c = this.peer.connect(ONLINE + this.code, { reliable: true });
    c.on('open', () => { this.conn = c; this.onStatus?.('connected', 'Verbunden'); this.onOpen?.(); });
    c.on('data', (d) => this.onMsg?.(d));
    c.on('close', () => { this.onStatus?.('lost', 'Verbindung weg – versuche erneut …'); this.retry(); });
  }
  retry() { clearTimeout(this.rt); this.rt = setTimeout(() => { if (this.peer && !this.peer.destroyed && !this.conn?.open) this.join(); }, 3000); }
  send(m) { try { this.conn?.open && this.conn.send(m); } catch {} }
  get connected() { return !!this.conn?.open; }
  destroy() { clearTimeout(this.rt); try { this.peer?.destroy(); } catch {} }
}
