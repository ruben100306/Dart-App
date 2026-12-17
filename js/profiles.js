// Player accounts + match / training history (stored on this device in localStorage).
import { label, R, ORDER } from './board.js';

const K = { players: 'dartapp.players', hist: 'dartapp.history', train: 'dartapp.training' };
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); } };
const COLORS = ['#e0393b', '#22a05a', '#f2c14e', '#3d8bfd', '#b56cf0', '#ff8a3d', '#1fc8c8', '#e85d9e'];

export const players = () => read(K.players, []);
export const player = (id) => players().find((p) => p.id === id) || null;
export function createPlayer(name) {
  name = String(name || '').trim().slice(0, 18);
  if (!name) throw new Error('Name fehlt');
  const list = players();
  if (list.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Error('Name gibt es schon');
  const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, color: COLORS[list.length % COLORS.length], created: Date.now() };
  list.push(p); write(K.players, list);
  return p;
}
export function renamePlayer(id, name) {
  const list = players(), p = list.find((x) => x.id === id);
  if (p && name.trim()) { p.name = name.trim().slice(0, 18); write(K.players, list); }
}
export function deletePlayer(id) {
  write(K.players, players().filter((p) => p.id !== id));
  write(K.hist, history().filter((h) => h.pid !== id));
  write(K.train, trainings().filter((h) => h.pid !== id));
}

export const history = () => read(K.hist, []);
export const trainings = () => read(K.train, []);
export function addHistory(rows) { const h = history(); h.push(...rows); write(K.hist, h); }
export function addTraining(row) { const h = trainings(); h.push(row); write(K.train, h); }

// Per-player match record from a finished (or ended) match state.
export function recordsFromMatch(match, st, finished) {
  const S = match.settings, out = [];
  const names = S.players.map((p) => p.name);
  st.players.forEach((p, i) => {
    const sp = S.players[i];
    if (sp.bot) return; // bots have no account
    const hits = {}, pts = [];
    for (const leg of match.legs) for (const v of leg.visits) {
      if (v.p !== i || !v.darts) continue;
      v.darts.forEach((d, k) => { const l = label(d); hits[l] = (hits[l] || 0) + 1; const pos = v.pos?.[k]; if (pos) pts.push([Math.round(pos.x), Math.round(pos.y)]); });
    }
    const s = p.stats;
    out.push({
      id: match.id + '-' + i, mid: match.id, date: Date.now(), pid: sp.pid || null, name: sp.name,
      game: S.start, out: S.out, finished: !!finished,
      opp: names.filter((_, j) => j !== i).join(', ') || 'Solo', solo: names.length === 1,
      won: finished && st.winner === i,
      avg: s.darts ? (s.points / s.darts) * 3 : 0, f9: s.f9d ? (s.f9p / s.f9d) * 3 : 0,
      darts: s.darts, points: s.points, s180: s.s180, s140: s.s140, s100: s.s100, s60: s.s60,
      high: s.high, highFinish: s.highFinish, checkouts: s.checkouts, coAttempts: s.coAttempts,
      bestLeg: s.bestLeg, legsWon: s.legsTotal || 0, legsPlayed: match.legs.filter((l) => l.visits.some((v) => v.finish)).length,
      hits, pts: pts.slice(0, 300),
    });
  });
  return out;
}

// Aggregate stats for one player id (or all when null)
export function summary(pid) {
  const h = history().filter((r) => (pid ? r.pid === pid : r.pid) && r.darts > 0);
  const sum = (f) => h.reduce((a, r) => a + (f(r) || 0), 0);
  const points = sum((r) => r.points), darts = sum((r) => r.darts);
  const f9 = h.filter((r) => r.f9).map((r) => r.f9);
  const hits = {}, pts = [];
  for (const r of h) { for (const [k, v] of Object.entries(r.hits || {})) hits[k] = (hits[k] || 0) + v; if (r.pts) pts.push(...r.pts); }
  const games = h.filter((r) => r.finished);
  const last10 = h.slice(-10);
  const l10p = last10.reduce((a, r) => a + r.points, 0), l10d = last10.reduce((a, r) => a + r.darts, 0);
  return {
    matches: games.length, played: h.length, wins: games.filter((r) => r.won).length,
    avg: darts ? (points / darts) * 3 : 0, last10: l10d ? (l10p / l10d) * 3 : 0,
    bestAvg: Math.max(0, ...h.map((r) => r.avg)), f9: f9.length ? f9.reduce((a, b) => a + b, 0) / f9.length : 0,
    darts, s180: sum((r) => r.s180), s140: sum((r) => r.s140), s100: sum((r) => r.s100),
    highFinish: Math.max(0, ...h.map((r) => r.highFinish || 0)), high: Math.max(0, ...h.map((r) => r.high || 0)),
    checkouts: sum((r) => r.checkouts), coAttempts: sum((r) => r.coAttempts),
    bestLeg: Math.min(...h.map((r) => r.bestLeg || 999)) === 999 ? 0 : Math.min(...h.map((r) => r.bestLeg || 999)),
    trend: h.slice(-30).map((r) => ({ avg: r.avg, date: r.date, won: r.won })),
    recent: h.slice(-15).reverse(), hits, pts: pts.slice(-1500),
  };
}

