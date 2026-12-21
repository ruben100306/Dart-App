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
  setCalibration(cal) { this.cal = cal; this.mask = null; this.ref = null; this.forgetBoard(); }
  // tracking update: keep the reference image unless the picture really moved
  updateCalibration(cal, resetRef) { this.cal = cal; this.mask = null; if (resetRef) { this.ref = null; this.state = 'idle'; this.forgetBoard(); } }
  get diffThreshold() { return Math.round(38 - this.sensitivity * 24); } // 14..38 grey levels
  grab(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return null;
    const H = Math.round((this.W * vh) / vw);
    if (this.canvas.width !== this.W || this.canvas.height !== H) {
      this.canvas.width = this.W; this.canvas.height = H; this.mask = null; this.ref = null; this.forgetBoard();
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
    let n = 0, no = 0;
    if (this.cal) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const b = apply(this.cal.H, { x: x / W, y: y / H });
        const r = Math.hypot(b.x, b.y);
        if (r < R.doubleOut + 25) { m[y * W + x] = 1; n++; }
        else if (r < R.doubleOut + 110) { m[y * W + x] = 2; no++; } // surround: a hand or arm shows up here first
      }
    }
    this.mask = m; this.maskCount = n || 1; this.outerCount = no || 1;
  }
  // new reference, but keep what the empty board looks like (the darts may still be in the board)
  resetReference() { this.ref = null; this.state = 'idle'; }
  // the picture changed completely (other camera position, other size): the empty board is unknown again
  forgetBoard() { this.empty = null; this.dartMask = null; }
  // the board is empty now: remember it as the empty board
  setEmpty(g) { this.empty = g.slice(); this.dartMask = null; }
  // fit a ≈ gain·b + off on board pixels that did not change (skip = pixels to leave out)
  fitLight(a, b, skip) {
    const m = this.mask; let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < a.length; i += 3) if (m[i] === 1 && !(skip && skip(i))) { const x = b[i], y = a[i]; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    if (n < 50) return { gain: 1, off: 0 };
    const den = n * sxx - sx * sx;
    let gain = den > 1e-6 ? (n * sxy - sx * sy) / den : 1; gain = Math.min(1.5, Math.max(0.6, gain));
    return { gain, off: (sy - gain * sx) / n };
  }
  // remember where darts sit (slightly widened), and keep the empty board up to date everywhere else
  addDart(pix, g) {
    if (!pix.length && !this.dartMask) return; // no darts known: leave the empty board as it is
    const W = this.canvas.width, H = this.canvas.height, dm = (this.dartMask ||= new Uint8Array(W * H));
    for (const p of pix) {
      const x = p % W, y = (p / W) | 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) dm[yy * W + xx] = 1; }
    }
    if (this.empty) for (let i = 0; i < g.length; i++) if (!dm[i]) this.empty[i] = g[i];
  }
  // do the darts we know of look like the empty board again? (share of the dart area)
  dartsGone(g, T) {
    const dm = this.dartMask, e = this.empty;
    if (!e) return true;
    if (!dm) { // no darts known: is the whole board like the empty one? (darts may have come in unseen)
      const L = this.fitLight(g, e);
      let n = 0, diff = 0;
      for (let i = 0; i < g.length; i++) if (this.mask[i] === 1) { n++; if (Math.abs(g[i] - L.gain * e[i] - L.off) > T) diff++; }
      return diff / Math.max(1, n) < 0.006;
    }
    // look only at the pixels where the darts really showed (they differed from the empty board until now)
    const ref = this.ref, L = this.fitLight(g, e, (i) => dm[i]), Lr = this.fitLight(ref, e, (i) => dm[i]);
    let n = 0, back = 0;
    for (let i = 0; i < g.length; i++) {
      if (!dm[i] || this.mask[i] !== 1 || Math.abs(ref[i] - Lr.gain * e[i] - Lr.off) <= T) continue;
      n++; if (Math.abs(g[i] - L.gain * e[i] - L.off) <= T) back++;
    }
    return n < 10 || back / n > 0.6;
  }
  // share of changed pixels that match the empty board (≈1 when darts were removed, ≈0 for a new dart)
  removed(g, T) {
    const ref = this.ref, e = this.empty, m = this.mask, gain = this.gain || 1, off = this.off || 0, dm = this.dartMask;
    const changed = (i) => Math.abs(g[i] - gain * ref[i] - off) > T;
    const skip = (i) => changed(i) || (dm && dm[i]);
    const Lg = this.fitLight(g, e, skip), Lr = this.fitLight(ref, e, skip);
    let n = 0, back = 0, inDart = 0, dNow = 0, dBefore = 0;
    for (let i = 0; i < g.length; i++) {
      if (m[i] !== 1 || !changed(i)) continue;
      n++;
      const a = Math.abs(g[i] - Lg.gain * e[i] - Lg.off);
      if (a <= T) back++;
      dNow += a; dBefore += Math.abs(ref[i] - Lr.gain * e[i] - Lr.off);
      if (dm && dm[i]) inDart++;
    }
    if (n <= 10) return false;
    // where it changed, the picture looks like the empty board again (absolute, or clearly closer than before),
    // or it changed almost only where darts were
    return back / n > 0.6 || dNow < 0.45 * dBefore || (dm && inDart / n > 0.85);
  }
  get geo() {
    if (!this.cal) return null;
    const W = this.canvas.width, H = this.canvas.height;
    if (!this._geo || this._geo.cal !== this.cal || this._geo.W !== W) this._geo = { ...camGeom(this.cal.Hi, W, H), cal: this.cal };
    return this._geo.ok ? this._geo : null;
  }
  // The camera geometry (from the calibration) tells in which image direction a dart sticks out of the board
  // at every spot. The tip is the far end of the changed pixels on the side towards the board, the flight the other end.
  dartByGeometry(comps, on, W, H) {
    const G = this.geo, main = comps[0];
    const total = comps.reduce((a, c) => a + c.pts.length, 0);
    const b0 = geoToBoard(G, main.cx, main.cy, 0), p0 = geoProj(G, b0.x, b0.y, 0), p1 = geoProj(G, b0.x, b0.y, 60);
    let ux = p1.x - p0.x, uy = p1.y - p0.y; const L60 = Math.hypot(ux, uy) || 1; ux /= L60; uy /= L60; // tip -> flight
    // a single dart changes about 0.3–1.5 × L60² pixels; much more = darts pulled, a hand, the light
    if (total > 5 * L60 * L60 + 60) return { big: true };
    if (total < 16) return null; // a few pixels: sensor noise or a flight edge, not a dart
    // pieces of the same dart: near the main piece, on the tip side
    const pts = [], used = new Set();
    for (const c of comps) {
      const al = (c.cx - main.cx) * ux + (c.cy - main.cy) * uy, d = Math.hypot(c.cx - main.cx, c.cy - main.cy);
      // pieces of the same dart lie on its line (towards the board); a piece off to the side is another dart
      const perp = Math.abs(-(c.cx - main.cx) * uy + (c.cy - main.cy) * ux);
      if (c === main || (d < 3 * L60 && al < 0.3 * L60 && perp < Math.max(8, 0.9 * L60))) { used.add(c); for (const p of c.pts) pts.push(p); }
    }
    if (pts.length < 8) return null;
    // dart axis from the pixels (darts do not stick out exactly straight); fall back to the geometric direction
    let mx = 0, my = 0;
    for (const p of pts) { mx += p % W; my += (p / W) | 0; }
    mx /= pts.length; my /= pts.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of pts) { const dx = (p % W) - mx, dy = ((p / W) | 0) - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy, l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)), l2 = tr - l1;
    let ax = sxy, ay = l1 - sxx;
    if (Math.abs(ax) + Math.abs(ay) < 1e-9) { ax = 1; ay = 0; }
    const al = Math.hypot(ax, ay); ax /= al; ay /= al;
    const elong = Math.sqrt(l1 / Math.max(l2, 1e-6));
    // the geometry decides which end is the tip: the end towards the board
    if (ax * -ux + ay * -uy < 0) { ax = -ax; ay = -ay; }
    if (elong < 1.6 || ax * -ux + ay * -uy < 0.5) { ax = -ux; ay = -uy; } // blob too round or axis implausible
    // tip = far end on the tip side, using only pixels close to the dart line (not a second dart)
    const proj = [], keep = [];
    for (const p of pts) {
      const x = (p % W) - mx, y = ((p / W) | 0) - my;
      if (Math.abs(-x * ay + y * ax) < Math.max(3, 0.35 * L60)) { proj.push(x * ax + y * ay); keep.push(p); }
    }
    if (keep.length < 6) return null;
    const sorted = [...proj].sort((a, b) => a - b), end = sorted[Math.max(0, sorted.length - 1 - Math.floor(sorted.length * 0.01))];
    let tx = 0, ty = 0, n = 0;
    keep.forEach((p, k) => { if (proj[k] <= end && proj[k] >= end - Math.max(1.5, 0.05 * L60)) { tx += p % W; ty += (p / W) | 0; n++; } });
    if (!n) return null;
    tx /= n; ty /= n;
    const conf = Math.max(0.1, Math.min(1, (elong / 5) * 0.6 + 0.4));
    return { x: tx, y: ty, dx: ax, dy: ay, conf, size: total, elong, geo: L60, pix: pts, used };
  }

  // full-resolution grey frame (for sub-pixel tip refinement)
  grabFull(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return null;
    const c = (this.fc ||= document.createElement('canvas')), x = (this.fctx ||= c.getContext('2d', { willReadFrequently: true }));
    const sc = Math.min(1, 1280 / vw);
    const W = Math.round(vw * sc), H = Math.round(vh * sc);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    x.drawImage(video, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      g[j] = Math.min(255, (((r * 77 + gg * 150 + b * 29) >> 8) * 3 + (Math.max(r, gg, b) - Math.min(r, gg, b)) * 2) / 4);
    }
    return { g, W, H };
  }
  setRef(g, video) { this.ref = g; this.onset = new Uint16Array(g.length); this.fullRef = video ? this.grabFull(video) : null; if (this.keepSnaps && video) this.refJpg = this.snapNow(video); }
  // colour JPEG of the current frame (training diagnostics only)
  snapNow(video) {
    try { const c = (this.sc ||= document.createElement('canvas')), s = Math.min(1, 1280 / video.videoWidth); c.width = Math.round(video.videoWidth * s); c.height = Math.round(video.videoHeight * s); c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.82); } catch { return null; }
  }
  // Look at the tip region in full resolution and move the tip to the furthest changed pixel along the dart axis.
  refineTip(hit, video) {
    const fr = this.fullRef; if (!fr) return hit;
    const cur = this.grabFull(video); if (!cur || cur.W !== fr.W) return hit;
    if (hit.geo) { // full resolution: follow the thin steel point from the barrel down to the board
      const s = fr.W / this.canvas.width, gain = this.gain || 1, off = this.off || 0;
      const T = Math.max(7, this.diffThreshold * 0.45), dx = hit.dx, dy = hit.dy, L = hit.geo * s;
      const at = (px, py) => {
        let best = 0;
        for (let k = -2; k <= 2; k++) {
          const x = Math.round(px - k * dy), y = Math.round(py + k * dx);
          if (x < 0 || y < 0 || x >= fr.W || y >= fr.H) continue;
          const i = y * fr.W + x, v = Math.abs(cur.g[i] - gain * fr.g[i] - off);
          if (v > best) best = v;
        }
        return best;
      };
      // first step back into the barrel a little, then walk out towards the board while the line continues
      let x0 = hit.x * s - dx * 0.15 * L, y0 = hit.y * s - dy * 0.15 * L, last = 0;
      const maxLen = 2.2 * L, gap = Math.max(5, 0.14 * L);
      for (let t = 1; t < maxLen; t++) {
        if (at(x0 + dx * t, y0 + dy * t) > T) last = t;
        else if (t - last > gap) break;
      }
      if (last < 0.15 * L) return hit; // nothing beyond the barrel
      return { ...hit, x: (x0 + dx * last) / s, y: (y0 + dy * last) / s, refined: true };
    }
    const s = fr.W / this.canvas.width, cx = hit.x * s, cy = hit.y * s, Rw = Math.round(14 * s);
    const T = this.diffThreshold, pts = [];
    for (let y = Math.max(0, Math.round(cy - Rw)); y < Math.min(fr.H, cy + Rw); y++)
      for (let x = Math.max(0, Math.round(cx - Rw)); x < Math.min(fr.W, cx + Rw); x++) {
        const i = y * fr.W + x;
        if (Math.abs(cur.g[i] - fr.g[i]) > T) pts.push([x, y, (x - cx) * hit.dx + (y - cy) * hit.dy]);
      }
    if (pts.length < 6) return hit;
    pts.sort((a, b) => b[2] - a[2]);
    const top = pts.slice(0, Math.max(3, Math.round(pts.length * 0.04)));
    const tx = top.reduce((a, p) => a + p[0], 0) / top.length, ty = top.reduce((a, p) => a + p[1], 0) / top.length;
    if (Math.hypot(tx - cx, ty - cy) > Rw) return hit;
    return { ...hit, x: tx / s, y: ty / s, refined: true };
  }
  // Returns event: null | {type:'dart', x, y, conf, img} | {type:'clear'} | {type:'motion'}
  process(video) {
    if (!this.cal) return null;
    const g = this.grab(video);
    if (!g) return null;
    const W = this.canvas.width, H = this.canvas.height;
    if (!this.mask) this.buildMask();
    if (!this.ref) { this.setRef(g, video); this.prev = g; if (!this.empty) this.setEmpty(g); return null; }
    const T = this.diffThreshold, m = this.mask;
    // global light change (auto exposure, white balance, clouds): fit g ≈ gain·ref + off on the board, take it out
    let n0 = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < g.length; i += 5) if (m[i] === 1) { const x = this.ref[i], y = g[i]; n0++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    let gain = 1, off = 0;
    if (n0 > 50) { const den = n0 * sxx - sx * sx; gain = den > 1e-6 ? (n0 * sxy - sx * sy) / den : 1; gain = Math.min(1.4, Math.max(0.7, gain)); off = (sy - gain * sx) / n0; }
    this.gain = gain; this.off = off;
    // the surround often changes brightness on its own (auto exposure, ring light): fit that too, frame to frame
    let o0 = 0, ox = 0, oy = 0, oxx = 0, oxy = 0;
    for (let i = 0; i < g.length; i += 5) if (m[i] === 2) { const x = this.prev[i], y = g[i]; o0++; ox += x; oy += y; oxx += x * x; oxy += x * y; }
    let og = 1, oo = 0;
    if (o0 > 50) { const den = o0 * oxx - ox * ox; og = den > 1e-6 ? (o0 * oxy - ox * oy) / den : 1; og = Math.min(1.6, Math.max(0.6, og)); oo = (oy - og * ox) / o0; }
    const frame = (this.frame = (this.frame || 0) + 1) & 0xffff || 1, on = this.onset;
    let motion = 0, change = 0, outerMotion = 0;
    for (let i = 0; i < g.length; i++) {
      const k = m[i];
      if (!k) continue;
      const mv = Math.abs(g[i] - this.prev[i]) > T;
      if (k === 2) { if (Math.abs(g[i] - og * this.prev[i] - oo) > T) outerMotion++; continue; }
      if (mv) motion++;
      if (Math.abs(g[i] - gain * this.ref[i] - off) > T) { change++; if (!on[i]) on[i] = frame; }
    }
    const last = this.prev;
    this.prev = g;
    const mf = motion / this.maskCount, cf = change / this.maskCount, of = outerMotion / this.outerCount;
    this.debug = { motion: mf, change: cf, outer: of };
    // something moves next to the board (hand pulling darts, arm, body): wait until it is gone
    const person = of > 0.03;
    if (mf > 0.0025 || person) { this.stable = 0; if (cf > 0.2 || person) this.state = 'busy'; return mf > 0.02 || person ? { type: 'motion' } : null; }
    this.stable++;
    if (this.stable < 2) return null;
    // scene is still
    if (this.state === 'busy') { this.state = 'idle'; return this.settle(g, video, T); }
    if (this.queue?.length) return this.queue.shift();
    if (cf < 0.0006) return null; // nothing new
    if (cf > 0.12) return this.settle(g, video, T);
    let hit = this.findDart(g, W, H, T);
    if (hit?.big) return { ...this.settle(g, video, T), big: true };
    // darts pulled out (or one fell out): where something changed, the picture looks like the empty board again
    if (hit && this.empty && this.removed(g, T)) return { ...this.settle(g, video, T), removed: true };
    if (!hit) { this.setRef(g, video); this.addDart([], g); return { type: 'noise' }; }
    // one or two new darts (two when they landed shortly one after the other); order = when each appeared
    // A dart that is really in the board was already there in the last picture and does not move.
    // Something that showed up only now or moves (a dart flying past, a wobbling flight) waits a frame.
    const fresh = (h) => { let now = 0, mv = 0; for (const p of h.pix) { if (on[p] === frame) now++; if (Math.abs(g[p] - last[p]) > T) mv++; } return now > 0.6 * h.pix.length || mv > 0.35 * h.pix.length; };
    if (fresh(hit)) { this.waited = (this.waited || 0) + 1; if (this.waited < 4) return null; }
    this.waited = 0;
    if (hit.next && fresh(hit.next)) hit.next = null;
    const hits = [hit, hit.next].filter(Boolean);
    for (const h of hits) { let t = 0; for (const p of h.pix) t += on[p] || frame; h.onset = t / h.pix.length; }
    hits.sort((a, b) => a.onset - b.onset);
    const snapAfter = this.keepSnaps ? this.snapNow(video) : null, refJpg = this.refJpg;
    const evs = hits.map((h0) => {
      const h = this.refineTip(h0, video);
      const b = apply(this.cal.H, { x: h.x / W, y: h.y / H });
      // board-space vector for one pixel step further along the dart axis towards the tip
      const b2 = apply(this.cal.H, { x: (h.x + h.dx) / W, y: (h.y + h.dy) / H });
      return { type: 'dart', x: b.x, y: b.y, ax: b2.x - b.x, ay: b2.y - b.y, conf: hits.length > 1 ? h.conf * 0.8 : h.conf, px: { x: h.x / W, y: h.y / H, dx: h.dx, dy: h.dy, size: h.size, elong: h.elong }, snap: snapAfter ? { before: refJpg, after: snapAfter } : null };
    });
    for (const h of hits) this.addDart(h.pix, g);
    this.setRef(g, video); // absorb dart(s) into reference
    this.queue = evs.slice(1);
    return evs[0];
  }
  // after a big change (hand, darts pulled, light, camera bumped): new reference; were the darts taken out?
  settle(g, video, T) {
    const gone = this.dartsGone(g, T);
    this.setRef(g, video); this.queue = [];
    if (gone) { this.setEmpty(g); return { type: 'clear' }; }
    this.addDart([], g);
    return { type: 'clear', still: true }; // darts are still in the board (e.g. a hand came and went)
  }
  findDart(g, W, H, T) {
    const ref = this.ref, m = this.mask, on = new Uint8Array(W * H);
    const off = this.off || 0, gain = this.gain || 1;
    for (let i = 0; i < on.length; i++) if (m[i] === 1 && Math.abs(g[i] - gain * ref[i] - off) > T) on[i] = 1;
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
    if (this.geo) {
      const h1 = this.dartByGeometry(comps, on, W, H);
      if (!h1 || h1.big) return h1;
      // a second dart in the same picture (two darts landed before the scene was still again)
      const rest = comps.filter((c) => !h1.used.has(c)), L = h1.geo;
      if (rest.length && rest[0].pts.length >= Math.max(25, 0.25 * L * L)) {
        const h2 = this.dartByGeometry(rest, on, W, H);
        if (h2 && !h2.big && h2.elong >= 2 && Math.hypot(h2.x - h1.x, h2.y - h1.y) > 0.3 * L) h1.next = h2;
      }
      return h1;
    }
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
    return { x: tx, y: ty, dx: ax * sgn, dy: ay * sgn, conf, size: best.length, elong, pix: best };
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

// ---------- Automatic calibration ----------
// Finds the board by its red/green rings, fits an ellipse to the outer double ring and
// reads the rotation from the red/green pattern (20 is assumed to be the red double nearest "up").
// Returns { points (normalised, order 20/6/3/11), quality 0..1 } or { error }.
export function autoCalibrate(src, opt = {}) {
  const vw = src.videoWidth || src.width, vh = src.videoHeight || src.height;
  if (!vw) return { error: 'Kein Bild' };
  const W = 480, H = Math.round((W * vh) / vw);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data;
  const col = new Int8Array(W * H); // 1 red, -1 green
  let n = 0, sx = 0, sy = 0;
  for (let i = 0, j = 0; j < col.length; i += 4, j++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 18 || mx - mn < 0.3 * mx + 6) continue; // relative: works in dim light too
    if (r === mx && r > g * 1.5 && r > b * 1.3) col[j] = 1;
    else if (g === mx && g > r * 1.2 && g > b * 1.05) col[j] = -1;
    else continue;
    n++; sx += j % W; sy += (j / W) | 0;
  }
  if (n < 400) return { error: 'Kein Board gefunden. Ist das ganze Board gut beleuchtet im Bild?' };
  // Keep only pixels where red AND green are close together: that happens on the board's rings
  // (alternating segments), not on a red wall or a green plant.
  const ir = new Int32Array((W + 1) * (H + 1)), ig = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) for (let x0 = 0; x0 < W; x0++) {
    const j = y * W + x0, k = (y + 1) * (W + 1) + x0 + 1;
    ir[k] = (col[j] === 1) + ir[k - 1] + ir[k - W - 1] - ir[k - W - 2];
    ig[k] = (col[j] === -1) + ig[k - 1] + ig[k - W - 1] - ig[k - W - 2];
  }
  const box = (I, x1, y1, x2, y2) => I[y2 * (W + 1) + x2] - I[y1 * (W + 1) + x2] - I[y2 * (W + 1) + x1] + I[y1 * (W + 1) + x1];
  const mixed = [], rw = 5;
  for (let y = rw; y < H - rw; y += 2) for (let x0 = rw; x0 < W - rw; x0 += 2) {
    if (!col[y * W + x0]) continue;
    if (box(ir, x0 - rw, y - rw, x0 + rw + 1, y + rw + 1) >= 3 && box(ig, x0 - rw, y - rw, x0 + rw + 1, y + rw + 1) >= 3) mixed.push([x0, y]);
  }
  if (mixed.length < 40) return { error: 'Kein Board gefunden. Ist das ganze Board gut beleuchtet im Bild?' };
  const med = (arr) => { const a = [...arr].sort((p, q) => p - q); return a[a.length >> 1]; };
  let cx = med(mixed.map((p) => p[0])), cy = med(mixed.map((p) => p[1]));
  const dists = mixed.map((p) => Math.hypot(p[0] - cx, p[1] - cy)).sort((p, q) => p - q);
  const rEst = dists[Math.floor(dists.length * 0.95)];
  // two passes: rays from the (improving) centre to the outermost coloured pixel
  let fit = null;
  for (let pass = 0; pass < 3; pass++) {
    const pts = [], maxR = rEst * 1.35;
    for (let a = 0; a < 360; a += 1.5) {
      const ux = Math.cos((a * Math.PI) / 180), uy = Math.sin((a * Math.PI) / 180);
      let last = -1, gap = 0;
      for (let r = 4; r < maxR; r++) {
        const px = Math.round(cx + ux * r), py = Math.round(cy + uy * r);
        if (px < 0 || py < 0 || px >= W || py >= H) break;
        if (col[py * W + px]) { last = r; gap = 0; } else if (last > rEst * 0.8 && ++gap > Math.max(6, last * 0.12)) break;
      }
      if (last > 8) pts.push([cx + ux * last, cy + uy * last]);
    }
    if (pts.length < 60) return { error: 'Board-Rand nicht erkannt', dbg: { cx, cy, rEst, n, mixed: mixed.length, pts: pts.length } };
    fit = fitEllipseRobust(pts);
    if (!fit) return { error: 'Board-Form nicht erkannt' };
    cx = fit.cx; cy = fit.cy;
  }
  // affine map board(mm, y up) -> image px
  const { a, b, th } = fit;
  const toImg = (bx, by, phi) => {
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const rx = (bx * cp - by * sp) / R.doubleOut, ry = (bx * sp + by * cp) / R.doubleOut; // rotate in board space
    const X = rx * a, Y = -ry * b; // ellipse axes (image y down)
    return { x: fit.cx + X * Math.cos(th) - Y * Math.sin(th), y: fit.cy + X * Math.sin(th) + Y * Math.cos(th) };
  };
  if (opt.raw) return { ptsFor: (phi) => CAL_TARGETS.map((t) => { const p = toImg(t.x, t.y, phi); return { x: p.x / W, y: p.y / H }; }), fit, W, H };
  const sample = (p) => { const px = Math.round(p.x), py = Math.round(p.y); return px >= 0 && py >= 0 && px < W && py < H ? col[py * W + px] : 0; };
  // correlate double + treble ring colours with the expected pattern (index even = red)
  let best = { score: -Infinity, phis: [] };
  const scores = [];
  for (let k = 0; k < 360; k++) {
    const phi = (k * Math.PI) / 180;
    let s = 0;
    for (let i = 0; i < 20; i++) for (const off of [-5, 0, 5]) for (const rr of [166, 103]) {
      const ang = ((i * 18 + off) * Math.PI) / 180;
      s += sample(toImg(rr * Math.sin(ang), rr * Math.cos(ang), phi)) * (i % 2 === 0 ? 1 : -1);
    }
    scores.push(s);
    if (s > best.score) best = { score: s };
  }
  const quality = Math.max(0, best.score / 120);
  if (quality < 0.25) return { error: 'Ring-Muster nicht sicher erkannt. Licht verbessern oder Punkte von Hand setzen.', dbg: { fit, q: quality } };
  // candidates are 36° apart; choose the one that puts 20 nearest to image-up
  let pick = null;
  for (let k = 0; k < 360; k++) {
    if (scores[k] < best.score * 0.85) continue;
    const phi = (k * Math.PI) / 180, top = toImg(0, R.doubleOut, phi);
    const up = (fit.cy - top.y) / Math.hypot(top.x - fit.cx, top.y - fit.cy);
    const sc = up * 1000 + scores[k];
    if (!pick || sc > pick.sc) pick = { sc, phi };
  }
  // fine-tune rotation (0.1° steps) with a denser sampling along segment boundaries
  const fine = (phi) => {
    let s2 = 0;
    for (let i = 0; i < 20; i++) for (const off of [-8, -4, 0, 4, 8]) for (const rr of [164, 168, 101, 105]) {
      const ang = ((i * 18 + off) * Math.PI) / 180;
      s2 += sample(toImg(rr * Math.sin(ang), rr * Math.cos(ang), phi)) * (i % 2 === 0 ? 1 : -1);
    }
    return s2;
  };
  let bestPhi = pick.phi, bestS = fine(pick.phi);
  for (let dk = -1.5; dk <= 1.5; dk += 0.1) { const ph = pick.phi + (dk * Math.PI) / 180, v = fine(ph); if (v > bestS) { bestS = v; bestPhi = ph; } }
  pick.phi = bestPhi;
  const T = CAL_TARGETS.map((t) => toImg(t.x, t.y, pick.phi));
  return { points: T.map((p) => ({ x: p.x / W, y: p.y / H })), quality: Math.min(1, quality) };
}
// general conic fit (least squares with a+c = 1 normalisation), with outlier removal
function fitEllipseRobust(pts) {
  let use = pts, e = null;
  for (let it = 0; it < 4; it++) {
    e = fitEllipse(use);
    if (!e) return null;
    const res = use.map(([x, y]) => Math.abs(ellipseRadiusErr(e, x, y)));
    const sorted = [...res].sort((p, q) => p - q), lim = sorted[Math.floor(sorted.length * 0.8)] * 1.5 + 0.5;
    const next = use.filter((_, i) => res[i] <= lim);
    if (next.length === use.length || next.length < 30) break;
    use = next;
  }
  return e;
}
function ellipseRadiusErr(e, x, y) {
  const dx = x - e.cx, dy = y - e.cy, c = Math.cos(e.th), s = Math.sin(e.th);
  const u = (dx * c + dy * s) / e.a, v = (-dx * s + dy * c) / e.b;
  return (Math.hypot(u, v) - 1) * Math.sqrt(e.a * e.b);
}
function fitEllipse(pts) {
  // conic A x² + B xy + C y² + D x + E y + F = 0 ; fix F = -1 after centring for stability
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const sc = Math.sqrt(pts.reduce((a, p) => a + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / pts.length) || 1;
  const M = Array.from({ length: 5 }, () => new Array(5).fill(0)), v = new Array(5).fill(0);
  for (const [px, py] of pts) {
    const x = (px - mx) / sc, y = (py - my) / sc, r = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i++) { v[i] += r[i]; for (let j = 0; j < 5; j++) M[i][j] += r[i] * r[j]; }
  }
  const sol = solve(M, v);
  if (!sol) return null;
  const [A, B, C, D, E] = sol, F = -1;
  const den = B * B - 4 * A * C;
  if (den >= 0) return null;
  const x0 = (2 * C * D - B * E) / den, y0 = (2 * A * E - B * D) / den;
  const th = 0.5 * Math.atan2(B, A - C);
  const ct = Math.cos(th), st = Math.sin(th);
  const Ap = A * ct * ct + B * ct * st + C * st * st, Cp = A * st * st - B * ct * st + C * ct * ct;
  const Fp = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
  const a2 = -Fp / Ap, b2 = -Fp / Cp;
  if (!(a2 > 0 && b2 > 0)) return null;
  return { cx: mx + x0 * sc, cy: my + y0 * sc, a: Math.sqrt(a2) * sc, b: Math.sqrt(b2) * sc, th };
}

