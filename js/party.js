// Other game modes: Cricket, Cut-Throat Cricket, Shanghai, Half-It, Killer.
// A game is { mode, players: [{ name, pid?, bot? }], starter, darts: [{ m, n }] }.
// The state is always rebuilt from the dart list (replay), so undo = drop the last dart.
import { label } from './board.js';

export const PARTY = {
  cricket: { name: 'Cricket', desc: '15 bis 20 und Bull je dreimal treffen. Danach bringen weitere Treffer Punkte, bis der Gegner die Zahl auch zu hat.' },
  cutthroat: { name: 'Cut-Throat', desc: 'Cricket mit umgekehrten Punkten: Treffer auf offene Zahlen geben den Gegnern Punkte. Wenig Punkte gewinnt.' },
  shanghai: { name: 'Shanghai', desc: '7 Runden, Ziel ist die Rundenzahl. Single, Double und Triple in einer Aufnahme gewinnt sofort.' },
  halfit: { name: 'Half-It', desc: 'Start mit 40. Neun Ziele von 15 bis Bull. Wer in einer Runde das Ziel nicht trifft, wird halbiert.' },
  killer: { name: 'Killer', desc: 'Jeder bekommt eine Zahl. Erst das eigene Doppel treffen, dann als Killer die Doppel der anderen. 3 Leben.' },
};
export const CRICKET_NUMS = [20, 19, 18, 17, 16, 15, 25];
const HALFIT = [{ t: 15, l: '15' }, { t: 16, l: '16' }, { t: 'D', l: 'Doppel' }, { t: 17, l: '17' }, { t: 18, l: '18' }, { t: 'T', l: 'Triple' }, { t: 19, l: '19' }, { t: 20, l: '20' }, { t: 25, l: 'Bull' }];
const SH_ROUNDS = 7, CR_ROUNDS = 20;

export function newParty(mode, players, starter = 0) {
  const g = { id: 'g' + Date.now().toString(36), mode, players, starter, darts: [], created: Date.now() };
  if (mode === 'killer') { // distinct random numbers
    const pool = [...Array(20)].map((_, i) => i + 1).sort(() => Math.random() - 0.5);
    g.nums = players.map((_, i) => pool[i]);
  }
  return g;
}

