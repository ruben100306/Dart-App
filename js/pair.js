// Phone ↔ tablet pairing over WebRTC (PeerJS public broker for the handshake only;
// the video itself flows directly between the two devices in the local network).
/* global Peer */
const PREFIX = 'dartapp-v1-';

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
export const remoteUrl = (code) => `${location.origin}${location.pathname}?cam=${code}`;

// Host side (tablet): waits for phones; calls onStream(stream, peerId) for each phone.
export class PairHost {
  constructor(code, { onStream, onStatus, onClose }) {
    this.code = code; this.onStream = onStream; this.onStatus = onStatus; this.onClose = onClose;
    this.calls = new Map();
    this.start();
  }
  start() {
    if (typeof Peer === 'undefined') { this.onStatus?.('error', 'Kopplungs-Bibliothek nicht geladen'); return; }
    this.peer = new Peer(PREFIX + this.code, { debug: 1 });
    this.peer.on('open', () => this.onStatus?.('ready', 'Bereit – Handy kann sich verbinden'));
    this.peer.on('call', (call) => {
      call.answer();
      call.on('stream', (s) => { this.calls.set(call.peer, call); this.onStream?.(s, call.peer); this.onStatus?.('connected', 'Handy verbunden'); });
      call.on('close', () => { this.calls.delete(call.peer); this.onClose?.(call.peer); this.onStatus?.('ready', 'Handy getrennt – wartet'); });
      call.on('error', () => this.onClose?.(call.peer));
    });
    this.peer.on('connection', (conn) => { this.conn = conn; });
    this.peer.on('disconnected', () => { clearTimeout(this.rt); this.rt = setTimeout(() => { try { if (!this.peer.destroyed) this.peer.reconnect(); } catch {} }, 5000); });
    this.peer.on('error', (e) => {
      if (e.type === 'unavailable-id') this.onStatus?.('error', 'Code ist schon in Benutzung (App in anderem Tab offen?)');
      else this.onStatus?.('error', 'Verbindungsfehler: ' + e.type);
    });
  }
  destroy() { clearTimeout(this.rt); try { this.peer?.destroy(); } catch {} }
}

// Phone side: sends its camera stream to the tablet.
export class PairClient {
  constructor(code, stream, { onStatus }) {
    this.code = code; this.stream = stream; this.onStatus = onStatus;
    this.connect();
  }
  connect() {
    if (typeof Peer === 'undefined') { this.onStatus?.('error', 'Kopplungs-Bibliothek nicht geladen'); return; }
    this.peer = new Peer({ debug: 1 });
    this.peer.on('open', () => this.callHost());
    this.peer.on('error', (e) => {
      this.onStatus?.('error', e.type === 'peer-unavailable' ? 'Tablet nicht gefunden – ist die Kamera-Seite dort offen?' : 'Fehler: ' + e.type);
      clearTimeout(this.retry); this.retry = setTimeout(() => this.callHost(), 4000);
    });
  }
  callHost() {
    if (!this.peer || this.peer.destroyed) return;
    this.onStatus?.('connecting', 'Verbinde mit Tablet …');
    this.call = this.peer.call(PREFIX + this.code, this.stream);
    if (!this.call) return;
    this.call.on('close', () => { this.onStatus?.('error', 'Verbindung getrennt – versuche erneut …'); clearTimeout(this.retry); this.retry = setTimeout(() => this.callHost(), 3000); });
    // PeerJS has no "answered" event on the caller; detect via ICE state
    const pc = this.call.peerConnection;
    const check = () => {
      const s = pc?.iceConnectionState;
      if (s === 'connected' || s === 'completed') this.onStatus?.('connected', 'Verbunden – Kamera wird übertragen');
      if (s === 'failed') this.onStatus?.('error', 'Verbindung fehlgeschlagen – gleiches WLAN?');
    };
    pc?.addEventListener('iceconnectionstatechange', check);
  }
  replaceStream(stream) {
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    const sender = this.call?.peerConnection?.getSenders().find((s) => s.track?.kind === 'video');
    if (sender && track) sender.replaceTrack(track); else this.callHost();
  }
  destroy() { clearTimeout(this.retry); try { this.peer?.destroy(); } catch {} }
}