// ---------- Model-based board fit (perspective-correct) ----------
// Compares the camera image with a model of the board pattern (red/green rings, black/white singles,
// dark surround) and adjusts a full homography until they match. It needs a rough start
// (auto-detection or the last calibration) and is used for both calibration and continuous tracking:
// when the tablet or phone moves a little, the fit simply follows the board.
function featureMaps(src, W) {
  const vw = src.videoWidth || src.width, vh = src.videoHeight || src.height;
  if (!vw) return null;
  const H = Math.round((W * vh) / vw);
  const c = (featureMaps.c ||= document.createElement('canvas'));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(src, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data, f1 = new Float32Array(W * H), f2 = new Float32Array(W * H);
  for (let i = 0, j = 0; j < f1.length; i += 4, j++) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    f1[j] = (r - g) / (r + g + b + 40); // red > 0, green < 0, black/white ≈ 0
    f2[j] = (r * 77 + g * 150 + b * 29) / 65280;
  }
  return { W, H, f1, f2 };
}
function boxBlurF(a, W, H, r) {
  r = Math.round(r);
  if (r < 1) return a;
  const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    let s = 0; const row = y * W;
    for (let x = -r; x <= r; x++) s += a[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      t[row + x] = s / n;
      s += a[row + Math.min(W - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      o[y * W + x] = s / n;
      s += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x];
    }
  }
  return o;
}
function bil(a, W, H, x, y) {
  if (!(x >= 0 && y >= 0 && x < W - 1 && y < H - 1)) return NaN;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * W + x0;
  return (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + W] * (1 - fx) + a[i + W + 1] * fx) * fy;
}
// crisp board model: [red, green, light] indicators (dark = none of them)
function boardBasis(bx, by) {
  const r = Math.hypot(bx, by);
  if (r <= R.bullIn) return [1, 0, 0];
  if (r <= R.bullOut) return [0, 1, 0];
  if (r > R.doubleOut) return [0, 0, 0];
  const i = Math.floor(((((Math.atan2(bx, by) * 180) / Math.PI + 369) % 360)) / 18), even = i % 2 === 0;
  if (r >= R.doubleIn || (r >= R.trebleIn && r <= R.trebleOut)) return even ? [1, 0, 0] : [0, 1, 0];
  return even ? [0, 0, 0] : [0, 0, 1];
}
const sampleCache = {};
// sample points in board mm, roughly evenly spread (step = spacing in mm)
function boardSamples(step) {
  if (sampleCache[step]) return sampleCache[step];
  const out = [];
  for (let r = 3; r <= 182; r += step) {
    const n = Math.max(12, Math.round((2 * Math.PI * r) / step)), off = (r / step) % 2 ? 0.5 : 0;
    for (let i = 0; i < n; i++) { const t = ((i + off) / n) * 2 * Math.PI; out.push(r * Math.sin(t), r * Math.cos(t)); }
  }
  return (sampleCache[step] = new Float32Array(out));
}
const basisCache = new Map();
function basisFor(step, smm) {
  const k = step + ':' + Math.round(smm * 2);
  if (!basisCache.has(k)) { if (basisCache.size > 24) basisCache.clear(); basisCache.set(k, blurredBasis(boardSamples(step), Math.round(smm * 2) / 2)); }
  return basisCache.get(k);
}
// blurred model at every sample (average of the crisp model over a small neighbourhood)
function blurredBasis(S, smm) {
  const n = S.length / 2, B = new Float32Array(n * 3), offs = [];
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) offs.push([(i * smm) / 2, (j * smm) / 2, (3 - Math.abs(i)) * (3 - Math.abs(j))]);
  const wsum = offs.reduce((a, o) => a + o[2], 0);
  for (let k = 0; k < n; k++) {
    let r = 0, g = 0, l = 0;
    for (const [ox, oy, w] of offs) { const b = boardBasis(S[2 * k] + ox, S[2 * k + 1] + oy); r += b[0] * w; g += b[1] * w; l += b[2] * w; }
    B[3 * k] = r / wsum; B[3 * k + 1] = g / wsum; B[3 * k + 2] = l / wsum;
  }
  return B;
}
function mapAll(P, S, out) {
  const Hm = homography(CAL_TARGETS, P);
  if (!Hm) return null;
  for (let k = 0; k < S.length; k += 2) {
    const x = S[k], y = S[k + 1], w = Hm[6] * x + Hm[7] * y + Hm[8];
    out[k] = (Hm[0] * x + Hm[1] * y + Hm[2]) / w; out[k + 1] = (Hm[3] * x + Hm[4] * y + Hm[5]) / w;
  }
  return out;
}
function sampleAt(g1, g2, W, H, XY, o1, o2) {
  for (let k = 0, n = XY.length / 2; k < n; k++) { o1[k] = bil(g1, W, H, XY[2 * k], XY[2 * k + 1]); o2[k] = bil(g2, W, H, XY[2 * k], XY[2 * k + 1]); }
}
// weighted least squares for the photometric model of one channel: v ≈ c0 + c1*a + c2*b
function lin3(v, A, Bv, wts) {
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], y = [0, 0, 0];
  for (let k = 0; k < v.length; k++) {
    if (Number.isNaN(v[k]) || !wts[k]) continue;
    const r = [1, A(k), Bv(k)], w = wts[k];
    for (let i = 0; i < 3; i++) { y[i] += w * r[i] * v[k]; for (let j = 0; j < 3; j++) M[i][j] += w * r[i] * r[j]; }
  }
  for (let i = 0; i < 3; i++) M[i][i] += 1e-6;
  return solve(M, y) || [0, 0, 0];
}
// Model state for one blur level: samples S, blurred model B, blurred feature images g1/g2.
function makeLevel(fm, br, step, pxmm) {
  const S = boardSamples(step), n = S.length / 2;
  return {
    S, n, B: basisFor(step, (br * 1.1) / Math.max(pxmm, 0.05)),
    g1: boxBlurF(boxBlurF(fm.f1, fm.W, fm.H, br), fm.W, fm.H, br), g2: boxBlurF(boxBlurF(fm.f2, fm.W, fm.H, br), fm.W, fm.H, br),
    XY: new Float32Array(S.length), XY2: new Float32Array(S.length),
    v1: new Float32Array(n), v2: new Float32Array(n), d1: new Float32Array(n), d2: new Float32Array(n),
    w: new Float32Array(n).fill(1), s1: 1, s2: 1, W: fm.W, H: fm.H,
  };
}
// photometric fit (gain/offset per channel) and residuals at the current sample values
function fitPhoto(L) {
  const { B, v1, v2, w } = L;
  L.c1 = lin3(v1, (k) => B[3 * k], (k) => B[3 * k + 1], w);
  L.c2 = lin3(v2, (k) => B[3 * k + 2], (k) => B[3 * k] + B[3 * k + 1], w);
}
function res(L, k) {
  const { B, c1, c2 } = L, r = B[3 * k], g = B[3 * k + 1];
  return [L.v1[k] - (c1[0] + c1[1] * r + c1[2] * g), L.v2[k] - (c2[0] + c2[1] * B[3 * k + 2] + c2[2] * (r + g))];
}
function evalLevel(L, P) {
  if (!mapAll(P, L.S, L.XY)) return Infinity;
  sampleAt(L.g1, L.g2, L.W, L.H, L.XY, L.v1, L.v2);
  L.w.fill(1); fitPhoto(L);
  // unexplained share of the image variation (1 - R²) per channel; outliers are capped
  let m = 0, mu1 = 0, mu2 = 0;
  for (let k = 0; k < L.n; k++) if (!Number.isNaN(L.v1[k])) { mu1 += L.v1[k]; mu2 += L.v2[k]; m++; }
  if (m < L.n * 0.5) return Infinity;
  mu1 /= m; mu2 /= m;
  let r1s = 0, r2s = 0, t1 = 0, t2 = 0;
  const c1 = 9 * L.s1 * L.s1, c2 = 9 * L.s2 * L.s2;
  for (let k = 0; k < L.n; k++) {
    if (Number.isNaN(L.v1[k])) continue;
    const [r1, r2] = res(L, k);
    r1s += Math.min(c1, r1 * r1); r2s += Math.min(c2, r2 * r2); t1 += (L.v1[k] - mu1) ** 2; t2 += (L.v2[k] - mu2) ** 2;
  }
  const sane = L.c1[1] > 0 && L.c1[2] < 0 && L.c2[1] > 0;
  return ((r1s / Math.max(t1, 1e-9) + r2s / Math.max(t2, 1e-9)) / 2) * (sane ? 1 : 3);
}
function setScales(L) {
  let a = 0, b = 0, m = 0;
  for (let k = 0; k < L.n; k++) { if (Number.isNaN(L.v1[k])) continue; const [r1, r2] = res(L, k); a += r1 * r1; b += r2 * r2; m++; }
  L.s1 = Math.sqrt(a / Math.max(m, 1)) + 1e-4; L.s2 = Math.sqrt(b / Math.max(m, 1)) + 1e-4;
}
const pxmmOf = (P) => (Math.hypot(P[0].x - P[2].x, P[0].y - P[2].y) + Math.hypot(P[1].x - P[3].x, P[1].y - P[3].y)) / (4 * R.doubleOut);
// Gauss-Newton on the 8 image coordinates of the 4 calibration points (robust weights)
function gaussNewton(L, P, iters, br) {
  const { n } = L;
  for (let it = 0; it < iters; it++) {
    if (!mapAll(P, L.S, L.XY)) return P;
    sampleAt(L.g1, L.g2, L.W, L.H, L.XY, L.v1, L.v2); fitPhoto(L);
    const e1 = new Float32Array(n), e2 = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      if (Number.isNaN(L.v1[k])) { L.w[k] = 0; continue; }
      const [r1, r2] = res(L, k); e1[k] = r1 / L.s1; e2[k] = r2 / L.s2;
      const e = Math.hypot(e1[k], e2[k]); L.w[k] = e < 1.5 ? 1 : 1.5 / e;
    }
    const J = [], dlt = 0.5;
    for (let j = 0; j < 8; j++) {
      const Q = P.map((p) => ({ ...p })); if (j & 1) Q[j >> 1].y += dlt; else Q[j >> 1].x += dlt;
      mapAll(Q, L.S, L.XY2); sampleAt(L.g1, L.g2, L.W, L.H, L.XY2, L.d1, L.d2);
      const a = new Float32Array(n), b = new Float32Array(n);
      for (let k = 0; k < n; k++) { a[k] = (L.d1[k] - L.v1[k]) / dlt / L.s1; b[k] = (L.d2[k] - L.v2[k]) / dlt / L.s2; }
      J.push(a, b);
    }
    const A = Array.from({ length: 8 }, () => new Array(8).fill(0)), bb = new Array(8).fill(0);
    for (let k = 0; k < n; k++) {
      const w = L.w[k]; if (!w) continue;
      for (let i = 0; i < 8; i++) {
        const a1 = J[2 * i][k], a2 = J[2 * i + 1][k];
        if (Number.isNaN(a1) || Number.isNaN(a2)) continue;
        bb[i] -= w * (a1 * e1[k] + a2 * e2[k]);
        for (let j = i; j < 8; j++) { const q1 = J[2 * j][k], q2 = J[2 * j + 1][k]; if (!Number.isNaN(q1) && !Number.isNaN(q2)) A[i][j] += w * (a1 * q1 + a2 * q2); }
      }
    }
    let tr = 0; for (let i = 0; i < 8; i++) { for (let j = 0; j < i; j++) A[i][j] = A[j][i]; tr += A[i][i]; }
    for (let i = 0; i < 8; i++) A[i][i] += (tr / 8) * 0.02 + 1e-9;
    const dx = solve(A, bb); if (!dx) break;
    let mx = 0; for (const v of dx) mx = Math.max(mx, Math.abs(v));
    const lim = Math.max(1.5, br * 1.5), sc = mx > lim ? lim / mx : 1;
    P = P.map((p, i) => ({ x: p.x + dx[2 * i] * sc, y: p.y + dx[2 * i + 1] * sc }));
    if (mx * sc < 0.03) break;
  }
  return P;
}
function finalScore(L, P) {
  mapAll(P, L.S, L.XY); sampleAt(L.g1, L.g2, L.W, L.H, L.XY, L.v1, L.v2); L.w.fill(1); fitPhoto(L);
  let ss1 = 0, st1 = 0, ss2 = 0, st2 = 0, m = 0, mu1 = 0, mu2 = 0;
  for (let k = 0; k < L.n; k++) if (!Number.isNaN(L.v1[k])) { mu1 += L.v1[k]; mu2 += L.v2[k]; m++; }
  if (m < L.n * 0.6) return { score: 0, inside: m / L.n };
  mu1 /= m; mu2 /= m;
  for (let k = 0; k < L.n; k++) {
    if (Number.isNaN(L.v1[k])) continue;
    const [r1, r2] = res(L, k);
    ss1 += r1 * r1; st1 += (L.v1[k] - mu1) ** 2; ss2 += r2 * r2; st2 += (L.v2[k] - mu2) ** 2;
  }
  const q1 = 1 - ss1 / Math.max(st1, 1e-9), q2 = 1 - ss2 / Math.max(st2, 1e-9);
  const sane = L.c1[1] > 0.01 && L.c1[2] < -0.01 && L.c2[1] > 0.03; // red is red, green is green, white is bright
  return { score: sane ? Math.max(0, (q1 + q2) / 2) : 0, q1, q2, inside: m / L.n };
}
// Adjust a calibration so the board model fits the image. points: normalised 20/6/3/11 points.
// opts.search: also look for a shifted board first (camera bumped). opts.dense: finest sampling.
export function refineCalibration(src, points, opts = {}) {
  const fm = opts.fm || featureMaps(src, opts.width || 640);
  if (!fm) return { error: 'Kein Bild' };
  const { W, H } = fm;
  let P = points.map((p) => ({ x: p.x * W, y: p.y * H }));
  const P0 = P.map((p) => ({ ...p }));
  const levels = opts.levels || [8, 4, 2, 1];
  let L = null;
  for (let li = 0; li < levels.length; li++) {
    const br = levels[li], fine = li === levels.length - 1;
    L = makeLevel(fm, br, fine ? (opts.dense ? 2.5 : 3.5) : br >= 6 ? 6 : 4.5, pxmmOf(P));
    evalLevel(L, P); setScales(L);
    if (li === 0 && opts.search) {
      const step = Math.max(4, Math.round(br)), range = Math.round((opts.search === true ? 0.3 : opts.search) * pxmmOf(P) * R.doubleOut);
      let best = { e: evalLevel(L, P), dx: 0, dy: 0 };
      for (let dy = -range; dy <= range; dy += step) for (let dx = -range; dx <= range; dx += step) {
        if (!dx && !dy) continue;
        const e = evalLevel(L, P.map((p) => ({ x: p.x + dx, y: p.y + dy })));
        if (e < best.e) best = { e, dx, dy };
      }
      P = P.map((p) => ({ x: p.x + best.dx, y: p.y + best.dy }));
    }
    // never accept a level that makes the fit worse (protects against the model shrinking away)
    const before = P, e0 = evalLevel(L, P);
    P = gaussNewton(L, P, opts.iters || 10, br);
    if (!(evalLevel(L, P) <= e0 * 1.02)) P = before;
  }
  const q = finalScore(L, P);
  if (q.inside < 0.6) return { error: 'Board nicht vollständig im Bild', score: 0 };
  const shift = Math.max(...P.map((p, i) => Math.hypot(p.x - P0[i].x, p.y - P0[i].y)));
  return { points: P.map((p) => ({ x: p.x / W, y: p.y / H })), ...q, shift: (shift / W) * 640 };
}
// Find the board from scratch: rough ellipse detection, rotation from the board model, then the fine fit.
// The colour pattern repeats every 36°, so of the matching rotations the one with 20 nearest "up" wins.
// From a rough board guess (ptsFor(phi) → 4 normalised points for board rotation phi) to an exact fit:
// search stretch and rotation phase with the coarse board model, then refine the best starts.
// up: image direction where the 20 should be (default: up).
function fitFromRough(src, fm, ptsFor, up = { x: 0, y: -1 }, maxTries = 5) {
  const toPx = (pts) => pts.map((p) => ({ x: p.x * fm.W, y: p.y * fm.H }));
  const L = makeLevel(fm, 6, 6, pxmmOf(toPx(ptsFor(0))));
  evalLevel(L, toPx(ptsFor(0))); setScales(L);
  let sxy = [1, 1];
  const stretched = (pts) => { const P = toPx(pts), cx = (P[0].x + P[2].x) / 2, cy = (P[1].y + P[3].y) / 2; return P.map((p) => ({ x: cx + (p.x - cx) * sxy[0], y: cy + (p.y - cy) * sxy[1] })); };
  const starts = [];
  for (let sx = 0.76; sx <= 1.31; sx += 0.09) for (let sy = 0.76; sy <= 1.31; sy += 0.09) {
    sxy = [sx, sy];
    const ph = new Array(18).fill(0);
    for (let k = 0; k < 360; k += 4) { const v = evalLevel(L, stretched(ptsFor((k * Math.PI) / 180))); ph[(k % 36) / 2] += Math.min(v, 3); }
    for (let k = 0; k < 36; k += 4) starts.push({ sx, sy, k, t: ph[k / 2] });
  }
  starts.sort((p, q) => p.t - q.t);
  const tryStart = (st) => {
    sxy = [st.sx, st.sy];
    // the colour pattern repeats every 36°: of the 10 matching rotations take the one with 20 nearest "up"
    let best = null;
    for (let j = 0; j < 10; j++) {
      const P = stretched(ptsFor(((st.k + 36 * j) * Math.PI) / 180)), cx = (P[0].x + P[2].x) / 2, cy = (P[0].y + P[2].y) / 2;
      const d = Math.hypot(P[0].x - cx, P[0].y - cy) || 1, u = ((P[0].x - cx) * up.x + (P[0].y - cy) * up.y) / d;
      if (!best || u > best.u) best = { u, P };
    }
    // perspective: one side of the board looks bigger than the other. Try uneven scalings (keystone).
    const P = best.P, cx = (P[1].x + P[3].x) / 2, cy = (P[0].y + P[2].y) / 2;
    const key = (kx, ky) => P.map((p, i) => { const f = i === 0 ? 1 - ky : i === 2 ? 1 + ky : i === 1 ? 1 + kx : 1 - kx; return { x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f }; });
    let kb = { e: evalLevel(L, P), P };
    for (let kx = -0.2; kx <= 0.201; kx += 0.1) for (let ky = -0.2; ky <= 0.201; ky += 0.1) {
      if (!kx && !ky) continue;
      const Q = key(kx, ky), e = evalLevel(L, Q);
      if (e < kb.e) kb = { e, P: Q };
    }
    return refineCalibration(src, kb.P.map((p) => ({ x: p.x / fm.W, y: p.y / fm.H })), { fm, dense: true, levels: [14, 8, 4, 2, 1] });
  };
  let r = null;
  const tried = [];
  for (const st of starts) {
    if (tried.length >= maxTries) break;
    if (tried.some((t) => Math.abs(t.sx - st.sx) < 0.1 && Math.abs(t.sy - st.sy) < 0.1 && Math.abs(t.k - st.k) < 6)) continue;
    tried.push(st);
    const t = tryStart(st);
    if (!r || (!t.error && (r.error || t.score > r.score))) r = t;
    if (!r.error && r.score > 0.7) break;
  }
  return r;
}
const circlePts = (fm, cx, cy, rad) => (phi) => [0, 90, 180, 270].map((a) => { const t = (a * Math.PI) / 180 + phi; return { x: (cx + rad * Math.sin(t)) / fm.W, y: (cy - rad * Math.cos(t)) / fm.H }; });
// Search the whole picture for the board by its coloured rings only (no wires, no ellipse needed):
// double ring, treble ring and bull are strongly coloured, the singles between them are not.
function roughByRings(fm) {
  const { W, H } = fm, a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = Math.abs(fm.f1[i]);
  const g = boxBlurF(boxBlurF(a, W, H, 3), W, H, 3);
  const ring = [11, 103, 166], gap = [60, 135, 192], cands = [];
  for (let rad = Math.round(H * 0.14); rad <= Math.round(H * 0.62); rad = Math.round(rad * 1.15)) {
    const step = Math.max(6, Math.round(rad * 0.12)), mm = rad / 170;
    for (let cy = Math.round(rad * 0.5); cy < H - rad * 0.5; cy += step) for (let cx = Math.round(rad * 0.5); cx < W - rad * 0.5; cx += step) {
      let on = 0, off = 0, n1 = 0, n2 = 0;
      for (let k = 0; k < 24; k++) {
        const t = (k * Math.PI) / 12, sn = Math.sin(t), cs = Math.cos(t);
        for (const r of ring) { const v = bil(g, W, H, cx + r * mm * sn, cy - r * mm * cs); if (!Number.isNaN(v)) { on += v; n1++; } }
        for (const r of gap) { const v = bil(g, W, H, cx + r * mm * sn, cy - r * mm * cs); if (!Number.isNaN(v)) { off += v; n2++; } }
      }
      if (n1 < 50 || n2 < 50) continue;
      cands.push({ cx, cy, rad, s: on / n1 - off / n2 });
    }
  }
  cands.sort((p, q) => q.s - p.s);
  const out = [];
  for (const c of cands) {
    if (out.length >= 4) break;
    if (out.some((o) => Math.hypot(o.cx - c.cx, o.cy - c.cy) < o.rad * 0.3 && Math.abs(Math.log(o.rad / c.rad)) < 0.25)) continue;
    out.push(c);
  }
  return out;
}
// Find the board from scratch: 1) ellipse of the coloured rings, 2) if that fails, a search of the whole
// picture for the ring pattern; each followed by the exact model fit.
export function findBoard(src) {
  const fm = featureMaps(src, 640);
  if (!fm) return { error: 'Kein Bild' };
  let best = null;
  const take = (r) => { if (r && !r.error && (!best || r.score > best.score)) best = r; };
  const a = autoCalibrate(src, { raw: true });
  if (!a.error) take(fitFromRough(src, fm, a.ptsFor));
  if (!best || best.score < 0.6) for (const c of roughByRings(fm).slice(0, 2)) { take(fitFromRough(src, fm, circlePts(fm, c.cx, c.cy, c.rad), undefined, 2)); if (best && best.score > 0.7) break; }
  if (!best) return { error: 'Scheibe nicht gefunden. Tippe auf „2 Punkte antippen“.' };
  if (best.score < 0.6) return { error: 'Scheibe nicht sicher erkannt. Tippe auf „2 Punkte antippen“.', score: best.score, points: best.points };
  return { ...best, quality: best.score };
}
// Two taps: board centre (bull) and the double 20 (normalised coords). Enough for the model fit to do the rest.
export function fitFromTaps(src, centre, d20) {
  const fm = featureMaps(src, 640);
  if (!fm) return { error: 'Kein Bild' };
  const cx = centre.x * fm.W, cy = centre.y * fm.H, dx = d20.x * fm.W - cx, dy = d20.y * fm.H - cy, rad = Math.hypot(dx, dy);
  if (rad < 15) return { error: 'Punkte zu nah beieinander' };
  const rot = Math.atan2(dx, -dy); // angle of the 20 from image-up
  const base = circlePts(fm, cx, cy, rad);
  const r = fitFromRough(src, fm, (phi) => base(phi + rot), { x: dx / rad, y: dy / rad }, 6);
  if (!r || r.error) return r || { error: 'Scheibe nicht erkannt' };
  if (r.score < 0.5) return { error: 'Passt noch nicht genau. Punkte prüfen oder 4 Punkte setzen.', score: r.score, points: r.points };
  return { ...r, quality: r.score };
}
export const _test = { roughByRings, fitFromRough, circlePts, featureMaps };

