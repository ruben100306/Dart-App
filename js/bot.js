// AI opponent: aims like a real player (scoring on T20, checkout routes when in range)
// and scatters throws with a Gaussian spread that matches the chosen 3-dart average.
import { aimPoint, segmentAt, val } from './board.js';
import { bestRoute } from './checkout.js';

// sigma (mm) calibrated by simulation (see tests/sim.mjs) for the target average
export const LEVELS = [
  { id: 1, name: 'Anfänger', avg: 30, sigma: 0 },
  { id: 2, name: 'Kneipe', avg: 45, sigma: 0 },
  { id: 3, name: 'Vereinsspieler', avg: 60, sigma: 0 },
  { id: 4, name: 'Liga', avg: 75, sigma: 0 },
  { id: 5, name: 'Semi-Pro', avg: 90, sigma: 0 },
  { id: 6, name: 'Profi', avg: 100, sigma: 0 },
  { id: 7, name: 'Weltklasse', avg: 110, sigma: 0 },
];
const SIGMA = { 1: 28.5, 2: 18, 3: 13.4, 4: 10.2, 5: 7.8, 6: 6.6, 7: 5.4 };
LEVELS.forEach((l) => (l.sigma = SIGMA[l.id]));
export const levelById = (id) => LEVELS.find((l) => l.id === +id) || LEVELS[2];

const LEAVES = [40, 32, 36, 24, 16, 20, 8, 12, 18, 10, 4, 6, 2];
export function chooseTarget(rest, dartsLeft, out = 'double', opened = true) {
  if (!opened) return { m: 2, n: 20 };
  const r = bestRoute(rest, dartsLeft, out);
  if (r) return r.darts[0];
  if (rest > 100) return rest - 60 === 1 ? { m: 3, n: 19 } : { m: 3, n: 20 };
  // set up a good double
  for (const L of LEAVES) {
    const need = rest - L;
    if (need >= 1 && need <= 20) return { m: 1, n: need };
    if (need > 20 && need <= 60 && need % 3 === 0) return { m: 3, n: need / 3 };
  }
  return { m: 3, n: 20 };
}
function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function throwAt(target, sigma) {
  const a = aimPoint(target);
  const x = a.x + gauss() * sigma, y = a.y + gauss() * sigma;
  return { throw: segmentAt(x, y), x, y, target };
}
// Simulate one dart given current rest. Returns {throw, x, y, target}
export function botDart(rest, dartsLeft, level, out = 'double', opened = true) {
  const t = chooseTarget(rest, dartsLeft, out, opened);
  return throwAt(t, levelById(level).sigma);
}
export { val };