// ---------- Heatmap SVG ----------
function wedge(r1, r2, a1, a2) {
  const p = (r, a) => { const t = (a * Math.PI) / 180; return `${(r * Math.sin(t)).toFixed(2)},${(-r * Math.cos(t)).toFixed(2)}`; };
  return `M${p(r1, a1)} L${p(r2, a1)} A${r2},${r2} 0 0 1 ${p(r2, a2)} L${p(r1, a2)} A${r1},${r1} 0 0 0 ${p(r1, a1)} Z`;
}
// colour ramp: dark → red → yellow → white
function heat(t) {
  if (t <= 0) return '#1a2420';
  const stops = [[26, 36, 32], [120, 20, 40], [224, 57, 59], [242, 193, 78], [255, 250, 220]];
  const x = Math.min(1, Math.sqrt(t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c.join(',')})`;
}
export function heatmapSVG(hits, pts = []) {
  const total = Object.values(hits).reduce((a, b) => a + b, 0);
  const area = (l) => {
    if (l === 'Bull') return 1; if (l === '25') return 2.5; if (l.startsWith('T')) return 1; if (l.startsWith('D')) return 1; return 8;
  };
  let max = 0;
  for (const [l, c] of Object.entries(hits)) if (l !== 'Miss') max = Math.max(max, c / area(l));
  const t = (l) => (max ? ((hits[l] || 0) / area(l)) / max : 0);
  let s = `<svg class="heat" viewBox="-230 -230 460 460" xmlns="http://www.w3.org/2000/svg"><circle r="226" fill="#0b100d"/>`;
  ORDER.forEach((n, i) => {
    const a1 = i * 18 - 9, a2 = a1 + 18;
    const S = heat(t(String(n))), T = heat(t('T' + n)), D = heat(t('D' + n));
    s += `<path d="${wedge(R.bullOut, R.trebleIn, a1, a2)}" fill="${S}"/><path d="${wedge(R.trebleIn, R.trebleOut, a1, a2)}" fill="${T}"/>`;
    s += `<path d="${wedge(R.trebleOut, R.doubleIn, a1, a2)}" fill="${S}"/><path d="${wedge(R.doubleIn, R.doubleOut, a1, a2)}" fill="${D}"/>`;
    const rad = (i * 18 * Math.PI) / 180;
    s += `<text x="${(198 * Math.sin(rad)).toFixed(1)}" y="${(-198 * Math.cos(rad) + 7).toFixed(1)}" text-anchor="middle" font-size="21" font-weight="700" fill="#cfc6af" font-family="system-ui,sans-serif">${n}</text>`;
  });
  s += `<circle r="${R.bullOut}" fill="${heat(t('25'))}"/><circle r="${R.bullIn}" fill="${heat(t('Bull'))}"/>`;
  s += `<g fill="none" stroke="#000" stroke-opacity=".35" stroke-width=".8">${[R.bullIn, R.bullOut, R.trebleIn, R.trebleOut, R.doubleIn, R.doubleOut].map((r) => `<circle r="${r}"/>`).join('')}</g>`;
  for (const [x, y] of pts) s += `<circle cx="${x}" cy="${-y}" r="2.6" fill="#2bd4ff" fill-opacity=".55"/>`;
  s += `</svg>`;
  return { svg: s, total, miss: hits.Miss || 0 };
}

// Backup of everything
export function exportAll() {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('dartapp.'));
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])));
}
export function importAll(json) {
  const d = JSON.parse(json);
  if (!d['dartapp.players']) throw new Error('Keine Dartapp-Sicherung');
  for (const [k, v] of Object.entries(d)) if (k.startsWith('dartapp.')) localStorage.setItem(k, v);
}
