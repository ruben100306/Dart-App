// Checkout route finder: returns the best routes for a rest score.
import { label, val } from './board.js';

const ALL = [];
for (let n = 1; n <= 20; n++) for (let m = 1; m <= 3; m++) ALL.push({ m, n });
ALL.push({ m: 1, n: 25 }, { m: 2, n: 25 });

// Preference costs (lower = better)
const DOUBLE_PREF = { 20: 0, 16: 0, 8: 1, 18: 2, 12: 2, 10: 2, 4: 3, 6: 3.5, 14: 3.5, 2: 4, 25: 4.5, 1: 6 };
function finishCost(t, out, fav) {
  if (t.m === 2) return t.n === fav ? -2 : DOUBLE_PREF[t.n] ?? 3.8; // the player's favourite double wins ties
  if (t.m === 3) return 3 + (t.n === 20 ? 0 : 1); // master out
  return t.n === 25 ? 3 : 1; // single out
}
function setupCost(t) {
  if (t.m === 3) return t.n === 20 ? 0 : t.n === 19 ? 0.5 : t.n === 18 ? 1 : t.n === 17 ? 1.2 : t.n >= 15 ? 1.6 : 3;
  if (t.m === 1) return t.n === 25 ? 3 : 1.2 + (t.n < 5 ? 0.3 : 0);
  if (t.n === 25) return 3.5;
  return 6.5; // doubles as setup
}
export const isFinisher = (t, out) =>
  out === 'single' ? t.m > 0 : out === 'master' ? t.m === 2 || t.m === 3 : t.m === 2;

const cache = new Map();
// fav: the player's favourite double (e.g. 16 or 25), optional
export function checkouts(rest, darts = 3, out = 'double', limit = 3, fav = 0) {
  const key = `${rest}|${darts}|${out}|${limit}|${fav}`;
  if (cache.has(key)) return cache.get(key);
  const res = [];
  if (rest > 0 && rest <= 180) {
    const fins = ALL.filter((t) => isFinisher(t, out));
    for (const fin of fins) {
      const r1 = rest - val(fin);
      if (r1 === 0) res.push({ darts: [fin], cost: finishCost(fin, out, fav) });
      if (darts < 2 || r1 <= 0) continue;
      for (const a of ALL) {
        const r2 = r1 - val(a);
        if (r2 === 0) res.push({ darts: [a, fin], cost: 10 + setupCost(a) + finishCost(fin, out, fav) });
        if (darts < 3 || r2 <= 0) continue;
        for (const b of ALL) {
          if (val(b) > val(a) || r2 - val(b) !== 0) continue;
          res.push({ darts: [a, b, fin], cost: 20 + setupCost(a) + setupCost(b) * 0.8 + finishCost(fin, out, fav) });
        }
      }
    }
  }
  res.sort((x, y) => x.cost - y.cost);
  const seen = new Set(), out2 = [];
  for (const r of res) {
    const k = r.darts.map(label).join(' ');
    if (seen.has(k)) continue;
    seen.add(k);
    out2.push({ darts: r.darts, text: k });
    if (out2.length >= limit) break;
  }
  cache.set(key, out2);
  return out2;
}
export const canCheckout = (rest, darts = 3, out = 'double') => checkouts(rest, darts, out, 1).length > 0;
export const bestRoute = (rest, darts = 3, out = 'double') => checkouts(rest, darts, out, 1)[0] || null;
// Minimum darts needed to finish (for total-score mode)
export function minDarts(rest, out = 'double') {
  for (let d = 1; d <= 3; d++) if (canCheckout(rest, d, out)) return d;
  return 0;
}
