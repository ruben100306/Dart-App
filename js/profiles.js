// Player accounts + match / training history. Stored through storage.js
// (localStorage under the same keys as always, mirrored to IndexedDB).
import { label, R, ORDER } from './board.js';
import { getJSON, setJSON, getRaw, setRaw, allKeys } from './storage.js';

const K = { players: 'dartapp.players', hist: 'dartapp.history', train: 'dartapp.training', pre: 'dartapp.preImport', backup: 'dartapp.lastBackup' };
const read = (k, d) => getJSON(k, d);
const write = (k, v) => setJSON(k, v);
const COLORS = ['#e0393b', '#22a05a', '#f2c14e', '#3d8bfd', '#b56cf0', '#ff8a3d', '#1fc8c8', '#e85d9e'];

// Deleted players stay in the list with a `deleted` timestamp (trash) and keep all their games.
export const allPlayers = () => read(K.players, []);
export const players = () => allPlayers().filter((p) => !p.deleted);
export const deletedPlayers = () => allPlayers().filter((p) => p.deleted);
export const player = (id) => players().find((p) => p.id === id) || null;
export const anyPlayer = (id) => allPlayers().find((p) => p.id === id) || null;
const activeIds = () => new Set(players().map((p) => p.id));
export function createPlayer(name) {
  name = String(name || '').trim().slice(0, 18);
  if (!name) throw new Error('Name fehlt');
  const list = allPlayers();
  const same = list.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (same) throw new Error(same.deleted ? 'Name liegt im Papierkorb, dort wiederherstellen' : 'Name gibt es schon');
  const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, color: COLORS[list.length % COLORS.length], created: Date.now() };
  list.push(p); write(K.players, list);
  return p;
}
export function setPlayerFav(id, fav) {
  const list = allPlayers(), p = list.find((x) => x.id === id);
  if (p) { if (+fav) p.fav = +fav; else delete p.fav; write(K.players, list); }
}
export function renamePlayer(id, name) {
  const list = allPlayers(), p = list.find((x) => x.id === id);
  if (p && name.trim()) { p.name = name.trim().slice(0, 18); write(K.players, list); }
}
// Soft delete: moves the player to the trash. Games and trainings are kept.
export function deletePlayer(id) {
  const list = allPlayers(), p = list.find((x) => x.id === id);
  if (p) { p.deleted = Date.now(); write(K.players, list); }
}
export function restorePlayer(id) {
  const list = allPlayers(), p = list.find((x) => x.id === id);
  if (p) { delete p.deleted; write(K.players, list); }
}
// Permanent delete, only from the trash after an explicit confirmation.
export function purgePlayer(id) {
  write(K.players, allPlayers().filter((p) => p.id !== id));
  write(K.hist, history().filter((h) => h.pid !== id));
  write(K.train, trainings().filter((h) => h.pid !== id));
}

export const history = () => read(K.hist, []);
// history of players that are not in the trash
export const activeHistory = () => { const ids = activeIds(); return history().filter((r) => r.pid && ids.has(r.pid)); };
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
    bestLeg: h.reduce((m, r) => (r.bestLeg && (!m || r.bestLeg < m) ? r.bestLeg : m), 0),
    trend: h.slice(-30).map((r) => ({ avg: r.avg, date: r.date, won: r.won })),
    recent: h.slice(-15).reverse(), hits, pts: pts.slice(-1500),
  };
}

