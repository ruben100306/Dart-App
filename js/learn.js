// Self-learning correction model.
// Every confirmed or corrected dart becomes a training sample (raw camera estimate → true position).
// The model learns per camera:
//  - a local displacement field (weighted k-nearest-neighbours in board space),
//  - the camera's remaining error (used to weight cameras when fusing),
//  - detector sensitivity (missed darts → more sensitive, false alarms → less sensitive).
import { segmentAt, label } from './board.js';

const KEY = 'dartapp.model.v1';
const MAX = 800;

export class Learner {
  constructor() {
    this.data = { cams: {}, history: [], version: 2 };
    this.load();
  }
  cam(id) {
    const c = (this.data.cams[id] ||= { samples: [], err2: 400, n: 0, sensitivity: 0.5, misses: 0, phantoms: 0 });
    c.ext ??= 0; // learned hidden-tip length in camera pixels (the thin steel point is often invisible)
    return c;
  }
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && d.cams) {
        // v2: the tip is now found differently; corrections learned for the old detector would only distort it
        if ((d.version || 1) < 2) { for (const c of Object.values(d.cams)) { c.samples = []; c.ext = 0; c.err2 = 400; c.n = 0; delete c.dir; } d.version = 2; }
        this.data = d;
      }
    } catch {}
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch {} }
  reset() { this.data = { cams: {}, history: [], version: 2 }; this.save(); }
  export() { return JSON.stringify(this.data); }
  import(json) { const d = JSON.parse(json); if (!d.cams) throw new Error('Keine Modelldatei'); this.data = d; this.save(); }

  // apply learned tip extension along the dart axis
  extend(camId, o) {
    const c = this.data.cams[camId];
    if (!c || !c.ext || o.ax == null) return { x: o.x, y: o.y };
    return { x: o.x + o.ax * c.ext, y: o.y + o.ay * c.ext };
  }
  // predicted displacement at (extended) point p
  offset(camId, p) {
    const c = this.data.cams[camId];
    if (!c || !c.samples.length) return { dx: 0, dy: 0, support: 0 };
    let gx = 0, gy = 0, gw = 0, lx = 0, ly = 0, lw = 0;
    const s2 = 2 * 28 * 28;
    for (const s0 of c.samples) {
      const e = this.extend(camId, { x: s0.rx, y: s0.ry, ax: s0.ax, ay: s0.ay });
      const s = { ...s0, rx: e.x, ry: e.y };
      const dx = s.tx - s.rx, dy = s.ty - s.ry;
      // robust weight: big residuals are detection failures, not a systematic bias
      const w0 = (s.w ?? 1) / (1 + (dx * dx + dy * dy) / (22 * 22));
      gx += dx * w0; gy += dy * w0; gw += w0;
      const d2 = (s.rx - p.x) ** 2 + (s.ry - p.y) ** 2;
      const w = Math.exp(-d2 / s2) * w0;
      lx += dx * w; ly += dy * w; lw += w;
    }
    const n = c.samples.length;
    const shrinkG = n / (n + 4);
    const gX = (gx / gw) * shrinkG, gY = (gy / gw) * shrinkG;
    const a = lw / (lw + 1.5); // trust local field where we have nearby samples
    const X = a * (lx / Math.max(lw, 1e-9)) + (1 - a) * gX, Y = a * (ly / Math.max(lw, 1e-9)) + (1 - a) * gY;
    return { dx: X, dy: Y, support: lw };
  }
  correct(camId, raw) {
    const p = this.extend(camId, raw);
    const o = this.offset(camId, p);
    return { x: p.x + o.dx, y: p.y + o.dy };
  }

  // Fuse several camera observations [{cam, x, y, conf}] into one board position.
  fuse(obs) {
    if (!obs.length) return null;
    const cs = obs.map((o) => {
      const c = this.cam(o.cam), p = this.correct(o.cam, o);
      return { ...p, ax: o.ax, ay: o.ay, cam: o.cam, w: (o.conf || 0.5) / Math.max(c.err2, 4), err: Math.sqrt(c.err2) };
    });
    cs.sort((a, b) => b.w - a.w);
    // one camera: uncertainty from its learned error
    if (cs.length === 1) { const c = this.cam(cs[0].cam); return { x: cs[0].x, y: cs[0].y, cams: cs, used: [cs[0].cam], sigma: c.n < 15 ? 2.5 : Math.min(4, Math.max(2, cs[0].err * 0.4)) }; }
    const [a, b] = cs;
    // Two or three cameras: each camera sees the dart as a line; mapped onto the board this line runs through
    // the tip (the tip sits on the board). Where the lines cross is the tip, even when the tip itself is
    // hidden behind the barrel. With three cameras every pair gives a crossing; wide angles count more.
    let sx = 0, sy = 0, sw = 0, mx = 0, my = 0, mw = 0, spread = 0; const used = new Set();
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const p = cs[i], q = cs[j];
      if (p.ax == null || q.ax == null) continue;
      const lp = Math.hypot(p.ax, p.ay), lq = Math.hypot(q.ax, q.ay);
      if (lp < 1e-6 || lq < 1e-6) continue;
      const ux = p.ax / lp, uy = p.ay / lp, vx = q.ax / lq, vy = q.ay / lq, cr = ux * vy - uy * vx;
      if (Math.abs(cr) <= 0.34) continue; // lines must cross at more than ~20°
      const dx = q.x - p.x, dy = q.y - p.y, t = (dx * vy - dy * vx) / cr, s = (dx * uy - dy * ux) / cr;
      if (Math.abs(t) >= 22 || Math.abs(s) >= 22) continue;
      const w = Math.abs(cr) * (p.w + q.w);
      sx += (p.x + t * ux) * w; sy += (p.y + t * uy) * w; sw += w;
      mx += (p.x * p.w + q.x * q.w) / (p.w + q.w) * w; my += (p.y * p.w + q.y * q.w) / (p.w + q.w) * w; mw += w;
      spread = Math.max(spread, Math.hypot(p.x - q.x, p.y - q.y)); used.add(p.cam); used.add(q.cam);
    }
    if (sw > 0) {
      const ix = sx / sw, iy = sy / sw;
      return { x: ix * 0.75 + (mx / mw) * 0.25, y: iy * 0.75 + (my / mw) * 0.25, cams: cs, used: [...used], cross: true, sigma: Math.min(5, Math.max(used.size > 2 ? 1.6 : 2, spread / 4)) };
    }
    const gap = Math.hypot(a.x - b.x, a.y - b.y);
    if (gap > 30) return { x: a.x, y: a.y, cams: cs, used: [a.cam], sigma: 8 };
    let x = 0, y = 0, w = 0;
    for (const c of cs) { x += c.x * c.w; y += c.y * c.w; w += c.w; }
    return { x: x / w, y: y / w, cams: cs, used: cs.map((c) => c.cam), sigma: Math.min(8, Math.max(2.5, gap / 2)) };
  }

  // Train with the true position of a dart. obs = raw camera observations, truth = {x,y}
  // corrected = whether the user had to fix it (stronger sample).
  learn(obs, truth, corrected) {
    const fused = this.fuse(obs);
    const predSeg = fused ? label(segmentAt(fused.x, fused.y)) : 'Miss';
    const trueSeg = label(segmentAt(truth.x, truth.y));
    for (const o of obs) {
      const c = this.cam(o.cam);
      const p = this.correct(o.cam, o);
      const e2 = (p.x - truth.x) ** 2 + (p.y - truth.y) ** 2;
      c.err2 = c.err2 * 0.9 + Math.min(e2, 3600) * 0.1;
      c.n++;
      // learn hidden tip length: residual projected on the dart axis (in pixels), robust EMA
      if (o.ax != null) {
        const a2 = o.ax * o.ax + o.ay * o.ay;
        if (a2 > 1e-6) {
          const steps = ((truth.x - o.x) * o.ax + (truth.y - o.y) * o.ay) / a2;
          const perp = Math.abs((truth.x - o.x) * o.ay - (truth.y - o.y) * o.ax) / Math.sqrt(a2);
          if (steps > -10 && steps < 60 && perp < 15) c.ext = c.ext + (steps - c.ext) * (corrected ? 0.15 : 0.05);
        }
      }
      c.samples.push({ rx: o.x, ry: o.y, ax: o.ax, ay: o.ay, tx: truth.x, ty: truth.y, w: corrected ? 1 : 0.35, t: Date.now() });
      if (c.samples.length > MAX) c.samples.splice(0, c.samples.length - MAX);
    }
    this.data.history.push({ t: Date.now(), ok: predSeg === trueSeg ? 1 : 0 });
    if (this.data.history.length > 2000) this.data.history.splice(0, this.data.history.length - 2000);
    this.save();
    return predSeg === trueSeg;
  }
  // Detector feedback
  missed(camIds) { for (const id of camIds) { const c = this.cam(id); c.misses++; c.sensitivity = Math.min(0.95, c.sensitivity + 0.03); } this.data.history.push({ t: Date.now(), ok: 0 }); this.save(); }
  phantom(camIds) { for (const id of camIds) { const c = this.cam(id); c.phantoms++; c.sensitivity = Math.max(0.1, c.sensitivity - 0.03); } this.data.history.push({ t: Date.now(), ok: 0 }); this.save(); }

  stats() {
    const h = this.data.history, last = h.slice(-50);
    const acc = last.length ? last.reduce((a, b) => a + b.ok, 0) / last.length : 0;
    // learning curve: accuracy per block of 20 darts
    const curve = [];
    for (let i = 0; i < h.length; i += 20) { const b = h.slice(i, i + 20); curve.push(b.reduce((a, x) => a + x.ok, 0) / b.length); }
    const cams = Object.entries(this.data.cams).map(([id, c]) => ({ id, ext: c.ext || 0, samples: c.samples.length, err: Math.sqrt(c.err2), sensitivity: c.sensitivity, misses: c.misses, phantoms: c.phantoms }));
    return { total: h.length, acc, curve: curve.slice(-30), cams };
  }
}