// ---------- Camera geometry from the calibration ----------
// The calibration homography (board mm -> image) contains the camera's orientation. With the focal length
// estimated from it, we know how a line standing out of the board (the dart) looks in the picture.
export function camGeom(Hi, W, H) {
  const S = [W, 0, -W / 2, 0, H, -H / 2, 0, 0, 1], M = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) M[r * 3 + c] += S[r * 3 + k] * Hi[k * 3 + c];
  const h1 = [M[0], M[3], M[6]], h2 = [M[1], M[4], M[7]];
  const fs = [];
  const a = h1[0] * h2[0] + h1[1] * h2[1], b = h1[2] * h2[2];
  if (Math.abs(b) > 1e-15 && -a / b > 0) fs.push(Math.sqrt(-a / b));
  const a2 = h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2, b2 = h1[2] ** 2 - h2[2] ** 2;
  if (Math.abs(b2) > 1e-15 && -a2 / b2 > 0) fs.push(Math.sqrt(-a2 / b2));
  let f = fs.length ? fs.reduce((x, y) => x + y, 0) / fs.length : 0.9 * Math.max(W, H);
  f = Math.min(3 * Math.max(W, H), Math.max(0.45 * Math.max(W, H), f));
  const k1 = [h1[0] / f, h1[1] / f, h1[2]], k2 = [h2[0] / f, h2[1] / f, h2[2]];
  const lam = Math.hypot(...k1), l2 = Math.hypot(...k2);
  if (!(lam > 0 && l2 > 0)) return { ok: false };
  const r1 = k1.map((v) => v / lam), r2 = k2.map((v) => v / l2);
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  let c3 = [lam * f * r3[0], lam * f * r3[1], lam * r3[2]];
  if (c3[2] > 0) c3 = c3.map((v) => -v); // out of the board = towards the camera
  // how well a real (pinhole) camera explains the calibration; near-affine views give no usable 3-D direction
  const ortho = Math.abs(r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2]), ratio = lam / l2;
  const ok = fs.length > 0 && ortho < 0.15 && ratio > 0.85 && ratio < 1.18;
  // viewing angle: between the board normal and the line of sight to the bull (0° = straight from the front)
  const n3 = Math.hypot(...r3) || 1, t = [M[2] / f, M[5] / f, M[8]], tn = Math.hypot(...t) || 1;
  const tilt = Math.acos(Math.min(1, Math.abs(r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2]) / (n3 * tn))) * 180 / Math.PI;
  return { ok, M, c3, W, H, f, ortho, ratio, nf: fs.length, tilt };
}
export function geoProj(G, x, y, z) {
  const M = G.M, c = G.c3, w = M[6] * x + M[7] * y + M[8] + z * c[2];
  return { x: (M[0] * x + M[1] * y + M[2] + z * c[0]) / w + G.W / 2, y: (M[3] * x + M[4] * y + M[5] + z * c[1]) / w + G.H / 2 };
}
export function geoToBoard(G, u, v, z) {
  const M = G.M, c = G.c3;
  const A = [[M[0], M[1], M[2] + z * c[0]], [M[3], M[4], M[5] + z * c[1]], [M[6], M[7], M[8] + z * c[2]]];
  const r = solve(A, [u - G.W / 2, v - G.H / 2, 1]);
  return r ? { x: r[0] / r[2], y: r[1] / r[2] } : { x: 0, y: 0 };
}

// How well a camera is placed for spotting darts: seen from the side the dart stands out against the board.
export function viewAngle(cal, W, H) {
  const G = camGeom(cal.Hi, W, H);
  if (!G.ok) return null;
  const a = Math.round(G.tilt);
  if (a < 30) return { a, ok: false, text: `Blickwinkel ${a}° · funktioniert. Wenn es der Platz erlaubt, wäre es etwas seitlicher noch genauer.` };
  if (a > 80) return { a, ok: false, text: `Blickwinkel ${a}° · funktioniert. Falls die Scheibe öfter nicht gefunden wird, etwas mehr von vorne filmen.` };
  return { a, ok: true, text: `Blickwinkel ${a}° · gut${a < 45 ? ' (noch flacher von der Seite wäre genauer)' : ''}` };
}
