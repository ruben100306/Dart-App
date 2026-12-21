// Dartboard geometry (official dimensions in mm, board centre = 0,0, x right, y up)
export const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
export const R = { bullIn: 6.35, bullOut: 15.9, trebleIn: 99, trebleOut: 107, doubleIn: 162, doubleOut: 170, board: 225 };

// Throw = { m: 0|1|2|3, n: 0..20|25 }  (m=0 → miss)
export const MISS = { m: 0, n: 0 };
export const val = (t) => (t ? t.m * t.n : 0);
export function label(t) {
  if (!t || !t.m) return 'Miss';
  if (t.n === 25) return t.m === 2 ? 'Bull' : '25';
  return (t.m === 3 ? 'T' : t.m === 2 ? 'D' : '') + t.n;
}
export function parseLabel(s) {
  s = String(s).trim().toUpperCase();
  if (s === 'MISS' || s === '0') return { ...MISS };
  if (s === 'BULL' || s === 'DB' || s === 'D25') return { m: 2, n: 25 };
  if (s === '25' || s === 'SB') return { m: 1, n: 25 };
  const mm = /^([SDT]?)(\d{1,2})$/.exec(s);
  if (!mm) return null;
  const n = +mm[2];
  if (n < 1 || n > 20) return null;
  return { m: mm[1] === 'T' ? 3 : mm[1] === 'D' ? 2 : 1, n };
}

// angle in degrees, clockwise from top
export const angleOf = (x, y) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
export function segmentAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= R.bullIn) return { m: 2, n: 25 };
  if (r <= R.bullOut) return { m: 1, n: 25 };
  if (r > R.doubleOut) return { ...MISS };
  const n = ORDER[Math.floor(((angleOf(x, y) + 9) % 360) / 18)];
  if (r >= R.doubleIn) return { m: 2, n };
  if (r >= R.trebleIn && r <= R.trebleOut) return { m: 3, n };
  return { m: 1, n };
}
// Aim point (board mm) for a target throw
export function aimPoint(t) {
  if (!t || !t.m) return { x: 0, y: -200 };
  if (t.n === 25) return { x: 0, y: t.m === 2 ? 0 : 11 };
  const i = ORDER.indexOf(t.n);
  const a = (i * 18 * Math.PI) / 180;
  const r = t.m === 3 ? 103 : t.m === 2 ? 166 : 135;
  return { x: r * Math.sin(a), y: r * Math.cos(a) };
}

// ---------- SVG rendering ----------
const f = (n) => n.toFixed(2);
function wedge(r1, r2, a1, a2) {
  const p = (r, a) => {
    const rad = (a * Math.PI) / 180;
    return `${f(r * Math.sin(rad))},${f(-r * Math.cos(rad))}`;
  };
  return `M${p(r1, a1)} L${p(r2, a1)} A${r2},${r2} 0 0 1 ${p(r2, a2)} L${p(r1, a2)} A${r1},${r1} 0 0 0 ${p(r1, a1)} Z`;
}
export function boardSVG({ numbers = true, cls = 'board' } = {}) {
  let s = `<svg class="${cls}" viewBox="-230 -230 460 460" xmlns="http://www.w3.org/2000/svg">`;
  s += `<circle r="226" fill="#111"/>`;
  ORDER.forEach((n, i) => {
    const a1 = i * 18 - 9, a2 = a1 + 18, dark = i % 2 === 0;
    const single = dark ? '#1b1b1b' : '#efe3c4';
    const ring = dark ? '#d62f2f' : '#1d8a4b';
    s += `<path d="${wedge(R.bullOut, R.trebleIn, a1, a2)}" fill="${single}"/>`;
    s += `<path d="${wedge(R.trebleIn, R.trebleOut, a1, a2)}" fill="${ring}"/>`;
    s += `<path d="${wedge(R.trebleOut, R.doubleIn, a1, a2)}" fill="${single}"/>`;
    s += `<path d="${wedge(R.doubleIn, R.doubleOut, a1, a2)}" fill="${ring}"/>`;
    if (numbers) {
      const rad = (i * 18 * Math.PI) / 180;
      s += `<text x="${f(198 * Math.sin(rad))}" y="${f(-198 * Math.cos(rad) + 7)}" text-anchor="middle" font-size="22" font-weight="700" fill="#fff" font-family="system-ui,sans-serif">${n}</text>`;
    }
  });
  s += `<circle r="${R.bullOut}" fill="#1d8a4b"/><circle r="${R.bullIn}" fill="#d62f2f"/>`;
  s += `<g class="marks"></g></svg>`;
  return s;
}
// Convert a click on a boardSVG into board mm (x right, y up)
export function svgPointToBoard(svg, clientX, clientY) {
  const pt = svg.createSVGPoint();
  pt.x = clientX; pt.y = clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  return { x: p.x, y: -p.y };
}

// Probabilities of the segments around a position with uncertainty sigma (mm): [{t, p}] best first
export function segmentOdds(x, y, sigma) {
  const m = new Map();
  let tot = 0;
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const w = Math.exp(-(i * i + j * j) / 4.5);
    const t = segmentAt(x + (i * sigma) / 1.5, y + (j * sigma) / 1.5), k = label(t);
    const e = m.get(k) || { t, p: 0 }; e.p += w; m.set(k, e); tot += w;
  }
  return [...m.values()].map((e) => ({ t: e.t, p: e.p / tot })).sort((a, b) => b.p - a.p);
}
// The point of segment t nearest to p (used as the "true" position when only the segment is known)
export function nearestInSegment(p, t) {
  const k = label(t);
  if (p && label(segmentAt(p.x, p.y)) === k) return { x: p.x, y: p.y };
  if (p) for (let r = 1; r <= 80; r += 1) {
    const n = Math.max(8, Math.round(r * 1.5));
    let best = null;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, q = { x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) };
      if (label(segmentAt(q.x, q.y)) === k) { best = q; break; }
    }
    if (best) { // step 1.5 mm inside so the sample is clearly in the segment
      const dx = best.x - p.x, dy = best.y - p.y, l = Math.hypot(dx, dy) || 1, q = { x: best.x + (dx / l) * 1.5, y: best.y + (dy / l) * 1.5 };
      return label(segmentAt(q.x, q.y)) === k ? q : best;
    }
  }
  return aimPoint(t);
}