export function replayParty(g) {
  const n = g.players.length, cr = g.mode === 'cricket' || g.mode === 'cutthroat';
  const P = g.players.map((p, i) => ({ name: p.name, marks: Object.fromEntries(CRICKET_NUMS.map((k) => [k, 0])), score: g.mode === 'halfit' ? 40 : 0, lives: 3, killer: false, num: g.nums?.[i], darts: 0, markSum: 0, out: false }));
  let cur = g.starter % n, inVisit = [], round = 0, winner = -1, visitHit = false;
  const nextPlayer = () => { do { cur = (cur + 1) % n; } while (P[cur].out && P.some((p) => !p.out)); if (cur === g.starter % n) round++; };
  const closedByAll = (k, except) => P.every((p, j) => j === except || p.marks[k] >= 3);
  for (const d of g.darts) {
    if (winner >= 0) break;
    const p = P[cur]; p.darts++; inVisit.push(d);
    if (cr) {
      const k = d.n;
      if (d.m && CRICKET_NUMS.includes(k)) {
        const marks = d.n === 25 ? Math.min(d.m, 2) : d.m;
        p.markSum += marks;
        let extra = Math.max(0, p.marks[k] + marks - 3);
        p.marks[k] = Math.min(3, p.marks[k] + marks);
        if (extra && !closedByAll(k, cur)) {
          if (g.mode === 'cricket') p.score += extra * k;
          else P.forEach((q, j) => { if (j !== cur && q.marks[k] < 3) q.score += extra * k; });
        }
      }
      const allClosed = CRICKET_NUMS.every((k) => p.marks[k] >= 3);
      if (allClosed) {
        const best = g.mode === 'cricket' ? P.every((q, j) => j === cur || p.score >= q.score) : P.every((q, j) => j === cur || p.score <= q.score);
        if (best) winner = cur;
      }
    } else if (g.mode === 'shanghai') {
      const t = round + 1;
      if (d.n === t) p.score += d.m * t;
      if (inVisit.length === 3 && [1, 2, 3].every((m) => inVisit.some((x) => x.n === t && x.m === m))) { winner = cur; p.shanghai = true; }
    } else if (g.mode === 'halfit') {
      const T = HALFIT[round]?.t;
      const hit = d.m && (T === 'D' ? d.m === 2 : T === 'T' ? d.m === 3 : d.n === T);
      if (hit) { p.score += d.m * d.n; visitHit = true; }
      if (inVisit.length === 3 && !visitHit) p.score = Math.floor(p.score / 2);
    } else if (g.mode === 'killer') {
      if (d.m === 2) {
        if (!p.killer && d.n === p.num) p.killer = true;
        else if (p.killer) {
          const v = P.findIndex((q, j) => j !== cur && !q.out && q.num === d.n);
          if (v >= 0) { P[v].lives--; if (P[v].lives <= 0) P[v].out = true; }
          else if (d.n === p.num) { p.lives--; if (p.lives <= 0) p.out = true; } // own double as killer costs a life
        }
      }
      const alive = P.filter((q) => !q.out);
      if (alive.length === 1 && n > 1) winner = P.indexOf(alive[0]);
      if (p.out) { inVisit = [0, 0, 0]; } // eliminated mid-visit: visit ends
    }
    if (winner < 0 && inVisit.length >= 3) {
      inVisit = []; visitHit = false; nextPlayer();
      const limit = cr ? CR_ROUNDS : g.mode === 'shanghai' ? SH_ROUNDS : g.mode === 'halfit' ? HALFIT.length : Infinity;
      if (round >= limit) { // after the last round: best score wins
        const sc = P.map((q) => q.score);
        const best = g.mode === 'cutthroat' ? Math.min(...sc) : Math.max(...sc);
        winner = sc.indexOf(best);
      }
    }
  }
  const target = g.mode === 'shanghai' ? { label: String(round + 1), n: round + 1 } : g.mode === 'halfit' ? { label: HALFIT[round]?.l || '' } : null;
  const roundsTotal = cr ? CR_ROUNDS : g.mode === 'shanghai' ? SH_ROUNDS : g.mode === 'halfit' ? HALFIT.length : 0;
  return { P, cur, inVisit, round, roundsTotal, winner, over: winner >= 0, target };
}

// MPR (marks per round) for cricket
export const mpr = (p) => (p.darts ? (p.markSum / p.darts) * 3 : 0);

// where a bot aims next
export function botAim(g, s) {
  const p = s.P[s.cur];
  if (g.mode === 'cricket' || g.mode === 'cutthroat') {
    const open = CRICKET_NUMS.filter((k) => p.marks[k] < 3);
    const scoreable = CRICKET_NUMS.filter((k) => p.marks[k] >= 3 && s.P.some((q, j) => j !== s.cur && q.marks[k] < 3));
    const behind = g.mode === 'cricket' ? s.P.some((q, j) => j !== s.cur && q.score > p.score) : false;
    const k = behind && scoreable.length ? scoreable[0] : open[0] ?? scoreable[0] ?? 20;
    return k === 25 ? { m: 2, n: 25 } : { m: 3, n: k };
  }
  if (g.mode === 'shanghai') return { m: 3, n: s.round + 1 };
  if (g.mode === 'halfit') {
    const T = HALFIT[s.round]?.t;
    return T === 'D' ? { m: 2, n: 20 } : T === 'T' ? { m: 3, n: 20 } : T === 25 ? { m: 2, n: 25 } : { m: 3, n: T || 20 };
  }
  if (g.mode === 'killer') {
    if (!p.killer) return { m: 2, n: p.num };
    const vic = s.P.map((q, j) => ({ q, j })).filter((x) => x.j !== s.cur && !x.q.out).sort((a, b) => a.q.lives - b.q.lives)[0];
    return { m: 2, n: vic ? vic.q.num : 20 };
  }
  return { m: 3, n: 20 };
}
export const dartLabel = label;
