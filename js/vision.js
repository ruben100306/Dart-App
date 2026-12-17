// Computer vision for autoscoring: homography calibration + frame-difference dart detection.
import { R } from './board.js';

// ---------- Homography ----------
// Solve H (3x3, h33 = 1) mapping src[i] -> dst[i] for 4 point pairs.
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return [...h, 1];
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
export function apply(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}
// Calibration reference points: outer edge of double ring at the middle of 20, 6, 3, 11
export const CAL_TARGETS = [
  { x: 0, y: R.doubleOut, name: 'Doppel 20 (oben)' },
  { x: R.doubleOut, y: 0, name: 'Doppel 6 (rechts)' },
  { x: 0, y: -R.doubleOut, name: 'Doppel 3 (unten)' },
  { x: -R.doubleOut, y: 0, name: 'Doppel 11 (links)' },
];
// cal.points are normalised image coords (0..1)
export function calibrationMatrices(points) {
  const H = homography(points, CAL_TARGETS);
  const Hi = homography(CAL_TARGETS, points);
  return H && Hi ? { H, Hi } : null;
}

// ---------- Detector ----------
// One detector per camera. Feed it frames; it emits dart hits in board mm.
export class Detector {
  constructor(opts = {}) {
    this.W = opts.width || 480;
    this.sensitivity = opts.sensitivity ?? 0.5; // 0..1, learned/tuned
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.ref = null; this.prev = null; this.mask = null;
    this.state = 'idle'; this.stable = 0; this.cal = null;
    this.lastBlob = null; this.debug = null;
  }
  setCalibration(cal) { this.cal = cal; this.mask = null; this.ref = null; }
  get diffThreshold() { return Math.round(38 - this.sensitivity * 24); } // 14..38 grey levels
  grab(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return null;
    const H = Math.round((this.W * vh) / vw);
    if (this.canvas.width !== this.W || this.canvas.height !== H) {
      this.canvas.width = this.W; this.canvas.height = H; this.mask = null; this.ref = null;
    }
    this.ctx.drawImage(video, 0, 0, this.W, H);
    const d = this.ctx.getImageData(0, 0, this.W, H).data, g = new Uint8Array(this.W * H);
    // "colour-aware grey": luminance plus chroma, so a grey barrel on a red/green ring still differs
    for (let i = 0, j = 0; j < g.length; i += 4, j++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const lum = (r * 77 + gg * 150 + b * 29) >> 8;
      const chroma = Math.max(r, gg, b) - Math.min(r, gg, b);
      g[j] = Math.min(255, (lum * 3 + chroma * 2) / 4);
    }
    // light blur (box 3x1 + 1x3) to suppress sensor noise
    return blur(g, this.W, H);
  }
  buildMask() {
    const W = this.canvas.width, H = this.canvas.height, m = new Uint8Array(W * H);
    let n = 0;
    if (this.cal) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const b = apply(this.cal.H, { x: x / W, y: y / H });
        if (Math.hypot(b.x, b.y) < R.doubleOut + 25) { m[y * W + x] = 1; n++; }
      }
    }
    this.mask = m; this.maskCount = n || 1;
  }
  resetReference() { this.ref = null; this.state = 'idle'; }
  // Returns event: null | {type:'dart', x, y, conf, img} | {type:'clear'} | {type:'motion'}
  process(video) {
    if (!this.cal) return null;
    const g = this.grab(video);
    if (!g) return null;
    const W = this.canvas.width, H = this.canvas.height;
    if (!this.mask) this.buildMask();
    if (!this.ref) { this.ref = g; this.prev = g; return null; }
    const T = this.diffThreshold, m = this.mask;
    let motion = 0, change = 0;
    for (let i = 0; i < g.length; i++) {
      if (!m[i]) continue;
      if (Math.abs(g[i] - this.prev[i]) > T) motion++;
      if (Math.abs(g[i] - this.ref[i]) > T) change++;
    }
    this.prev = g;
    const mf = motion / this.maskCount, cf = change / this.maskCount;
    this.debug = { motion: mf, change: cf };
    const moving = mf > 0.0025;
    if (moving) { this.stable = 0; if (cf > 0.2) this.state = 'busy'; return mf > 0.02 ? { type: 'motion' } : null; }
    this.stable++;
    if (this.stable < 2) return null;
    // scene is still
    if (this.state === 'busy') {
      // big change happened (hand / pulling darts): accept new reference
      this.state = 'idle'; this.ref = g;
      return { type: 'clear' };
    }
    if (cf < 0.0006) return null; // nothing new
    if (cf > 0.12) { this.ref = g; return { type: 'clear' }; }
    const hit = this.findDart(g, W, H, T);
    this.ref = g; // absorb dart into reference
    if (!hit) return { type: 'noise' };
    const b = apply(this.cal.H, { x: hit.x / W, y: hit.y / H });
    // board-space vector for one pixel step further along the dart axis towards the tip
    const b2 = apply(this.cal.H, { x: (hit.x + hit.dx) / W, y: (hit.y + hit.dy) / H });
    return { type: 'dart', x: b.x, y: b.y, ax: b2.x - b.x, ay: b2.y - b.y, conf: hit.conf, px: hit };
  }
  findDart(g, W, H, T) {
    const ref = this.ref, m = this.mask, on = new Uint8Array(W * H);
    for (let i = 0; i < on.length; i++) if (m[i] && Math.abs(g[i] - ref[i]) > T) on[i] = 1;
    // connected components (8-neighbourhood); a dart often splits into pieces (tip, barrel, flight)
    // where it matches the board colour, so merge all sizeable pieces near the largest one.
    const lab = new Int32Array(W * H), stack = [], comps = [];
    let id = 0;
    for (let s = 0; s < on.length; s++) {
      if (!on[s] || lab[s]) continue;
      id++; const pts = []; stack.push(s); lab[s] = id;
      while (stack.length) {
        const p = stack.pop(); pts.push(p);
        const px = p % W, py = (p / W) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx, y = py + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const q = y * W + x;
          if (on[q] && !lab[q]) { lab[q] = id; stack.push(q); }
        }
      }
      if (pts.length >= 4) {
        let cx = 0, cy = 0; for (const p of pts) { cx += p % W; cy += (p / W) | 0; }
        comps.push({ pts, cx: cx / pts.length, cy: cy / pts.length });
      }
    }
    if (!comps.length) return null;
    comps.sort((a, b) => b.pts.length - a.pts.length);
    const main = comps[0], reach = W * 0.22;
    let best = [];
    for (const c of comps) if (c === main || Math.hypot(c.cx - main.cx, c.cy - main.cy) < reach) best = best.concat(c.pts);
    if (!best || best.length < 12) return null;
    // PCA of the blob → dart axis
    let mx = 0, my = 0;
    for (const p of best) { mx += p % W; my += (p / W) | 0; }
    mx /= best.length; my /= best.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of best) { const dx = (p % W) - mx, dy = ((p / W) | 0) - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy, l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)), l2 = tr - l1;
    let ax = sxy, ay = l1 - sxx;
    if (Math.abs(ax) + Math.abs(ay) < 1e-9) { ax = 1; ay = 0; }
    const al = Math.hypot(ax, ay); ax /= al; ay /= al;
    const proj = best.map((p) => ((p % W) - mx) * ax + (((p / W) | 0) - my) * ay);
    let lo = Infinity, hi = -Infinity;
    for (const v of proj) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const len = hi - lo, cut = len * 0.18;
    let nLo = 0, nHi = 0;
    for (const v of proj) { if (v < lo + cut) nLo++; else if (v > hi - cut) nHi++; }
    // The tip is the thin end; the flight is the wide end. Darts seen by a fixed camera also point
    // in a similar direction every time, so a learned direction prior breaks ties.
    let score = Math.log((nHi + 1) / (nLo + 1)); // > 0 → low end is thinner
    const pr = this.dirPrior;
    if (pr && pr.n >= 3) score += -(ax * pr.x + ay * pr.y) * Math.min(1.5, 0.3 * pr.n);
    const tipLow = score >= 0;
    const edge = len * 0.04;
    let tx = 0, ty = 0, c = 0;
    best.forEach((p, i) => {
      if (tipLow ? proj[i] < lo + edge : proj[i] > hi - edge) { tx += p % W; ty += (p / W) | 0; c++; }
    });
    tx /= c; ty /= c;
    const elong = Math.sqrt(l1 / Math.max(l2, 1e-6));
    const ratio = Math.max(nLo, nHi) / Math.max(1, Math.min(nLo, nHi));
    const conf = Math.max(0.05, Math.min(1, (elong / 6) * 0.6 + Math.min(ratio / 3, 1) * 0.4));
    const sgn = tipLow ? -1 : 1; // unit step from body towards tip
    // update direction prior from clear-cut cases
    if (Math.abs(Math.log((nHi + 1) / (nLo + 1))) > 0.5 && elong > 3) {
      const p = (this.dirPrior ||= { x: 0, y: 0, n: 0 }), k = 1 / Math.min(p.n + 1, 20);
      p.x += (ax * sgn - p.x) * k; p.y += (ay * sgn - p.y) * k; p.n++;
      const l = Math.hypot(p.x, p.y) || 1; p.x /= l; p.y /= l;
    }
    return { x: tx, y: ty, dx: ax * sgn, dy: ay * sgn, conf, size: best.length, elong };
  }
}
function blur(g, W, H) {
  const t = new Uint8Array(g.length), o = new Uint8Array(g.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    t[i] = (g[i - (x > 0)] + g[i] * 2 + g[i + (x < W - 1)]) >> 2;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    o[i] = (t[i - (y > 0) * W] + t[i] * 2 + t[i + (y < H - 1) * W]) >> 2;
  }
  return o;
}