// ---------- Heatmap SVG ----------
function wedge(r1, r2, a1, a2) {
  const p = (r, a) => { const t = (a * Math.PI) / 180; return `${(r * Math.sin(t)).toFixed(2)},${(-r * Math.cos(t)).toFixed(2)}`; };
  return `M${p(r1, a1)} L${p(r2, a1)} A${r2},${r2} 0 0 1 ${p(r2, a2)} L${p(r1, a2)} A${r1},${r1} 0 0 0 ${p(r1, a1)} Z`;
}
// colour ramp: navy → blue → green → yellow → white
function heat(t) {
  if (t <= 0) return '#14224a';
  const stops = [[20, 34, 74], [20, 99, 255], [31, 220, 132], [255, 214, 80], [255, 250, 220]];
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
  let s = `<svg class="heat" viewBox="-230 -230 460 460" xmlns="http://www.w3.org/2000/svg"><circle r="226" fill="#081028"/>`;
  ORDER.forEach((n, i) => {
    const a1 = i * 18 - 9, a2 = a1 + 18;
    const S = heat(t(String(n))), T = heat(t('T' + n)), D = heat(t('D' + n));
    s += `<path d="${wedge(R.bullOut, R.trebleIn, a1, a2)}" fill="${S}"/><path d="${wedge(R.trebleIn, R.trebleOut, a1, a2)}" fill="${T}"/>`;
    s += `<path d="${wedge(R.trebleOut, R.doubleIn, a1, a2)}" fill="${S}"/><path d="${wedge(R.doubleIn, R.doubleOut, a1, a2)}" fill="${D}"/>`;
    const rad = (i * 18 * Math.PI) / 180;
    s += `<text x="${(198 * Math.sin(rad)).toFixed(1)}" y="${(-198 * Math.cos(rad) + 7).toFixed(1)}" text-anchor="middle" font-size="21" font-weight="700" fill="#c3d0f2" font-family="system-ui,sans-serif">${n}</text>`;
  });
  s += `<circle r="${R.bullOut}" fill="${heat(t('25'))}"/><circle r="${R.bullIn}" fill="${heat(t('Bull'))}"/>`;
  s += `<g fill="none" stroke="#000" stroke-opacity=".35" stroke-width=".8">${[R.bullIn, R.bullOut, R.trebleIn, R.trebleOut, R.doubleIn, R.doubleOut].map((r) => `<circle r="${r}"/>`).join('')}</g>`;
  for (const [x, y] of pts) s += `<circle cx="${x}" cy="${-y}" r="2.6" fill="#fff" fill-opacity=".6"/>`;
  s += `</svg>`;
  return { svg: s, total, miss: hits.Miss || 0 };
}

// ---------- Backup ----------
// Format: flat object { 'dartapp.<key>': '<raw string>' } (unchanged, so old backups still load).
export function exportAll() {
  const keys = allKeys().filter((k) => k !== K.pre && k !== 'dartapp.deviceId'); // the device id must stay unique per phone
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, getRaw(k)])));
}
export function markBackup() { write(K.backup, { date: Date.now(), games: history().length }); }
export const lastBackup = () => read(K.backup, null);

const parseArr = (v) => { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } };
const trainKey = (t) => `${t.pid}|${t.date}|${t.mode}`;
// Merge a backup into the current data. Nothing that exists here is removed.
// Before merging, the current state is kept in dartapp.preImport so the import can be undone.
export function importAll(json) {
  const d = JSON.parse(json);
  if (!d || typeof d !== 'object' || !d[K.players]) throw new Error('Keine Dartapp-Sicherung');
  const inP = parseArr(d[K.players]), inH = parseArr(d[K.hist]), inT = parseArr(d[K.train]);
  const snap = { date: Date.now(), players: getRaw(K.players), hist: getRaw(K.hist), train: getRaw(K.train) };
  const P = allPlayers(), ids = new Set(P.map((p) => p.id));
  let addedP = 0, addedH = 0, addedT = 0;
  for (const p of inP) {
    if (!p || !p.id) continue;
    if (ids.has(p.id)) continue;
    let name = p.name;
    if (P.some((x) => x.name.toLowerCase() === String(name).toLowerCase())) name = (String(name).slice(0, 15) + ' (2)');
    P.push({ ...p, name }); ids.add(p.id); addedP++;
  }
  const H = history(), hIds = new Set(H.map((r) => r.id));
  for (const r of inH) if (r && r.id && !hIds.has(r.id)) { H.push(r); hIds.add(r.id); addedH++; }
  H.sort((a, b) => (a.date || 0) - (b.date || 0));
  const T = trainings(), tIds = new Set(T.map(trainKey));
  for (const t of inT) if (t && !tIds.has(trainKey(t))) { T.push(t); tIds.add(trainKey(t)); addedT++; }
  T.sort((a, b) => (a.date || 0) - (b.date || 0));
  snap.afterH = H.length; snap.afterT = T.length;
  write(K.pre, snap);
  write(K.players, P); write(K.hist, H); write(K.train, T);
  // other keys (settings, camera model): only fill in what is missing here
  for (const [k, v] of Object.entries(d)) {
    if (!k.startsWith('dartapp.') || [K.players, K.hist, K.train, K.pre, K.backup, 'dartapp.revs'].includes(k)) continue;
    if (getRaw(k) == null && typeof v === 'string') setRaw(k, v);
  }
  return { addedP, addedH, addedT };
}
export const preImport = () => read(K.pre, null);
// Only possible while no game or training was saved after the import (so nothing new gets lost).
export const canUndoImport = () => { const s = preImport(); return !!s && history().length === s.afterH && trainings().length === s.afterT; };
export function undoImport() {
  const s = preImport(); if (!s || !canUndoImport()) return false;
  setRaw(K.players, s.players ?? '[]');
  setRaw(K.hist, s.hist ?? '[]');
  setRaw(K.train, s.train ?? '[]');
  write(K.pre, null);
  return true;
}
