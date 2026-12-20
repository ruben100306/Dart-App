// X01 match engine. The match is a list of legs with visits; all state is derived by replay(),
// so undo is simply removing the last visit.
import { val } from './board.js';
import { canCheckout, minDarts, isFinisher } from './checkout.js';

export const IMPOSSIBLE = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);

export function newMatch(settings) {
  const s = {
    start: 501, out: 'double', in: 'straight', legs: 3, sets: 0, firstStarter: 0,
    ...settings,
  };
  return { id: Date.now().toString(36), created: Date.now(), settings: s, legs: [{ starter: s.firstStarter, visits: [] }] };
}

function emptyStats() {
  return { points: 0, darts: 0, f9p: 0, f9d: 0, s180: 0, s140: 0, s100: 0, s60: 0, high: 0, highFinish: 0, checkouts: 0, coAttempts: 0, bestLeg: 0, busts: 0, legDarts: 0, legPoints: 0, setDarts: 0, setPoints: 0, legsTotal: 0 };
}

export function replay(match) {
  const S = match.settings, n = S.players.length;
  const P = S.players.map((p) => ({ name: p.name, bot: p.bot || null, remote: !!p.remote, legs: 0, sets: 0, rest: S.start, opened: S.in !== 'double', stats: emptyStats(), lastVisit: null, legVisits: 0 }));
  let winner = -1, current = 0, legIdx = 0, newSet = true;
  match.legs.forEach((leg, li) => {
    legIdx = li;
    P.forEach((p) => { p.rest = S.start; p.opened = S.in !== 'double'; p.legVisits = 0; p.stats.legDarts = 0; p.stats.legPoints = 0; if (newSet) { p.stats.setDarts = 0; p.stats.setPoints = 0; } p.lastVisit = null; });
    newSet = false;
    current = leg.starter;
    for (const v of leg.visits) {
      const p = P[v.p], st = p.stats;
      const nd = v.nDarts || (v.darts ? v.darts.length : 3);
      // checkout attempts
      if (v.darts) {
        let r = p.rest;
        for (const d of v.darts) {
          if (r <= 50 && canCheckout(r, 1, S.out)) st.coAttempts++;
          r -= val(d);
        }
      } else if (p.rest <= 170 && canCheckout(p.rest, 3, S.out)) st.coAttempts++;
      if (!v.bust) {
        p.rest -= v.total;
        if (v.opened) p.opened = true;
      } else st.busts++;
      const pts = v.bust ? 0 : v.total;
      st.points += pts; st.darts += nd; st.legDarts += nd; st.legPoints += pts; st.setDarts += nd; st.setPoints += pts;
      if (p.legVisits < 3) { st.f9p += pts; st.f9d += nd; }
      p.legVisits++;
      if (pts === 180) st.s180++; else if (pts >= 140) st.s140++; else if (pts >= 100) st.s100++; else if (pts >= 60) st.s60++;
      st.high = Math.max(st.high, pts);
      p.lastVisit = v;
      if (v.finish) {
        st.checkouts++;
        st.highFinish = Math.max(st.highFinish, v.total);
        st.bestLeg = st.bestLeg ? Math.min(st.bestLeg, st.legDarts) : st.legDarts;
        p.legs++; st.legsTotal++;
        if (S.sets > 0 && p.legs >= S.legs) {
          p.sets++; newSet = true;
          P.forEach((q) => (q.legs = 0));
          if (p.sets >= S.sets) winner = v.p;
        } else if (!S.sets && p.legs >= S.legs) winner = v.p;
      }
      current = (v.p + 1) % n;
    }
  });
  const leg = match.legs[match.legs.length - 1];
  const legDone = leg.visits.length && leg.visits[leg.visits.length - 1].finish;
  return { players: P, current, legIdx, winner, over: winner >= 0, legDone, settings: S };
}

// Build a visit from per-dart throws (applies bust / double-in / finish rules).
export function visitFromDarts(state, darts) {
  const S = state.settings, p = state.players[state.current];
  let rest = p.rest, opened = p.opened, total = 0, used = [];
  for (const d of darts) {
    used.push(d);
    if (!opened) {
      if (d.m === 2) opened = true; else continue;
    }
    const v = val(d);
    const nr = rest - v;
    if (nr < 0 || (nr === 1 && S.out !== 'single') || (nr === 0 && !isFinisher(d, S.out))) {
      return { p: state.current, darts: used, total: 0, bust: true, nDarts: used.length, opened: false };
    }
    rest = nr; total += v;
    if (rest === 0) return { p: state.current, darts: used, total, finish: true, nDarts: used.length, opened };
  }
  return { p: state.current, darts: used, total, nDarts: used.length, opened };
}

// Build a visit from a total score. Returns {error} if invalid. nDarts needed when finishing.
export function visitFromTotal(state, total, nDarts) {
  const S = state.settings, p = state.players[state.current];
  if (!Number.isInteger(total) || total < 0 || total > 180 || IMPOSSIBLE.has(total)) return { error: `${total} ist mit 3 Darts nicht möglich` };
  const nr = p.rest - total;
  const base = { p: state.current, total, nDarts: nDarts || 3, opened: total > 0 };
  if (nr < 0 || (nr === 1 && S.out !== 'single')) return { ...base, total: 0, bust: true };
  if (nr === 0) {
    const md = minDarts(p.rest, S.out);
    if (!md) return { ...base, total: 0, bust: true };
    return { ...base, finish: true, nDarts: Math.max(md, nDarts || md), minDarts: md };
  }
  return base;
}

export function addVisit(match, visit) {
  const leg = match.legs[match.legs.length - 1];
  leg.visits.push(visit);
  const st = replay(match);
  if (visit.finish && !st.over) {
    const n = match.settings.players.length;
    match.legs.push({ starter: (match.settings.firstStarter + match.legs.length) % n, visits: [] });
  }
  return replay(match);
}

export function undo(match) {
  let leg = match.legs[match.legs.length - 1];
  if (!leg.visits.length && match.legs.length > 1) { match.legs.pop(); leg = match.legs[match.legs.length - 1]; }
  const v = leg.visits.pop();
  return v || null;
}

export const avg = (st) => (st.darts ? (st.points / st.darts) * 3 : 0);
export const legAvg = (st) => (st.legDarts ? (st.legPoints / st.legDarts) * 3 : 0);
export const setAvg = (st) => (st.setDarts ? (st.setPoints / st.setDarts) * 3 : 0);
export const avgF9 = (st) => (st.f9d ? (st.f9p / st.f9d) * 3 : 0);
