// Per-visit storage (from this version on) and the deeper statistics built from it.
// dartapp.visits (IndexedDB) = [{ mid, date, start, out, players: [{ pid, name }], v: [[p, total, nDarts, flags, restBefore, 'T20 20 D16'?], ...] }]
// flags: 1 = bust, 2 = finish. Older games only have their totals in dartapp.history and still count everywhere else.
import { getJSON, setJSON } from './storage.js';
import { label, parseLabel } from './board.js';
import { canCheckout } from './checkout.js';

const KEY = 'dartapp.visits';
export const allVisits = () => getJSON(KEY, []);

export function saveVisits(match) {
  const S = match.settings;
  if (!S.players.some((p) => p.pid)) return;
  const rows = [];
  for (const leg of match.legs) {
    const rest = S.players.map(() => S.start);
    for (const v of leg.visits) {
      const nd = v.nDarts || (v.darts ? v.darts.length : 3);
      rows.push([v.p, v.bust ? 0 : v.total, nd, (v.bust ? 1 : 0) | (v.finish ? 2 : 0), rest[v.p], v.darts ? v.darts.map(label).join(' ') : '']);
      if (!v.bust) rest[v.p] -= v.total;
    }
    rows.push(null); // leg separator
  }
  const list = allVisits().filter((x) => x.mid !== match.id);
  list.push({ mid: match.id, date: Date.now(), start: S.start, out: S.out, players: S.players.map((p) => ({ pid: p.pid || null, name: p.name })), v: rows });
  setJSON(KEY, list);
}

const RANGES = [[2, 40], [41, 100], [101, 170]];
// Deeper stats for one player id, optionally only games since `since` (ms).
export function deepStats(pid, since = 0) {
  const ms = allVisits().filter((m) => m.date >= since && m.players.some((p) => p.pid === pid));
  const co = RANGES.map(() => ({ tries: 0, hits: 0 }));
  const dbl = {}; // 'D16' -> { tries, hits }
  const dist = { v: 0, s60: 0, s100: 0, s140: 0, s180: 0 };
  let scP = 0, scV = 0, legs = 0, legDarts = 0;
  for (const m of ms) {
    const me = m.players.findIndex((p) => p.pid === pid);
    let ld = 0;
    for (const r of m.v) {
      if (!r) { ld = 0; continue; }
      const [p, total, nd, fl, restB, darts] = r;
      if (p !== me) continue;
      ld += nd;
      if (restB > 170) { scP += total; scV++; }
      dist.v++; if (total === 180) dist.s180++; else if (total >= 140) dist.s140++; else if (total >= 100) dist.s100++; else if (total >= 60) dist.s60++;
      if (restB <= 170 && canCheckout(restB, 3, m.out)) {
        const k = RANGES.findIndex(([a, b]) => restB >= a && restB <= b);
        if (k >= 0) { co[k].tries++; if (fl & 2) co[k].hits++; }
      }
      if (fl & 2) { legs++; legDarts += ld; }
      // per-double: each dart thrown at a one-dart finish
      if (darts && m.out !== 'single') {
        let rest = restB;
        for (const l of darts.split(' ')) {
          const d = parseLabel(l); if (!d) break;
          if ((rest <= 40 && rest % 2 === 0) || rest === 50) {
            const tgt = rest === 50 ? 'Bull' : 'D' + rest / 2;
            dbl[tgt] = dbl[tgt] || { tries: 0, hits: 0 }; dbl[tgt].tries++;
            if (l === tgt) dbl[tgt].hits++;
          }
          rest -= d.m * d.n; if (rest <= 1) break;
        }
      }
    }
  }
  return { games: ms.length, co, dbl, dist, scoringAvg: scV ? scP / scV : 0, dartsPerLeg: legs ? legDarts / legs : 0, legs };
}

// head-to-head between two players, from the match history (works for all games ever saved)
export function headToHead(history, a, b) {
  const byMid = {};
  for (const r of history) if (r.mid && r.finished && (r.pid === a || r.pid === b)) (byMid[r.mid] = byMid[r.mid] || {})[r.pid] = r;
  let wa = 0, wb = 0, n = 0, avgA = 0, avgB = 0;
  for (const g of Object.values(byMid)) {
    if (!g[a] || !g[b]) continue;
    n++; avgA += g[a].avg; avgB += g[b].avg;
    if (g[a].won) wa++; else if (g[b].won) wb++;
  }
  return { n, wa, wb, avgA: n ? avgA / n : 0, avgB: n ? avgB / n : 0 };
}
