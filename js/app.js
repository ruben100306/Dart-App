import { boardSVG, svgPointToBoard, segmentAt, label, val, MISS, R, ORDER, segmentOdds, nearestInSegment, parseLabel } from './board.js';
import { checkouts, minDarts } from './checkout.js';
import { newMatch, replay, addVisit, undo, visitFromDarts, visitFromTotal, avg, avgF9, legAvg, setAvg } from './game.js';
import { LEVELS, levelById, botDart } from './bot.js';
import { Detector, calibrationMatrices, apply, CAL_TARGETS, findBoard, refineCalibration, fitFromTaps, viewAngle } from './vision.js';
import { Learner } from './learn.js';
import * as LD from './learndata.js';
import { pairCode, newPairCode, remoteUrl, PairHost, PairClient, TvClient, OnlineHost, OnlineGuest, onlineCode } from './pair.js';
import { players, player, createPlayer, renamePlayer, setPlayerFav, deletePlayer, history, activeHistory, trainings, addHistory, addTraining, recordsFromMatch, summary, heatmapSVG } from './profiles.js';
import { initStorage, setRaw, requestPersist } from './storage.js';
import { initSafety, renderBackupBox, renderBackupBanner } from './safety.js';
import { initTrainUI, renderTrainSetup } from './trainui.js';
import { bestOf, beltHtml } from './training.js';
import { saveVisits, deepStats, headToHead } from './stats.js';
import { PARTY } from './party.js';
import { initPartyUI, startParty, renderParty, partyActive, partyResults } from './partyui.js';

// load players/stats (localStorage + IndexedDB) before anything renders
await initStorage();

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { const v = localStorage.getItem('dartapp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { setRaw('dartapp.' + k, JSON.stringify(v)); },
  del(k) { try { localStorage.removeItem('dartapp.' + k); } catch {} },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let toastT;
function toast(msg, ms = 2200) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function modal(html, onMount) {
  $('sheet').innerHTML = html; $('modal').classList.remove('hidden');
  onMount?.($('sheet'));
}
function closeModal() { $('modal').classList.add('hidden'); $('sheet').innerHTML = ''; }
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d).replace('.', ',') : '–');

const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const learner = new Learner();
const params = new URLSearchParams(location.search);
const clean = (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- screens ----------
const SCREENS = ['home', 'setupScr', 'players', 'train', 'stats', 'game', 'party', 'cams', 'model', 'remote', 'tvScr', 'onlineScr'];
let screen = 'home';
const NAV = { home: 'navHome', players: 'navPlayers', train: 'navTrain', stats: 'navStats', cams: 'navCams', model: 'navCams' };
function show(name) {
  screen = name;
  SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== name));
  const navOn = NAV[name] || (['setupScr', 'game', 'party'].includes(name) ? 'navHome' : '');
  document.querySelectorAll('.mainnav .nav').forEach((b) => b.classList.toggle('on', b.id === navOn));
  document.body.dataset.screen = name;
  // zooming is allowed everywhere except where taps must hit (game, TV, phone camera)
  const vp = document.querySelector('meta[name=viewport]'), lock = ['game', 'party', 'tvScr', 'remote'].includes(name);
  if (vp) vp.content = 'width=device-width, initial-scale=1, viewport-fit=cover' + (lock ? ', maximum-scale=1, user-scalable=no' : '');
  closeMore(); syncPills();
  if (name === 'model') renderModel();
  if (name === 'cams') renderCams();
  if (name === 'game') { render(); keepAwake(); }
  if (name === 'party') { renderParty(); keepAwake(); }
  if (name === 'home' || name === 'stats') renderDashboard();
  if (name === 'setupScr') renderSetup();
  if (name === 'players') renderPlayers();
  if (name === 'train') renderTrainSetup();
  window.scrollTo(0, 0);
}
$('goHome').onclick = $('gameHome').onclick = () => show('home');
$('navHome').onclick = () => show('home');
$('navPlayers').onclick = () => show('players');
$('navTrain').onclick = () => show('train');
$('navStats').onclick = () => show('stats');
$('navCams').onclick = $('camPill').onclick = $('autoConnect').onclick = () => show('cams');
$('navModel').onclick = () => show('model');
document.addEventListener('click', (e) => { const b = e.target.closest('[data-show]'); if (b) show(b.dataset.show); });
// top bar: way back into a running game + how many cameras are connected
const gameOpen = () => !!((match && !st?.over) || partyActive());
const resumeGame = () => show(match && !st.over ? 'game' : 'party');
$('resumePill').onclick = resumeGame;
function syncPills() {
  $('resumePill').classList.toggle('hidden', !gameOpen() || screen === 'home');
  const n = Object.values(cams).filter((c) => c.use && c.stream).length;
  $('camPillTxt').textContent = n ? `${n} Kamera${n > 1 ? 's' : ''}` : 'Verbinden';
  $('camDot').classList.toggle('on', n > 0);
}
// menu inside a running game: everything that is not needed for every throw
function closeMore() { $('gameMenu').classList.add('hidden'); }
$('gameMore').onclick = () => {
  $('callerBtn').querySelector('b').textContent = opts.caller ? 'Ansager ausschalten' : 'Ansager einschalten';
  $('gameMenu').classList.toggle('hidden');
};
document.addEventListener('click', (e) => { if (!e.target.closest('#gameMore')) closeMore(); });
$('navFull').onclick = $('gameFull').onclick = () => {
  const d = document;
  if (!d.fullscreenElement) d.documentElement.requestFullscreen?.().catch(() => {}); else d.exitFullscreen?.();
};
// tabs inside a screen (statistics, training)
function subTabs(id, def) {
  const bar = $(id), box = bar.parentElement;
  const set = (t) => {
    bar.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', b.dataset.tab === t); });
    box.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t));
  };
  bar.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) set(b.dataset.tab); };
  set(def);
}
subTabs('statTabs', 'over'); subTabs('trainTabs', 'today');
let wakeLock = null;
async function keepAwake() { try { if (!wakeLock) { wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => (wakeLock = null)); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (screen === 'game' || screen === 'remote')) keepAwake(); });

// ---------- caller (speech) ----------
let opts = { caller: true, autoConfirm: true, askDarts: true, fx: true, ...store.get('opts', {}) };
// app settings (profile screen), saved right away
const OPT = { optCaller: 'caller', optFx: 'fx', optAskDarts: 'askDarts', optAutoConfirm: 'autoConfirm' };
function syncOpts() { for (const [id, k] of Object.entries(OPT)) $(id).checked = opts[k] !== false; }
for (const [id, k] of Object.entries(OPT)) $(id).onchange = (e) => { opts[k] = e.target.checked; store.set('opts', opts); };
$('callerBtn').onclick = () => { opts.caller = !opts.caller; store.set('opts', opts); syncOpts(); toast(opts.caller ? 'Ansager an' : 'Ansager aus'); };
syncOpts();
function say(text) {
  if (!opts.caller || !('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE'; u.rate = 1.05;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('de'));
    if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch {}
}

// =====================================================================
// DASHBOARD
// =====================================================================
const fmtDate = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
function trendSVG(el, trend) {
  if (!trend.length) { el.innerHTML = '<p class="hint">Noch keine Spiele. Spiel eine Runde mit deinem Account, dann erscheint hier dein Verlauf.</p>'; return; }
  const draw = () => {
    const W = Math.max(260, el.clientWidth), H = 180, pad = 28;
    const vals = trend.map((t) => t.avg), mx = Math.max(...vals) * 1.1 || 1, mn = Math.max(0, Math.min(...vals) * 0.85);
    const x = (i) => pad + (trend.length === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (trend.length - 1));
    const y = (v) => H - pad - ((v - mn) / (mx - mn || 1)) * (H - 2 * pad);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">`;
    s += `<line x1="${pad}" x2="${W - pad}" y1="${y(mean)}" y2="${y(mean)}" stroke="#7f93c9" stroke-dasharray="5 5" stroke-width="1.5"/>`;
    s += `<text x="${W - pad}" y="${y(mean) - 6}" text-anchor="end" fill="#c3d0f2" font-size="13">Ø ${fmt(mean)}</text>`;
    s += `<polyline fill="none" stroke="#35b6ff" stroke-width="3" stroke-linejoin="round" points="${trend.map((t, i) => `${x(i)},${y(t.avg)}`).join(' ')}"/>`;
    trend.forEach((t, i) => { s += `<circle cx="${x(i)}" cy="${y(t.avg)}" r="4.5" fill="${t.won ? '#1fdc84' : '#ff2d6f'}" stroke="#0d1835" stroke-width="2"><title>${fmtDate(t.date)}: ${fmt(t.avg)}</title></circle>`; });
    s += `<text x="${pad}" y="${H - 8}" fill="#9fb0d6" font-size="12">${fmtDate(trend[0].date)}</text><text x="${W - pad}" y="${H - 8}" text-anchor="end" fill="#9fb0d6" font-size="12">${fmtDate(trend[trend.length - 1].date)}</text>`;
    el.innerHTML = s + '</svg>';
  };
  draw();
  el._ro?.disconnect(); el._ro = new ResizeObserver(() => draw()); el._ro.observe(el);
}
function kpiHtml(s) {
  const co = s.coAttempts ? Math.round((s.checkouts / s.coAttempts) * 100) + ' %' : '–';
  const k = [
    ['Average', s.played ? fmt(s.avg, 2) : '–', 'hot'], ['Letzte 10', s.played ? fmt(s.last10, 2) : '–'], ['First 9', s.played ? fmt(s.f9, 2) : '–'],
    ['Checkout-Quote', co], ['180er', s.s180], ['Höchstes Finish', s.highFinish || '–'], ['Spiele / Siege', `${s.matches} / ${s.wins}`], ['Bestes Leg', s.bestLeg ? s.bestLeg + ' Darts' : '–'],
  ];
  return k.map(([l, v, c]) => `<div class="kpi ${c || ''}"><b>${v}</b><span>${l}</span></div>`).join('');
}
function recentHtml(rows, withName) {
  if (!rows.length) return '<p class="hint">Noch keine Spiele gespeichert.</p>';
  return `<div class="rlist">${rows.map((r) => `<div class="ritem"><span class="res ${r.finished ? (r.won ? 'w' : 'l') : 'o'}">${r.finished ? (r.won ? 'S' : 'N') : '–'}</span>
    <div><b>${withName ? esc(r.name) + ' · ' : ''}${r.game} ${r.solo ? 'Solo' : 'gegen ' + esc(r.opp)}</b><small>${fmtDate(r.date)} · ${r.darts} Darts${r.highFinish ? ' · Finish ' + r.highFinish : ''}${r.s180 ? ' · ' + r.s180 + '×180' : ''}</small></div>
    <span class="ravg">${fmt(r.avg)}</span></div>`).join('')}</div>`;
}
function renderDashboard() {
  renderBackupBanner();
  if (screen === 'stats') setTimeout(renderDeep, 0);
  const ps = players();
  const sel = $('dashPlayer');
  let pid = store.get('dashPid', ps[0]?.id || '');
  if (pid && !ps.some((p) => p.id === pid)) pid = ps[0]?.id || '';
  sel.innerHTML = ps.length ? ps.map((p) => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('') : '<option value="">Noch kein Account</option>';
  const s = summary(pid || '__none');
  $('dashKpis').innerHTML = kpiHtml(s);
  const coQ = s.coAttempts ? Math.round((s.checkouts / s.coAttempts) * 100) + ' %' : '–';
  if (screen === 'home') renderHome(pid && player(pid), s, coQ);
  trendSVG($('dashTrend'), s.trend);
  $('dashRecent').innerHTML = recentHtml(s.recent.slice(0, 6));
  const hm = heatmapSVG(s.hits, s.pts);
  $('dashBoard').innerHTML = hm.total
    ? `${hm.svg}<p class="hint center">Heatmap aus ${hm.total} Einzeldarts${hm.miss ? `, davon ${hm.miss} daneben` : ''}</p>`
    : `${boardSVG({ cls: 'board deco' })}<p class="hint center">Gib im Spiel „Einzeldarts“ ein, dann siehst du hier, wo deine Darts landen.</p>`;
  // leaderboard + records
  const board = ps.map((p) => ({ p, s: summary(p.id) })).filter((x) => x.s.played).sort((a, b) => b.s.avg - a.s.avg);
  $('dashBoardList').innerHTML = board.length ? `<ol class="lead">${board.map((x, i) => `<li><span class="rank">${i + 1}</span><i class="av" style="background:${x.p.color}">${esc(x.p.name[0] || '?')}</i><b>${esc(x.p.name)}</b><span>${x.s.played} Spiele</span><em>${fmt(x.s.avg, 2)}</em></li>`).join('')}</ol>` : '<p class="hint">Leg Accounts an und spiel ein paar Runden.</p>';
  const h = activeHistory();
  const best = (f) => h.reduce((a, r) => (f(r) > (a ? f(a) : 0) ? r : a), null);
  const rec = [['Bester Match-Average', best((r) => r.avg), (r) => fmt(r.avg, 2)], ['Höchstes Finish', best((r) => r.highFinish || 0), (r) => r.highFinish], ['Meiste 180er in einem Spiel', best((r) => r.s180), (r) => r.s180 + '×'], ['Höchste Aufnahme', best((r) => r.high || 0), (r) => r.high]];
  $('dashRecords').innerHTML = h.length ? `<div class="recs">${rec.map(([l, r, f]) => r ? `<div><span>${l}</span><b>${f(r)}</b><small>${esc(r.name)} · ${fmtDate(r.date)}</small></div>` : '').join('')}</div>` : '<p class="hint">Hier stehen bald eure Bestwerte.</p>';
}
// ---------- start screen: one tap to play, everything else one tap away ----------
const slotLine = (sl) => (sl.length > 1 ? sl.map((x, i) => slotName(x, i)).join(' gegen ') : `${slotName(sl[0], 0)} solo`);
const lastSetup = () => { const l = store.get('setup2', null); return l?.slots?.length && l.slots.every((x) => x.type !== 'profile' || player(x.pid)) ? l : null; };
$('heroArt').innerHTML = boardSVG();
function renderHome(p, s, coQ) {
  const open = gameOpen(), last = lastSetup();
  $('heroTitle').textContent = open ? 'Spiel läuft' : 'Jetzt spielen';
  $('heroSub').textContent = open ? (match && !st.over ? `${st.settings.start} · ${st.players.map((x) => `${x.name} ${x.rest}`).join(' : ')}` : 'Dein Spiel wartet auf dich')
    : last ? `${last.cfg.start} · ${slotLine(last.slots)} · ${last.cfg.sets ? `First to ${last.cfg.sets} Sets` : `First to ${last.cfg.legs}`}` : 'Solo, gegen Freunde oder gegen die KI';
  $('heroGo').textContent = open ? 'Weiterspielen' : 'Los geht’s';
  $('dNew').textContent = open ? 'Neues Spiel' : 'Anpassen';
  $('dNew').classList.toggle('hidden', !open && !last);
  $('qBot').textContent = `${levelById(botLevel).name} · Ø ${levelById(botLevel).avg}`;
  $('homeMe').innerHTML = p
    ? `<button class="mecard" data-show="stats">${av(p)}<b class="mename">${esc(p.name)}</b><span><small>Average</small><b>${s.played ? fmt(s.avg, 1) : '–'}</b></span><span><small>Siege</small><b>${s.matches ? Math.round((s.wins / s.matches) * 100) + ' %' : '–'}</b></span><span><small>Checkout</small><b>${coQ}</b></span></button>`
    : `<form class="hello" id="hello"><label for="helloName">Wie heißt du?</label><div class="row"><input id="helloName" maxlength="18" placeholder="Dein Name" autocomplete="off"><button class="primary">Speichern</button></div><small>Dann merkt sich die App deine Spiele und deinen Average.</small></form>`;
  if ($('hello')) $('hello').onsubmit = (e) => { e.preventDefault(); try { const n = createPlayer($('helloName').value); store.set('dashPid', n.id); slots = null; toast(`Willkommen, ${n.name}!`); renderDashboard(); } catch (err) { toast(err.message); } };
  $('homeRecent').innerHTML = recentHtml(s.recent.slice(0, 4));
}
$('heroGo').onclick = () => { if (gameOpen()) return resumeGame(); const l = lastSetup(); if (l) startMatch(l.cfg, l.slots); else show('setupScr'); };
// deeper stats (from per-visit data, saved since this version) + head-to-head
function renderDeep() {
  const pid = $('dashPlayer').value;
  if (!pid) { $('deepBox').innerHTML = ''; $('h2hBox').innerHTML = ''; return; }
  const days = +$('deepRange').value, d = deepStats(pid, days ? Date.now() - days * 864e5 : 0);
  const pct = (h, t) => (t ? Math.round((h / t) * 100) + ' %' : '–');
  const bar = (h, t) => `<i class="qbar"><b style="width:${t ? Math.round((h / t) * 100) : 0}%"></b></i>`;
  const dbl = Object.entries(d.dbl).filter(([, x]) => x.tries >= 3).sort((a, b) => b[1].hits / b[1].tries - a[1].hits / a[1].tries);
  $('deepBox').innerHTML = !d.games ? '<p class="hint">Diese Auswertungen sammeln jede Aufnahme. Sie starten mit dem ersten Spiel nach dem Update; ältere Spiele zählen weiter in Average, Rekorden und Verlauf.</p>' : `
    <div class="kpis">
      <div class="kpi"><b>${fmt(d.scoringAvg, 1)}</b><span>Scoring-Ø (Rest über 170)</span></div>
      <div class="kpi"><b>${d.legs ? fmt(d.dartsPerLeg, 1) : '–'}</b><span>Darts pro gewonnenem Leg</span></div>
      <div class="kpi"><b>${d.dist.v ? Math.round(((d.dist.s100 + d.dist.s140 + d.dist.s180) / d.dist.v) * 100) + ' %' : '–'}</b><span>Aufnahmen mit 100+</span></div>
      <div class="kpi"><b>${d.games}</b><span>Spiele ausgewertet</span></div>
    </div>
    <div class="dashgrid">
      <article class="card"><h3>Checkout-Quote nach Rest</h3>${[['2–40', d.co[0]], ['41–100', d.co[1]], ['101–170', d.co[2]]].map(([l, x]) => `<div class="qrow"><span>${l}</span>${bar(x.hits, x.tries)}<em>${pct(x.hits, x.tries)}</em><small>${x.hits}/${x.tries}</small></div>`).join('')}
        <h3>Aufnahmen</h3>${[['60–99', d.dist.s60], ['100–139', d.dist.s100], ['140–179', d.dist.s140], ['180', d.dist.s180]].map(([l, n]) => `<div class="qrow"><span>${l}</span>${bar(n, d.dist.v)}<em>${n}</em><small>${pct(n, d.dist.v)}</small></div>`).join('')}</article>
      <article class="card"><h3>Quote pro Doppel</h3>${dbl.length ? dbl.map(([k, x]) => `<div class="qrow"><span>${k}</span>${bar(x.hits, x.tries)}<em>${pct(x.hits, x.tries)}</em><small>${x.hits}/${x.tries}</small></div>`).join('') : '<p class="hint">Braucht Eingabe Dart für Dart („Einzeldarts“) und mindestens 3 Würfe auf ein Doppel.</p>'}</article>
    </div>`;
  const pr = partyResults().filter((r) => r.players.some((p) => p.pid === pid));
  if (pr.length) {
    const rows = Object.keys(PARTY).map((m) => { const g = pr.filter((r) => r.mode === m); if (!g.length) return ''; const me = g.map((r) => r.players.find((p) => p.pid === pid)); const wins = me.filter((p) => p.won).length;
      const mp = me.filter((p) => p.mpr).map((p) => p.mpr); return `<div class="qrow"><span>${PARTY[m].name}</span><i class="qbar"><b style="width:${Math.round((wins / g.length) * 100)}%"></b></i><em>${wins}/${g.length}</em><small>${mp.length ? 'MPR ' + fmt(mp.reduce((a, b) => a + b, 0) / mp.length, 2) : 'Siege'}</small></div>`; }).join('');
    $('deepBox').insertAdjacentHTML('beforeend', `<article class="card"><h3>Cricket und Party-Spiele</h3>${rows}</article>`);
  }
  const others = players().filter((p) => p.id !== pid);
  const sel = $('h2hOpp'), keep = sel.value;
  sel.innerHTML = others.map((p) => `<option value="${p.id}" ${p.id === keep ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const o = sel.value;
  if (!o) { $('h2hBox').innerHTML = '<p class="hint">Lege einen zweiten Spieler an, dann siehst du hier eure direkte Bilanz.</p>'; return; }
  const h = headToHead(history(), pid, o), me = player(pid), op = player(o);
  $('h2hBox').innerHTML = h.n ? `<div class="h2h"><div><i class="av" style="background:${me.color}">${esc(me.name[0])}</i><b>${esc(me.name)}</b><em>Ø ${fmt(h.avgA, 2)}</em></div><strong>${h.wa} : ${h.wb}</strong><div><i class="av" style="background:${op.color}">${esc(op.name[0])}</i><b>${esc(op.name)}</b><em>Ø ${fmt(h.avgB, 2)}</em></div></div><p class="hint center">${h.n} gemeinsame Spiele</p>` : '<p class="hint">Noch kein gemeinsames Spiel.</p>';
}
$('deepRange').onchange = renderDeep;
$('h2hOpp').onchange = renderDeep;
$('dashPlayer').onchange = (e) => { store.set('dashPid', e.target.value); renderDashboard(); };
$('dNew').onclick = () => show('setupScr');
// open the setup with opponent / game already chosen
function setupFor(q) {
  restoreSetup();
  const me = (slots || []).find((x) => x.type === 'profile' && player(x.pid)) || defaultSlot();
  if (q === 'bot') slots = [me, { type: 'bot', level: botLevel }];
  if (q === 'online') slots = [me, { type: 'online' }];
  if (q === 'friends') {
    const mates = (slots || []).filter((x) => x !== me && (x.type === 'guest' || (x.type === 'profile' && player(x.pid) && x.pid !== me.pid)));
    const other = players().find((x) => x.id !== me.pid);
    slots = [me, ...(mates.length ? mates : [other ? { type: 'profile', pid: other.id } : { type: 'guest', name: 'Gast' }])];
  }
  if (q === 'party') { if (gmode() === 'x01') setRadio('game', 'cricket'); } else if (gmode() !== 'x01') setRadio('game', '501');
  show('setupScr');
}
$('quickStart').onclick = (e) => { const b = e.target.closest('[data-q]'); if (b) setupFor(b.dataset.q); };
$('dOnline').onclick = () => setupFor('online');
$('dTv').onclick = () => openTvDialog();
$('tvBtn').onclick = () => openTvDialog();
// =====================================================================
// SETUP
// =====================================================================
let botLevel = store.get('botLevel', 3);
let slots = store.get('slots', null);
function defaultSlot() { const pid = store.get('dashPid', '') || players()[0]?.id; return pid && player(pid) ? { type: 'profile', pid } : { type: 'guest', name: 'Spieler 1' }; }
function slotName(s, i) { if (s.type === 'online') return 'Online-Gegner'; return s.type === 'profile' ? player(s.pid)?.name || 'Gelöscht' : s.type === 'bot' ? `KI ${levelById(s.level).name}` : s.name || `Spieler ${i + 1}`; }
let starterSel = 0;
const av = (p) => `<i class="av" style="background:${p.color}">${esc(p.name[0] || '?')}</i>`;
const setRadio = (name, v) => { const el = document.querySelector(`input[name=${name}][value="${v}"]`); if (el) el.checked = true; };
const radio = (name) => document.querySelector(`input[name=${name}]:checked`).value;
const human = (x) => x.type === 'profile' || x.type === 'guest';
// game choice: "501", "301", "701", "custom" are X01, everything else is a party mode
const gmode = () => (PARTY[radio('game')] ? radio('game') : 'x01');
const startValue = () => (radio('game') === 'custom' ? Math.max(21, Math.min(9999, parseInt($('customStart').value) || 501)) : +radio('game'));
let restored = false;
function restoreSetup() { // last used rules
  if (restored) return; restored = true;
  const c = store.get('cfg', null), g = store.get('gmode', 'x01');
  if (c) {
    const known = [301, 501, 701].includes(c.start);
    setRadio('game', known ? c.start : 'custom'); if (!known) $('customStart').value = c.start;
    setRadio('out', c.out); setRadio('in', c.in); $('legs').value = c.legs; $('sets').value = c.sets;
  }
  if (PARTY[g]) setRadio('game', g);
}
function renderSetup() {
  restoreSetup();
  const ps = players();
  slots = (slots || []).filter((x) => x.type !== 'profile' || player(x.pid));
  if (!slots.some(human)) slots.unshift(defaultSlot());
  slots = [...slots.filter(human), ...slots.filter((x) => !human(x))].slice(0, 4);
  const nr = (i) => (slots.length > 1 && i >= 0 ? `<em>${i + 1}</em>` : '');
  const tile = (key, i, face, name, sub = '', cls = '') => `<button type="button" class="tile ${i >= 0 ? 'on' : ''} ${cls}" data-w="${key}" aria-pressed="${i >= 0}">${nr(i)}${face}<b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
  const find = (f) => slots.findIndex(f), bot = slots.find((x) => x.type === 'bot');
  $('whoTiles').innerHTML = ps.map((p) => tile('p:' + p.id, find((x) => x.pid === p.id), av(p), p.name)).join('') +
    slots.map((x, i) => (x.type === 'guest' ? tile('x:' + i, i, '<i class="av ghost">G</i>', slotName(x, i)) : '')).join('') +
    tile('bot', find((x) => x.type === 'bot'), `<i class="av botav">${icon('bot')}</i>`, 'KI', bot ? levelById(bot.level).name : 'Computer') +
    tile('online', find((x) => x.type === 'online'), `<i class="av onav">${icon('globe')}</i>`, 'Online', 'per Link') +
    tile('g', -1, '<i class="av ghost">+</i>', 'Gast', '', 'add') + tile('new', -1, '<i class="av ghost">+</i>', 'Neuer Spieler', '', 'add');
  $('botPick').classList.toggle('hidden', !bot);
  $('botChips').innerHTML = LEVELS.map((l) => `<button type="button" class="chip ${bot && bot.level === l.id ? 'on' : ''}" data-lvl="${l.id}">${esc(l.name)} <small>Ø ${l.avg}</small></button>`).join('');
  if (starterSel >= slots.length) starterSel = 0;
  $('starterBox').classList.toggle('hidden', slots.length < 2);
  $('starterChips').innerHTML = slots.map((x, i) => `<button type="button" class="chip ${starterSel === i ? 'on' : ''}" data-st="${i}">${esc(slotName(x, i))}</button>`).join('') + `<button type="button" class="chip ${starterSel === -1 ? 'on' : ''}" data-st="-1">Zufall</button>`;
  const n = activeCams().length;
  $('autoRow').classList.toggle('hidden', !n); $('autoRowTxt').textContent = `${n} Kamera${n > 1 ? 's' : ''} bereit`;
  renderSummary();
}
function renderSummary() {
  const m = gmode(), party = m !== 'x01', legs = +$('legs').value || 1, sets = +$('sets').value || 0;
  $('setup').classList.toggle('party-mode', party);
  $('customStart').classList.toggle('hidden', radio('game') !== 'custom');
  $('gmodeDesc').textContent = party ? PARTY[m].desc : '';
  const out = { double: 'Double Out', single: 'Single Out', master: 'Master Out' }[radio('out')];
  const who = starterSel === -1 ? 'Zufall beginnt' : `${slotName(slots[starterSel], starterSel)} beginnt`;
  $('rulesTxt').textContent = [...(party ? [] : [out, ...(radio('in') === 'double' ? ['Double In'] : []), ...(sets ? [`${sets} Sets`] : [])]), ...(slots.length > 1 ? [who] : [])].join(' · ');
  $('setupSummary').innerHTML = `<b>${party ? esc(PARTY[m].name) : `${startValue()} · First to ${sets ? `${sets} Set${sets > 1 ? 's' : ''}` : legs}`}</b><span>${esc(slotLine(slots))}</span>`;
  $('setupGo').textContent = slots.some((x) => x.type === 'online') ? 'Gegner einladen' : 'Spiel starten';
}
// one list for everybody: tap to join, tap again to leave; the order of taps is the order of play
$('whoTiles').addEventListener('click', (e) => {
  const b = e.target.closest('[data-w]'); if (!b) return;
  const w = b.dataset.w, full = () => slots.length >= 4 && (toast('Maximal 4 Spieler'), true);
  const drop = (i) => { if (human(slots[i]) && slots.filter(human).length === 1) return toast('Mindestens ein Spieler muss dabei sein'); slots.splice(i, 1); };
  const add = (x) => { slots = slots.filter((o) => o.type !== 'online'); if (!full()) slots.push(x); };
  if (w === 'new') {
    if (slots.length >= 4) return full();
    return askName((p) => { const x = { type: 'profile', pid: p.id }; if (slots.length === 1 && slots[0].type === 'guest') slots = [x]; else add(x); renderSetup(); });
  }
  if (w === 'online') slots = slots.some((x) => x.type === 'online') ? [slots[0]] : [slots[0], { type: 'online' }];
  else if (w === 'g') { const n = slots.filter((x) => x.type === 'guest').length; add({ type: 'guest', name: n ? `Gast ${n + 1}` : 'Gast' }); }
  else if (w === 'bot') { const i = slots.findIndex((x) => x.type === 'bot'); if (i >= 0) drop(i); else add({ type: 'bot', level: botLevel }); }
  else if (w[0] === 'x') drop(+w.slice(2));
  else { const pid = w.slice(2), i = slots.findIndex((x) => x.pid === pid); if (i >= 0) drop(i); else add({ type: 'profile', pid }); }
  renderSetup();
});
$('botChips').onclick = (e) => {
  const b = e.target.closest('[data-lvl]'); if (!b) return;
  botLevel = +b.dataset.lvl; store.set('botLevel', botLevel);
  const bot = slots.find((o) => o.type === 'bot'); if (bot) bot.level = botLevel;
  renderSetup();
};
$('starterChips').onclick = (e) => { const b = e.target.closest('[data-st]'); if (!b) return; starterSel = +b.dataset.st; renderSetup(); };
$('setup').addEventListener('input', renderSummary);
$('setup').addEventListener('click', (e) => {
  const b = e.target.closest('[data-step]'); if (!b) return;
  const [id, d] = b.dataset.step.split(':'), el = $(id);
  el.value = Math.max(+el.min, Math.min(+el.max, (parseInt(el.value) || 0) + +d)); renderSummary();
});
function askName(cb) {
  modal(`<h2>Neuer Spieler</h2><input id="anName" maxlength="18" placeholder="Name" aria-label="Name"><p class="hint" id="anErr"></p><div class="actions"><button class="ghost" id="anNo">Abbrechen</button><button class="primary" id="anOk">Anlegen</button></div>`, () => {
    $('anName').focus();
    const ok = () => { try { const p = createPlayer($('anName').value); closeModal(); toast(`${p.name} angelegt`); cb?.(p); } catch (e) { $('anErr').textContent = e.message; } };
    $('anOk').onclick = ok; $('anNo').onclick = closeModal;
    $('anName').onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  });
}
$('setup').addEventListener('change', (e) => { if (e.target.name === 'game') store.set('gmode', gmode()); renderSummary(); });
$('setup').addEventListener('submit', (e) => {
  e.preventDefault();
  const cfg = {
    start: startValue(), out: radio('out'), in: radio('in'),
    legs: Math.max(1, parseInt($('legs').value) || 1), sets: Math.max(0, parseInt($('sets').value) || 0), starter: starterSel,
  };
  if (gmode() !== 'x01') {
    if (slots.some((x) => x.type === 'online')) return toast('Online geht bisher nur mit X01');
    if (gmode() === 'killer' && slots.length < 2) return toast('Killer braucht mindestens 2 Spieler');
    const sl = slots.filter((s) => s.type !== 'profile' || player(s.pid));
    store.set('slots', sl);
    return startParty(gmode(), sl.map((s, i) => ({ name: slotName(s, i), pid: s.type === 'profile' ? s.pid : null, bot: s.type === 'bot' ? s.level : null })), starterSel);
  }
  // connected cameras count by themselves; without a camera the autoscore tab would be a dead end
  if (activeCams().length && $('optAuto').checked) mode = 'auto'; else if (mode === 'auto') mode = 'total';
  if (slots.some((x) => x.type === 'online')) return startOnlineHost(cfg, slots[0]);
  startMatch(cfg, slots);
});
function startMatch(cfg, sl) {
  if (match && !st.over) saveStats(false); // an unfinished game still counts in the statistics
  sl = sl.filter((s) => s.type !== 'profile' || player(s.pid));
  if (!sl.length) sl = [{ type: 'guest', name: 'Spieler 1' }];
  slots = sl.map((s) => ({ ...s })); store.set('slots', slots); store.set('cfg', cfg); store.set('setup2', { cfg, slots });
  const first = sl.find((s) => s.type === 'profile'); if (first) store.set('dashPid', first.pid);
  let starter = cfg.starter ?? 0;
  if (starter < 0 || starter >= sl.length) starter = Math.floor(Math.random() * sl.length);
  match = newMatch({
    start: cfg.start, out: cfg.out, in: cfg.in, legs: cfg.legs, sets: cfg.sets, firstStarter: starter,
    players: sl.map((s, i) => ({ name: slotName(s, i), pid: s.type === 'profile' ? s.pid : null, bot: s.type === 'bot' ? s.level : null })),
  });
  turn = []; typed = '';
  saveMatch();
  setMode(mode);
  show('game');
  say(`${cfg.start}. Game on. ${match.settings.players[starter].name} beginnt.`);
  maybeBot();
}
// save stats of a match to the accounts (once)
function saveStats(finished) {
  if (!match || match.saved || !match.legs.some((l) => l.visits.length)) return;
  st = replay(match);
  const rows = recordsFromMatch(match, st, finished);
  const mine = rows.filter((r) => r.pid);
  if (mine.length) { addHistory(mine); requestPersist(); }
  try { saveVisits(match); } catch (e) { console.warn('Aufnahmen nicht gespeichert', e); }
  match.saved = true; saveMatch();
}

// =====================================================================
// PLAYERS
// =====================================================================
let openPid = null;
function renderPlayers() {
  renderBackupBox();
  const ps = players();
  $('plist').innerHTML = ps.length ? ps.map((p) => { const s = summary(p.id); return `<button class="pcardbtn ${p.id === openPid ? 'on' : ''}" data-pid="${p.id}"><i class="av" style="background:${p.color}">${esc(p.name[0] || '?')}</i><b>${esc(p.name)}</b><span>${s.played ? `Ø ${fmt(s.avg, 2)} · ${s.played} Spiele` : 'noch keine Spiele'}</span></button>`; }).join('') : '';
  $('plist').insertAdjacentHTML('beforeend', `<button class="pcardbtn add" data-pid=""><i class="av ghost">+</i><b>Neuer Spieler</b><span>nur ein Name nötig</span></button>`);
  const p = openPid && player(openPid);
  if (!p) { $('pdetail').innerHTML = ''; return; }
  const s = summary(p.id), hm = heatmapSVG(s.hits, s.pts);
  const tr = trainings().filter((t) => t.pid === p.id);
  const bestT = (m, better) => { const r = tr.filter((t) => t.mode === m); return r.length ? r.reduce((a, b) => (better(b.score, a.score) ? b : a)).score : null; };
  const atc = bestT('atc', (a, b) => a < b), bobs = bestT('bobs', (a, b) => a > b), co = bestT('co', (a, b) => a > b);
  $('pdetail').innerHTML = `<div class="pdhead"><i class="av big" style="background:${p.color}">${esc(p.name[0])}</i><h2>${esc(p.name)} ${(() => { const j = bestOf(trainings().filter((t) => t.pid === p.id), 'jdc'); return j ? beltHtml(j.score) : ''; })()}</h2>
    <label class="favsel">Lieblingsdoppel <select id="pdFav">${[['', 'automatisch'], ...[20, 16, 8, 18, 12, 10, 4, 6, 14, 2, 3, 5, 7, 9, 11, 13, 15, 17, 19, 1].map((n) => [n, 'D' + n]), [25, 'Bull']].map(([v, t]) => `<option value="${v}" ${String(p.fav || '') === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <button class="ghost" id="pdRename">Umbenennen</button><button class="danger" id="pdDel">Löschen</button></div>
    <div class="kpis">${kpiHtml(s)}</div>
    <div class="dashgrid">
      <article class="card"><h3>Heatmap</h3>${hm.total ? hm.svg + `<p class="hint center">${hm.total} Einzeldarts${hm.miss ? ` · ${hm.miss} daneben` : ''}${s.pts.length ? ' · weiße Punkte = genau getippte Treffer' : ''}</p>` : '<p class="hint">Die Heatmap braucht Dart-für-Dart-Eingaben („Einzeldarts“, Board antippen oder Autoscore).</p>'}
        ${hm.total ? `<div class="tophits">${Object.entries(s.hits).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([l, c]) => `<span>${l} <b>${Math.round((c / hm.total) * 100)}%</b></span>`).join('')}</div>` : ''}</article>
      <article class="card"><h3>Average-Verlauf</h3><div class="trend" id="pdTrend"></div>
        <h3>Training-Bestwerte</h3><div class="recs"><div><span>Around the Clock</span><b>${atc ?? '–'}</b><small>Darts</small></div><div><span>Bob's 27</span><b>${bobs ?? '–'}</b><small>Punkte</small></div><div><span>Checkout-Training</span><b>${co != null ? co + ' %' : '–'}</b><small>Quote</small></div></div></article>
    </div>
    <article class="card"><h3>Alle Spiele</h3>${recentHtml(history().filter((r) => r.pid === p.id).reverse())}</article>`;
  trendSVG($('pdTrend'), s.trend);
  $('pdFav').onchange = (e) => { setPlayerFav(p.id, e.target.value); toast('Checkout-Wege nutzen jetzt ' + (e.target.value ? e.target.selectedOptions[0].text : 'die Standard-Doppel')); };
  $('pdRename').onclick = () => modal(`<h2>Umbenennen</h2><input id="rnName" maxlength="18" value="${esc(p.name)}"><div class="actions"><button class="ghost" id="rnNo">Abbrechen</button><button class="primary" id="rnOk">Speichern</button></div>`, () => {
    $('rnNo').onclick = closeModal; $('rnOk').onclick = () => { renamePlayer(p.id, $('rnName').value); closeModal(); renderPlayers(); };
  });
  $('pdDel').onclick = () => modal(`<h2>${esc(p.name)} löschen?</h2><p>Der Spieler kommt in den Papierkorb (unten auf dieser Seite). Seine Spiele und Trainings bleiben gespeichert und du kannst ihn jederzeit wiederherstellen.</p><div class="actions"><button class="ghost" id="dlNo">Abbrechen</button><button class="danger" id="dlOk">In den Papierkorb</button></div>`, () => {
    $('dlNo').onclick = closeModal; $('dlOk').onclick = () => { deletePlayer(p.id); openPid = null; closeModal(); renderPlayers(); toast('In den Papierkorb gelegt'); };
  });
}
$('plist').onclick = (e) => { const b = e.target.closest('[data-pid]'); if (!b) return; if (!b.dataset.pid) return askName((p) => { openPid = p.id; renderPlayers(); }); openPid = openPid === b.dataset.pid ? null : b.dataset.pid; renderPlayers(); if (openPid) $('pdetail').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
initSafety({ $, esc, toast, modal, closeModal, refresh: () => { if (screen === 'players') renderPlayers(); else if (screen === 'home') renderDashboard(); } });

// =====================================================================
// TRAINING
// =====================================================================
initPartyUI({ $, esc, store, say, keepAwake, modal, closeModal, toast, show: (n) => show(n), screen: () => screen });
initTrainUI({ $, esc, fmtDate, store, say, keepAwake, modal, closeModal, toast,
  startBotMatch: (level, pid) => startMatch({ start: 501, out: 'double', in: 'straight', legs: 3, sets: 0, starter: 0 }, [pid && player(pid) ? { type: 'profile', pid } : { type: 'guest', name: 'Spieler 1' }, { type: 'bot', level }]) });

// =====================================================================
// GAME
// =====================================================================
let match = store.get('match', null);
let st = match ? replay(match) : null;
let turn = []; // current visit darts: {throw, pos?, obs?, corrected?, source}
let typed = '';
let mode = store.get('mode', 'total');
let mult = 1;
let botBusy = false;
function saveMatch() { store.set('match', match); }

const curPlayer = () => st.players[st.current];
// input is locked while a bot or the online opponent is throwing
const isBotTurn = () => !!(match && !st.over && (curPlayer().bot || curPlayer().remote));
const isRealBot = () => !!(match && !st.over && curPlayer().bot);
const isRemoteTurn = () => !!(match && !st.over && curPlayer().remote);
let remoteTurn = [];
function turnVisit() { return turn.length ? visitFromDarts(st, turn.map((d) => d.throw)) : null; }

function render() {
  if (!match) return;
  st = replay(match);
  const S = st.settings, tv = turnVisit();
  $('scoreboard').className = 'score n' + st.players.length;
  $('scoreboard').innerHTML = st.players.map((p, i) => {
    const active = i === st.current && !st.over;
    let rest = p.rest, dartsLeft = 3;
    if (active && tv) { rest = tv.bust ? p.rest : p.rest - tv.total; dartsLeft = 3 - turn.length; }
    const fav = S.players[i].pid ? player(S.players[i].pid)?.fav || 0 : 0;
    const routes = rest <= 180 && dartsLeft > 0 ? checkouts(rest, dartsLeft, S.out, 2, fav) : [];
    let routeHtml;
    if (!p.opened && S.in === 'double') routeHtml = '<span class="none">Double zum Starten</span>';
    else if (routes.length) routeHtml = routes[0].darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('');
    else routeHtml = rest <= 170 && rest > 1 ? `<span class="none">Kein Finish mit ${dartsLeft} Dart${dartsLeft > 1 ? 's' : ''}</span>` : '<span class="none">&nbsp;</span>';
    const alt = routes[1] ? `<div class="route alt">${routes[1].darts.map((d) => `<span>${label(d)}</span>`).join('')}</div>` : '';
    const lv = p.lastVisit;
    const last = lv ? (lv.bust ? 'Bust' : lv.total) : '–';
    const tag = p.bot ? `<small>Ø ${levelById(p.bot).avg}</small>` : p.remote ? '<small class="onl">● Online</small>' : S.players[i].pid ? '' : '<small>Gast</small>';
    const col = S.players[i].pid ? player(S.players[i].pid)?.color : null;
    return `<article class="pl ${active ? 'active' : ''}" data-i="${i}">
      <div class="head"><div class="name">${col ? `<i class="av" style="background:${col}">${esc(p.name[0])}</i>` : ''}${esc(p.name)}${tag}</div>
        <div class="tally">${S.sets ? `<span class="pill">${p.sets}<small>Sets</small></span>` : ''}<span class="pill">${p.legs}<small>Legs</small></span></div></div>
      <div class="rest">${rest}</div>
      <div class="route">${routeHtml}</div>${active ? alt : ''}
      <div class="stats"><div class="leg"><b>${fmt(legAvg(p.stats))}</b>Leg Ø</div>${S.sets ? `<div><b>${fmt(setAvg(p.stats))}</b>Set Ø</div>` : ''}<div><b>${fmt(avg(p.stats))}</b>Match Ø</div><div><b>${p.stats.legDarts}</b>Darts</div><div><b>${last}</b>Letzte</div></div>
      ${active && botBusy ? '<div class="botthink">KI wirft …</div>' : ''}
    </article>`;
  }).join('');
  $('gameInfo').textContent = `${S.start} · ${S.out === 'double' ? 'Double Out' : S.out === 'master' ? 'Master Out' : 'Single Out'} · Leg ${st.legIdx + 1} · ${S.sets ? `First to ${S.sets} Sets` : `First to ${S.legs}`}`;
  renderSlots(tv);
  renderTyped();
  $('undoBtn').disabled = botBusy || (!turn.length && !match.legs.some((l) => l.visits.length));
  document.querySelectorAll('.inputs .pane button').forEach((b) => (b.disabled = isBotTurn()));
  renderAutoStatus();
  afterRender();
}
function renderSlots(tv) {
  let h = '';
  const list = isRemoteTurn() ? remoteTurn.map((t) => ({ throw: t })) : turn;
  if (isRemoteTurn() && list.length) tv = visitFromDarts(st, remoteTurn);
  for (let i = 0; i < 3; i++) {
    const d = list[i];
    if (d?.alts) h += `<div class="slot f unsure" data-i="${i}"><span>Unsicher</span><div>${d.alts.map((t, k) => `<button data-alt="${k}" data-i="${i}">${label(t)}</button>`).join('')}</div></div>`;
    else if (d) h += `<button class="slot f ${d.source === 'cam' ? 'cam' : ''} ${d.corrected ? 'fixed' : ''}" data-i="${i}">${label(d.throw)}</button>`;
    else h += `<div class="slot"></div>`;
  }
  if (tv) h += `<div class="slot total">${tv.bust ? 'BUST' : tv.total}</div>`;
  $('slots').innerHTML = h;
}
$('slots').onclick = async (e) => {
  const alt = e.target.closest('[data-alt]');
  if (alt && !isBotTurn()) { const d = turn[+alt.dataset.i]; if (d) { pickAlt(d, +alt.dataset.alt); afterDart(); } return; }
  const b = e.target.closest('.slot.f'); if (!b || isBotTurn()) return;
  const i = +b.dataset.i, d = turn[i];
  const r = await openPicker({ pos: d.pos, title: `Dart ${i + 1} korrigieren`, allowDelete: true });
  if (!r) return;
  if (r.action === 'delete') { if (d.obs) learner.phantom(d.obs.map((o) => o.cam)); turn.splice(i, 1); }
  else if (r.action === 'miss') { d.throw = { ...MISS }; d.noLearn = true; d.corrected = true; }
  else { d.throw = r.throw; d.pos = r.pos; d.corrected = true; }
  delete d.alts;
  syncSensitivity();
  afterDart();
};

// ----- input mode tabs -----
function setMode(m) {
  mode = m; store.set('mode', m);
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.mode === m));
  ['total', 'darts', 'auto'].forEach((x) => $('pane-' + x).classList.toggle('hidden', x !== m));
  if (m === 'total' && turn.length && !isBotTurn()) { turn = []; }
  if (m === 'auto') { ensureDetecting(); }
  render();
}
document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => setMode(t.dataset.mode)));

// ----- total keypad -----
const QUICK = [26, 41, 45, 60, 81, 85, 95, 100, 140, 180];
$('keypad').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('') + `<button data-k="bk" class="bk">⌫</button><button data-k="0">0</button><button data-k="ok" class="ok">OK</button>`;
$('quick').innerHTML = QUICK.map((n) => `<button data-q="${n}" class="${n === 180 ? 'gold' : n >= 100 ? 'ton' : ''}">${n}</button>`).join('') + `<button class="co hidden" data-q="rest"></button>`;
$('keypad').onclick = (e) => { const b = e.target.closest('button'); if (b) key(b.dataset.k); };
$('quick').onclick = (e) => {
  const b = e.target.closest('button'); if (!b || isBotTurn()) return;
  submitTotal(b.dataset.q === 'rest' ? curPlayer().rest : +b.dataset.q);
};
function key(k) {
  if (isBotTurn() || !match || st.over) return;
  if (k === 'bk') typed = typed.slice(0, -1);
  else if (k === 'ok') return submitTotal(parseInt(typed || '0', 10));
  else if (typed.length < 3) typed = (typed + k).replace(/^0+(?=\d)/, '');
  renderTyped();
}
function renderTyped(err) {
  $('typed').textContent = typed || '0';
  document.querySelector('#keypad .ok').textContent = typed ? 'OK' : 'No Score';
  const co = document.querySelector('#quick .co'), rest = match && !st.over ? curPlayer().rest : 0;
  const can = rest > 0 && !isBotTurn() && minDarts(rest, st.settings.out) > 0;
  co.classList.toggle('hidden', !can); if (can) co.textContent = `${rest} gecheckt`;
  const d = $('typed').parentElement;
  d.classList.toggle('err', !!err);
  $('typedHint').textContent = err || (match && !st.over ? `${curPlayer().name} wirft · Rest ${curPlayer().rest}` : '');
}
async function submitTotal(total) {
  if (!match || st.over || isBotTurn()) return;
  let v = visitFromTotal(st, total);
  if (v.error) { renderTyped(v.error); return; }
  if (v.finish && v.minDarts < 3 && opts.askDarts !== false) {
    const n = await askDarts(v.minDarts);
    if (!n) return;
    v = visitFromTotal(st, total, n);
  }
  typed = '';
  commitVisit(v);
}
function askDarts(min) {
  return new Promise((res) => {
    const opts2 = [1, 2, 3].filter((n) => n >= min);
    modal(`<h2>Check-out!</h2><p>Mit wie vielen Darts gecheckt?</p><div class="choice">${opts2.map((n) => `<button class="primary" data-n="${n}">${n}</button>`).join('')}</div><div class="actions"><button class="ghost" data-n="0">Abbrechen</button></div>`, (el) => {
      el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; closeModal(); res(+b.dataset.n); };
    });
  });
}

// ----- per-dart input: 20 numbers + 25, Double/Triple toggles, Miss, Back -----
function renderNums() {
  const nums = [...Array(20)].map((_, i) => i + 1);
  const mc = mult === 3 ? 'mt' : mult === 2 ? 'md' : '';
  $('nums').innerHTML = nums.map((n) => `<button data-n="${n}">${mult === 3 ? 'T' : mult === 2 ? 'D' : ''}${n}</button>`).join('') +
    `<button data-n="25" class="${mult >= 2 ? 'bull' : 'sbull'}">${mult >= 2 ? 'Bull' : '25'}</button>`;
  $('nums').className = 'nums ' + mc;
  document.querySelectorAll('#mult button').forEach((x) => x.classList.toggle('on', +x.dataset.m === mult));
}
$('mult').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  mult = mult === +b.dataset.m ? 1 : +b.dataset.m; renderNums();
};
function addDart(t) {
  if (isBotTurn() || !match || st.over || turn.length >= 3) return;
  if (mult !== 1) { mult = 1; renderNums(); }
  turn.push({ throw: t, source: 'manual' });
  afterDart();
}
$('nums').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const n = +b.dataset.n;
  addDart(n === 25 ? { m: Math.min(mult, 2), n: 25 } : { m: mult, n });
};
$('dMiss').onclick = () => addDart({ ...MISS });
$('dBack').onclick = () => {
  if (botBusy) return;
  if (mult !== 1) { mult = 1; renderNums(); return; }
  if (turn.length) { turn.pop(); return render(); }
  $('undoBtn').click();
};
$('quitBtn').onclick = () => {
  if (!match) return;
  modal(`<h2>Spiel abbrechen?</h2><p>Das Spiel wird beendet. Die bisherigen Würfe zählen trotzdem in die Statistik der Spieler-Accounts.</p><div class="actions"><button class="ghost" id="qNo">Weiterspielen</button><button class="danger" id="qYes">Abbrechen</button></div>`, () => {
    $('qNo').onclick = closeModal;
    $('qYes').onclick = () => { if (match.online) netSend({ t: 'quit' }); saveStats(false); closeModal(); match = null; turn = []; store.del('match'); show('home'); };
  });
};
// Called after a dart was added/changed. Auto-commits in manual mode.
function afterDart() {
  render();
  const v = turnVisit();
  if (!v) return;
  if (mode === 'darts' && (v.bust || v.finish || turn.length >= 3)) {
    setTimeout(() => { if (mode === 'darts' && turn.length && !isBotTurn()) commitTurn(); }, 450);
  }
}
function commitTurn() {
  if (!turn.length) return;
  const throws = turn.map((d) => d.throw);
  const pos = turn.map((d) => (d.pos && d.source !== 'bot' ? { x: Math.round(d.pos.x), y: Math.round(d.pos.y) } : null));
  let v = visitFromDarts(st, throws);
  if (!v.bust && !v.finish) { while (throws.length < 3) throws.push({ ...MISS }); v = visitFromDarts(st, throws); }
  if (pos.some(Boolean)) v.pos = pos;
  // training data from camera darts
  if (turn.some((d) => d.obs)) for (const c of Object.values(cams)) if (c.det.dirPrior) learner.cam(c.id).dir = { ...c.det.dirPrior };
  for (const d of turn) if (d.obs?.length && !d.noLearn && d.pos) learner.learn(d.obs, d.pos, !!d.corrected);
  if (learn.collect && activeCams().length) saveLearn(turn, 'match');
  turn = [];
  commitVisit(v);
}
function commitVisit(v, fromRemote) {
  const name = curPlayer().name;
  if (match.online && !fromRemote) netSend({ t: 'visit', v });
  remoteTurn = []; lastTurnSent = '';
  st = addVisit(match, v);
  saveMatch();
  lastCommit = Date.now();
  if (v.bust) say('Überworfen'); else if (v.total === 180) say('Hundertachtzig!'); else if (!v.finish) say(String(v.total));
  const card = document.querySelector(`.pl[data-i="${v.p}"]`);
  render();
  visitFx(v, document.querySelector(`.pl[data-i="${v.p}"]`) || card);
  if (v.finish) {
    if (st.over) { say(`Game shot and the match. ${name}`); setTimeout(showWinner, 600); return; }
    say(`Game shot. Leg für ${name}`); toast(`Leg für ${name} – ${v.total} gecheckt!`);
  } else {
    const p = curPlayer();
    if (p.rest <= 170 && minDarts(p.rest, st.settings.out) && !p.bot) setTimeout(() => say(`${p.name}, du brauchst ${p.rest}`), 900);
  }
  resetCams();
  maybeBot();
}
$('undoBtn').onclick = () => {
  if (botBusy) return;
  if (turn.length) { turn.pop(); return render(); }
  const v = undo(match);
  if (v) { saveMatch(); toast(`Rückgängig: ${v.bust ? 'Bust' : v.total} von ${st.players[v.p].name}`); if (match.online) netSend({ t: 'undo' }); }
  render();
  if (isRealBot()) { // don't let the bot immediately rethrow over an undo; undo its visit too
    const v2 = undo(match); if (v2) saveMatch(); render();
    maybeBot();
  }
};
document.addEventListener('keydown', (e) => {
  if (screen !== 'game' || !$('modal').classList.contains('hidden') || e.target.matches('input,select,textarea')) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); return $('undoBtn').click(); }
  if (mode !== 'total') return;
  if (/^\d$/.test(e.key)) key(e.key);
  else if (e.key === 'Backspace') key('bk');
  else if (e.key === 'Enter') key('ok');
});

// ----- bot -----
async function maybeBot() {
  if (!isRealBot() || botBusy) return;
  const m = match;
  botBusy = true; turn = []; render();
  await sleep(900);
  try {
    if (match !== m) return;
    const level = curPlayer().bot, out = st.settings.out;
    for (let i = 0; i < 3; i++) {
      if (match !== m) return;
      const v = turnVisit();
      const p = curPlayer();
      const rest = v ? p.rest - v.total : p.rest;
      const opened = p.opened || (v && v.opened);
      const d = botDart(rest, 3 - i, level, out, opened);
      turn.push({ throw: d.throw, pos: { x: d.x, y: d.y }, source: 'bot' });
      render();
      const nv = turnVisit();
      if (nv.bust || nv.finish) break;
      await sleep(750);
    }
    await sleep(700);
  } finally {
    botBusy = false;
    if (match && match !== m) setTimeout(maybeBot, 0);
  }
  if (match === m && turn.length) commitTurn();
}

// ----- stats & winner -----
function statsTable() {
  const P = st.players;
  const row = (lbl, f) => `<tr><td>${lbl}</td>${P.map((p) => `<td>${f(p.stats, p)}</td>`).join('')}</tr>`;
  return `<table class="stable"><thead><tr><th></th>${P.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>
    ${row('Match-Average', (s) => fmt(avg(s), 2))}
    ${row('Leg-Average (aktuell)', (s) => fmt(legAvg(s), 2))}
    ${match.settings.sets ? row('Set-Average (aktuell)', (s) => fmt(setAvg(s), 2)) : ''}
    ${row('First 9 Ø', (s) => fmt(avgF9(s), 2))}
    ${row('Darts gesamt', (s) => s.darts)}
    ${row('180er', (s) => s.s180)}
    ${row('140+', (s) => s.s140)}
    ${row('100+', (s) => s.s100)}
    ${row('60+', (s) => s.s60)}
    ${row('Höchste Aufnahme', (s) => s.high)}
    ${row('Höchstes Finish', (s) => s.highFinish || '–')}
    ${row('Checkouts', (s) => `${s.checkouts}/${s.coAttempts}${s.coAttempts ? ` (${Math.round((s.checkouts / s.coAttempts) * 100)}%)` : ''}`)}
    ${row('Bestes Leg', (s) => (s.bestLeg ? s.bestLeg + ' Darts' : '–'))}
    ${row('Überworfen', (s) => s.busts)}
  </tbody></table>`;
}
$('statsBtn').onclick = () => { if (!match) return; modal(`<h2>Statistik</h2>${statsTable()}<div class="actions"><button class="primary" id="mClose">Schließen</button></div>`, () => {
  $('mClose').onclick = closeModal;
}); };
$('sheetBtn').onclick = () => {
  if (!match) return;
  const S = match.settings, n = S.players.length;
  const legs = match.legs.map((leg, li) => {
    const rest = S.players.map(() => S.start), rows = [];
    let row = null;
    leg.visits.forEach((v) => {
      if (!row || row[v.p]) { row = Array(n).fill(null); rows.push(row); }
      if (!v.bust) rest[v.p] -= v.total;
      row[v.p] = { v, rest: rest[v.p] };
    });
    return `<h3>Leg ${li + 1}</h3><table class="stable sheet"><thead><tr><th>#</th>${S.players.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr><td>${(i + 1) * 3}</td>${r.map((c) => `<td>${c ? `<b class="${c.v.bust ? 'bust' : c.v.total >= 100 ? 'ton' : ''}">${c.v.bust ? 'Bust' : c.v.total}</b><small>${c.v.darts ? c.v.darts.map(label).join(' ') : ''}</small><span>${c.rest}</span>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }).reverse().join('');
  modal(`<h2>Spielverlauf</h2>${legs}<div class="actions"><button class="primary" id="shClose">Schließen</button></div>`, () => ($('shClose').onclick = closeModal));
};
// visual + haptic feedback for a visit (can be switched off in the game settings)
function visitFx(v, el) {
  if (!el) return;
  const cls = !opts.fx ? 'flash' : v.bust ? 'fx-bust' : v.finish ? 'fx-finish' : v.total === 180 ? 'fx-180' : v.total >= 100 ? 'fx-ton' : 'flash';
  el.classList.remove('flash', 'fx-bust', 'fx-finish', 'fx-180', 'fx-ton'); void el.offsetWidth; el.classList.add(cls);
  if (opts.fx && (v.total === 180 || (v.finish && v.total >= 100))) {
    const b = document.createElement('div'); b.className = 'fx-burst'; b.textContent = v.finish ? `${v.total} Checkout!` : '180!';
    el.appendChild(b); setTimeout(() => b.remove(), 1800);
  }
  if (opts.fx && navigator.vibrate) try { navigator.vibrate(v.bust ? [60, 60, 60] : v.total === 180 || v.finish ? [40, 40, 120] : 15); } catch {}
}
// how this match compares with the player's earlier games
function formLine(i) {
  const sp = match.settings.players[i], p = st.players[i];
  if (!sp.pid || !p.stats.darts) return '';
  const prev = history().filter((r) => r.pid === sp.pid && r.mid !== match.id && r.darts > 0);
  if (prev.length < 3) return '';
  const pd = prev.reduce((a, r) => a + r.darts, 0), pp = prev.reduce((a, r) => a + r.points, 0);
  const diff = avg(p.stats) - (pp / pd) * 3;
  return `<p class="form ${diff >= 0 ? 'up' : 'down'}">${esc(p.name)}: Ø ${fmt(avg(p.stats), 2)}, das sind ${fmt(Math.abs(diff), 1)} ${diff >= 0 ? 'über' : 'unter'} deinem Schnitt</p>`;
}
function showWinner() {
  saveStats(true);
  const w = st.players[st.winner];
  const score = st.settings.sets ? st.players.map((p) => p.sets).join(' : ') + ' Sets' : st.players.map((p) => p.legs).join(' : ') + ' Legs';
  const solo = st.players.length === 1;
  modal(`<div class="winner"><h2>${solo ? 'Geschafft!' : 'Spiel vorbei'}</h2><div class="big">${esc(w.name)}</div><p>${solo ? `${w.stats.darts} Darts · Average ${fmt(avg(w.stats), 2)}` : 'gewinnt ' + score}</p>${st.players.map((_, i) => formLine(i)).join('')}</div>${statsTable()}
    <div class="actions"><button class="ghost" id="wHome">Neues Spiel</button><button class="primary" id="wRematch">Revanche</button></div>`, () => {
    $('wHome').onclick = () => { closeModal(); show('home'); };
    $('wRematch').onclick = () => {
      closeModal();
      if (match.online?.role === 'guest') { netSend({ t: 'rematch' }); toast('Revanche angefragt …'); return; }
      if (match.online?.role === 'host') { onlineRematch(); return; }
      const s = match.settings;
      match = newMatch({ ...s, firstStarter: (s.firstStarter + 1) % s.players.length });
      turn = []; saveMatch(); show('game'); maybeBot();
    };
  });
}

// an unsure dart: the player picks which of the two fields it really is (the model learns from it)
function pickAlt(d, k) {
  const t = d.alts[k];
  if (k !== 0) d.pos = nearestInSegment(d.pos, t);
  d.throw = t; d.corrected = true; delete d.alts;
}
// ----- board picker (manual board input & autoscore correction) -----
function openPicker({ pos, title = 'Treffer', allowDelete = false } = {}) {
  return new Promise((res) => {
    let cur = pos ? { ...pos } : null;
    modal(`<h2>${esc(title)}</h2><div class="pick"><div>${boardSVG()}</div><div class="side">
      <div class="res" id="pkRes">${cur ? label(segmentAt(cur.x, cur.y)) : '–'}</div>
      <p class="hint">Tippe genau dort aufs Board, wo der Dart steckt.</p>
      <button class="primary" id="pkOk" ${cur ? '' : 'disabled'}>Übernehmen</button>
      <button class="ghost" id="pkMiss">Daneben (0)</button>
      ${allowDelete ? '<button class="danger" id="pkDel">Kein Dart (Fehlalarm)</button>' : ''}
      <button class="ghost" id="pkCancel">Abbrechen</button></div></div>`, (el) => {
      const svg = el.querySelector('svg'), marks = svg.querySelector('.marks');
      const draw = () => {
        marks.innerHTML = (pos ? `<circle cx="${pos.x}" cy="${-pos.y}" r="7" fill="none" stroke="#f2c14e" stroke-width="3" stroke-dasharray="4 3"/>` : '') +
          (cur ? `<circle cx="${cur.x}" cy="${-cur.y}" r="6" fill="#2bd4ff" stroke="#000" stroke-width="2"/>` : '');
      };
      draw();
      svg.addEventListener('pointerdown', (e) => {
        cur = svgPointToBoard(svg, e.clientX, e.clientY);
        $('pkRes').textContent = label(segmentAt(cur.x, cur.y)); $('pkOk').disabled = false; draw();
      });
      $('pkOk').onclick = () => { closeModal(); res({ action: 'set', pos: cur, throw: segmentAt(cur.x, cur.y) }); };
      $('pkMiss').onclick = () => { closeModal(); res({ action: 'miss' }); };
      if (allowDelete) $('pkDel').onclick = () => { closeModal(); res({ action: 'delete' }); };
      $('pkCancel').onclick = () => { closeModal(); res(null); };
    });
  });
}

// =====================================================================
// CAMERAS & AUTOSCORE
// =====================================================================
const cams = {
  remote: { id: 'remote', slot: 1, name: 'Handy 1', video: $('vRemote'), ov: $('ovRemote'), st: $('stRemote'), ang: $('angRemote'), ph: $('qrBox'), stream: null, det: new Detector(), hits: [] },
  remote2: { id: 'remote2', slot: 2, name: 'Handy 2', video: $('vRemote2'), ov: $('ovRemote2'), st: $('stRemote2'), ang: $('angRemote2'), ph: $('qrBox2'), stream: null, det: new Detector(), hits: [] },
  local: { id: 'local', name: 'Dieses Gerät', video: $('vLocal'), ov: $('ovLocal'), st: $('stLocal'), ang: $('angLocal'), ph: $('qrLocal'), stream: null, det: new Detector(), hits: [] },
};
const phones = [cams.remote, cams.remote2];
const camLog = []; // when phones connect and drop (goes into the diagnostic file)
// which cameras count (switch "benutzen" on each card); the tablet camera can be switched off when two phones film
const camUse = { local: true, remote: true, remote2: true, ...store.get('camUse', {}) };
for (const c of Object.values(cams)) c.use = camUse[c.id] !== false;
function syncUse() {
  for (const c of Object.values(cams)) {
    const box = document.querySelector(`[data-use="${c.id}"]`); if (box) box.checked = c.use;
    $('card' + c.id)?.classList.toggle('off', !c.use);
  }
}
document.querySelectorAll('[data-use]').forEach((box) => box.addEventListener('change', () => {
  const c = cams[box.dataset.use]; c.use = box.checked; camUse[c.id] = c.use; store.set('camUse', camUse);
  if (!c.use && c.id === 'local') stopLocal();
  if (c.use) c.det.resetReference();
  syncUse(); renderCamStrip(); ensureDetecting();
  toast(`${c.name}: ${c.use ? 'wird benutzt' : 'wird nicht benutzt'}`);
}));
syncUse();
for (const c of Object.values(cams)) {
  const pts = store.get('cal.' + c.id, null);
  if (pts) { c.cal = calibrationMatrices(pts); c.calPts = pts; c.calScore = store.get('calq.' + c.id, null); c.det.setCalibration(c.cal); }
}
syncSensitivity();
function syncSensitivity() {
  for (const c of Object.values(cams)) { const lc = learner.cam(c.id); c.det.sensitivity = lc.sensitivity; if (lc.dir && !c.det.dirPrior) c.det.dirPrior = { ...lc.dir }; }
  $('sens').value = Math.round(learner.cam('local').sensitivity * 100);
}
$('sens').oninput = (e) => { for (const c of Object.values(cams)) { learner.cam(c.id).sensitivity = e.target.value / 100; } learner.save(); syncSensitivity(); };
const activeCams = () => Object.values(cams).filter((c) => c.use && c.stream && c.cal);
function setCamStatus(c, txt, cls = '') { c.st.textContent = txt; c.st.className = 'status ' + cls; syncCams(); }
// each card only shows what is possible right now
function syncCams() {
  for (const c of Object.values(cams)) { $('card' + c.id).classList.toggle('on', !!c.stream); c.ph.classList.toggle('hidden', !!c.stream); }
  const n = phones.filter((c) => c.stream).length;
  $('pairCard').classList.toggle('slim', n > 0); $('pairCard').classList.toggle('hidden', n === phones.length);
  $('pairTitle').textContent = n ? 'Noch ein Handy?' : 'Handy als Kamera';
  $('pairHint').textContent = pairError || (n ? 'Einfach denselben Code scannen. Zwei Blickwinkel sind genauer.' : 'Zwei Handys sind am genauesten. Beide scannen denselben Code.');
  syncPills();
}

async function listCams() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const sel = $('camSelect'), saved = store.get('camDevice', '');
    sel.innerHTML = `<option value="">Rückkamera (Standard)</option>` + devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Kamera ' + (i + 1))}</option>`).join('');
    if (saved && devs.some((d) => d.deviceId === saved)) sel.value = saved;
    sel.classList.toggle('hidden', devs.length < 2);
  } catch {}
}
async function startLocal() {
  const c = cams.local;
  if (!navigator.mediaDevices?.getUserMedia) { setCamStatus(c, 'Kamera braucht HTTPS oder localhost', 'err'); return; }
  stopLocal();
  if (!c.use) { c.use = camUse.local = true; store.set('camUse', camUse); syncUse(); }
  const id = $('camSelect').value;
  try {
    c.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: 'environment' }), width: { ideal: 1280 }, height: { ideal: 720 } } });
    store.set('camDevice', id);
    c.video.srcObject = c.stream; await c.video.play().catch(() => {});
    setCamStatus(c, c.cal ? 'läuft · kalibriert' : 'läuft · bitte kalibrieren', c.cal ? 'ok' : '');
    c.det.resetReference();
    listCams(); ensureDetecting(); renderCamStrip(); refreshTvStreams(); autoSetupCam(c);
  } catch (e) { setCamStatus(c, 'Kein Zugriff: ' + e.name, 'err'); }
}
function stopLocal() { const c = cams.local; c.stream?.getTracks().forEach((t) => t.stop()); c.stream = null; c.video.srcObject = null; setCamStatus(c, 'aus'); renderCamStrip(); }
$('camStart').onclick = startLocal;
$('camStop').onclick = stopLocal;
$('calLocal').onclick = () => calibrate(cams.local);
$('calRemote').onclick = () => calibrate(cams.remote);
$('calRemote2').onclick = () => calibrate(cams.remote2);

// --- pairing (host) ---
let host = null, pairError = '';
function startHost() {
  host?.destroy();
  const code = pairCode();
  $('pairCode').textContent = code;
  // one QR code for every phone: the tablet decides which camera it becomes
  try {
    const q = qrcode(0, 'M'); q.addData(remoteUrl(code)); q.make();
    $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch { $('qr').textContent = 'QR nicht verfügbar'; }
  const dropPhone = (c) => { camLog.push({ t: new Date().toISOString(), cam: c.id, ev: 'getrennt' }); c.stream = null; c.peer = null; c.video.srcObject = null; setCamStatus(c, 'getrennt, verbindet neu …'); renderCamStrip(); toast(`${c.name} getrennt – verbindet sich automatisch neu`); };
  // A phone keeps its place (Handy 1 or 2) when it reconnects, because the app learns per camera.
  // Old links with a fixed slot still work; a new phone takes a free place, unclaimed ones first.
  const phoneFor = (slot, dev) => {
    const known = store.get('phoneSlots', {});
    const c = phones.find((x) => x.slot === slot) || (dev && phones.find((x) => known[x.id] === dev))
      || phones.find((x) => !x.stream && !known[x.id]) || phones.find((x) => !x.stream) || cams.remote;
    if (dev) { for (const x of phones) if (known[x.id] === dev) delete known[x.id]; known[c.id] = dev; store.set('phoneSlots', known); }
    return c;
  };
  host = new PairHost(code, {
    onTv: (conn) => onTvConnected(conn),
    onStream: async (s, peerId, slot, call) => {
      const c = phoneFor(slot, call?.metadata?.dev);
      camLog.push({ t: new Date().toISOString(), cam: c.id, ev: 'verbunden' });
      c.stream = s; c.peer = peerId; c.call = call; c.video.srcObject = s; await c.video.play().catch(() => {});
      c.det.resetReference();
      setCamStatus(c, c.cal ? 'verbunden · kalibriert' : 'verbunden · bitte kalibrieren', c.cal ? 'ok' : '');
      toast(`${c.name} verbunden`); ensureDetecting(); renderCamStrip(); refreshTvStreams(); autoSetupCam(c);
    },
    onClose: (peerId, call) => { for (const c of phones) if (c.peer === peerId && (!call || !c.call || c.call === call)) dropPhone(c); },
    onStatus: (k, msg) => { pairError = k === 'error' ? msg : ''; syncCams(); },
  });
}
const shareUrl = (url, text) => (navigator.share ? navigator.share({ title: 'Dartapp', text, url }).catch(() => {}) : navigator.clipboard?.writeText(url).then(() => toast('Link kopiert'), () => toast(url)));
$('copyLink').onclick = () => shareUrl(remoteUrl(pairCode()), 'Als Kamera für die Dartapp verbinden:');
$('byCode').onclick = () => modal(`<h2>Mit Code verbinden</h2><p>Der Code steht auf dem anderen Gerät.</p><input id="bcCode" class="codein" maxlength="8" placeholder="ABC123" autocomplete="off" autocapitalize="characters" aria-label="Code">
  <p>Was soll dieses Gerät sein?</p><div class="choice col"><button class="primary" data-as="cam">${icon('cam')}Kamera</button><button class="ghost" data-as="tv">${icon('tv')}Anzeige für den Spielstand</button><button class="ghost" data-as="online">${icon('globe')}Gegner im Online-Duell</button></div>
  <div class="actions"><button class="ghost" id="bcNo">Abbrechen</button></div>`, (el) => {
  $('bcNo').onclick = closeModal;
  el.querySelector('.choice').onclick = (e) => {
    const b = e.target.closest('[data-as]'), code = clean($('bcCode').value); if (!b) return;
    if (code.length < 4) { toast('Bitte erst den Code eingeben'); return $('bcCode').focus(); }
    location.href = `${location.pathname}?${b.dataset.as}=${code}`;
  };
});
$('newCode').onclick = () => { newPairCode(); startHost(); };

function renderCams() {
  listCams();
  if (!host && typeof Peer !== 'undefined') startHost();
  else if (!host) setTimeout(() => { if (!host && typeof Peer !== 'undefined') startHost(); }, 800);
  ensureDetecting();
}

// --- calibration ---
function calibrate(c) {
  if (!c.stream) { toast('Erst die Kamera starten/verbinden'); return; }
  const v = c.video, W = v.videoWidth, H = v.videoHeight;
  if (!W) { toast('Kamerabild noch nicht bereit'); return; }
  let pts = c.calPts ? c.calPts.map((p) => ({ ...p })) : [];
  modal(`<h2>${esc(c.name)} kalibrieren</h2>
    <p class="calstep" id="calStep"></p>
    <div class="calwrap"><canvas id="calCv" width="${W}" height="${H}"></canvas></div>
    <div class="actions"><button class="primary" id="calAuto">Automatisch erkennen</button><button class="ghost" id="calSnap">Neues Bild</button><button class="ghost" id="calReset">2 Punkte antippen</button><button class="ghost" id="calCancel">Abbrechen</button><button class="primary" id="calSave" disabled>Speichern</button></div>`, () => {
    const cv = $('calCv'), ctx = cv.getContext('2d');
    const frame = document.createElement('canvas'); frame.width = W; frame.height = H;
    const snap = () => frame.getContext('2d').drawImage(v, 0, 0, W, H);
    snap();
    let drag = -1;
    const draw = () => {
      ctx.drawImage(frame, 0, 0);
      const s = W / 640;
      if (pts.length === 4) {
        const m = calibrationMatrices(pts);
        if (m) drawWire(ctx, m.Hi, W, H, s);
      }
      if (taps) taps.forEach((p, i) => {
        ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 10 * s, 0, 7); ctx.lineWidth = 4 * s; ctx.strokeStyle = '#ff9f1c'; ctx.stroke();
        ctx.font = `bold ${16 * s}px sans-serif`; ctx.fillStyle = '#ff9f1c'; ctx.fillText(i ? 'D20' : 'Bull', p.x * W + 12 * s, p.y * H - 10 * s);
      });
      if (!taps) pts.forEach((p, i) => {
        ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 9 * s, 0, 7); ctx.lineWidth = 3 * s; ctx.strokeStyle = '#2bd4ff'; ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 2 * s, 0, 7); ctx.fillStyle = '#2bd4ff'; ctx.fill();
        ctx.font = `bold ${16 * s}px sans-serif`; ctx.fillText(['20', '6', '3', '11'][i], p.x * W + 12 * s, p.y * H - 10 * s);
      });
      $('calStep').textContent = taps ? (autoMsg && !taps.length ? autoMsg + ' ' : '') + (taps.length ? 'Jetzt auf die Doppel-20 tippen (rotes Feld oben in der 20).' : 'Tippe auf die Mitte der Scheibe (Bull).')
        : pts.length < 4 ? `Tippe auf die Außenkante des Doppelrings: ${CAL_TARGETS[pts.length].name} (${pts.length + 1}/4)` : autoMsg || 'Passt das Gitter aufs Board? Punkte kannst du verschieben.';
      $('calSave').disabled = pts.length !== 4 || !!taps;
    };
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    cv.addEventListener('pointerdown', (e) => {
      const p = pos(e), r = cv.getBoundingClientRect();
      if (taps) {
        taps.push(p); autoMsg = ''; draw();
        if (taps.length === 2) {
          const [c0, c1] = taps; autoMsg = 'Justiere …'; draw();
          setTimeout(() => {
            const f = fitFromTaps(frame, c0, c1);
            if (f.error) { taps = []; autoMsg = f.error; toast(f.error, 3500); }
            else { taps = null; pts = f.points; score = f.score; autoMsg = `Passt (Genauigkeit ${Math.round(f.score * 100)} %). Liegt das gelbe Gitter auf der Scheibe? Dann Speichern.`; }
            draw();
          }, 30);
        }
        return;
      }
      drag = pts.findIndex((q) => Math.hypot((q.x - p.x) * r.width, (q.y - p.y) * r.height) < 28);
      if (drag < 0 && pts.length < 4) { pts.push(p); drag = pts.length - 1; }
      cv.setPointerCapture(e.pointerId); draw();
    });
    cv.addEventListener('pointermove', (e) => { if (drag < 0) return; pts[drag] = pos(e); score = null; draw(); });
    cv.addEventListener('pointerup', () => (drag = -1));
    let autoMsg = '', score = null, taps = null;
    const runAuto = () => {
      snap(); autoMsg = 'Suche die Scheibe …'; draw();
      setTimeout(() => {
        const r = findBoard(frame);
        if (r.error) { autoMsg = 'Automatisch nicht gefunden.'; taps = []; toast(r.error, 3500); }
        else { taps = null; pts = r.points; score = r.score; autoMsg = `Scheibe erkannt (Passgenauigkeit ${Math.round(r.score * 100)} %). Liegt das gelbe Gitter auf den Drähten? Dann Speichern.`; }
        draw();
      }, 30);
    };
    $('calAuto').onclick = runAuto;
    $('calSnap').onclick = () => { snap(); draw(); };
    $('calReset').onclick = () => { taps = []; autoMsg = ''; score = null; draw(); };
    if (!pts.length) setTimeout(runAuto, 50);
    $('calCancel').onclick = closeModal;
    $('calSave').onclick = () => {
      // hand-set points only need to be rough: the board model snaps them onto the real wires
      if (score == null) {
        const r = refineCalibration(frame, pts, { dense: true, levels: [6, 3, 1.5, 1] });
        if (!r.error && r.score > 0.5 && r.shift < 40) { pts = r.points; score = r.score; }
      }
      if (!applyCal(c, pts, score ?? 0.6, true)) { toast('Punkte ungültig'); return; }
      setCamStatus(c, 'läuft · kalibriert', 'ok'); closeModal(); toast(`${c.name} kalibriert`); ensureDetecting(); renderCamStrip();
    };
    draw();
  });
}
// draw board wireframe through inverse homography
function drawWire(ctx, Hi, W, H, s = 1) {
  const P = (x, y) => { const p = apply(Hi, { x, y }); return [p.x * W, p.y * H]; };
  ctx.lineWidth = 1.6 * s; ctx.strokeStyle = 'rgba(255,220,80,.9)';
  for (const r of [R.bullIn, R.bullOut, R.trebleIn, R.trebleOut, R.doubleIn, R.doubleOut]) {
    ctx.beginPath();
    for (let a = 0; a <= 360; a += 6) { const [x, y] = P(r * Math.sin((a * Math.PI) / 180), r * Math.cos((a * Math.PI) / 180)); a ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  }
  ctx.beginPath();
  for (let i = 0; i < 20; i++) {
    const a = ((i * 18 + 9) * Math.PI) / 180;
    const [x1, y1] = P(R.bullOut * Math.sin(a), R.bullOut * Math.cos(a)), [x2, y2] = P(R.doubleOut * Math.sin(a), R.doubleOut * Math.cos(a));
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,220,80,.95)'; ctx.font = `bold ${13 * s}px sans-serif`; ctx.textAlign = 'center';
  ORDER.forEach((n, i) => { const a = (i * 18 * Math.PI) / 180; const [x, y] = P(190 * Math.sin(a), 190 * Math.cos(a)); ctx.fillText(n, x, y + 4 * s); });
}
function drawOverlay(c) {
  const v = c.video, cv = c.ov, W = v.videoWidth, H = v.videoHeight;
  if (!W) return;
  if (cv.width !== W) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
  if (!c.cal) return;
  const s = W / 640;
  drawWire(ctx, c.cal.Hi, W, H, s);
  const now = Date.now();
  c.hits = c.hits.filter((h) => now - h.t < 20000);
  for (const h of c.hits) {
    const p = apply(c.cal.Hi, h);
    ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 8 * s, 0, 7); ctx.lineWidth = 3 * s; ctx.strokeStyle = '#2bd4ff'; ctx.stroke();
    ctx.fillStyle = '#2bd4ff'; ctx.font = `bold ${18 * s}px sans-serif`; ctx.fillText(label(segmentAt(h.x, h.y)), p.x * W + 22 * s, p.y * H);
  }
}
// small camera previews inside the autoscore pane (they mirror the camera streams)
function renderCamStrip() {
  const list = Object.values(cams).filter((c) => c.use && c.stream);
  $('camStrip').innerHTML = list.length ? list.map((c) => `<div class="vid"><video data-c="${c.id}" playsinline muted autoplay></video><canvas class="ov" data-c="${c.id}"></canvas><span class="label">${esc(c.name)}${c.cal ? '' : ' · nicht kalibriert'}</span></div>`).join('')
    : `<div class="hint">Keine Kamera aktiv.</div>`;
  $('camStrip').querySelectorAll('video').forEach((v) => { v.srcObject = cams[v.dataset.c].stream; v.play().catch(() => {}); });
}
function drawStrip() {
  $('camStrip').querySelectorAll('canvas').forEach((cv) => {
    const c = cams[cv.dataset.c]; if (!c?.cal || !c.video.videoWidth) return;
    const W = c.video.videoWidth, H = c.video.videoHeight;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
    drawWire(ctx, c.cal.Hi, W, H, W / 640);
    for (const d of turn) if (d.pos) {
      const p = apply(c.cal.Hi, d.pos);
      ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 10, 0, 7); ctx.lineWidth = 4; ctx.strokeStyle = d.corrected ? '#22a05a' : '#2bd4ff'; ctx.stroke();
    }
  });
}

// --- continuous calibration: the board is re-found all the time, so a bumped tablet or phone is no problem ---
function applyCal(c, pts, score, resetRef = true) {
  const m = calibrationMatrices(pts);
  if (!m) return false;
  c.cal = m; c.calPts = pts; store.set('cal.' + c.id, pts);
  if (score != null) { c.calScore = score; store.set('calq.' + c.id, +score.toFixed(3)); }
  c.det.updateCalibration(m, resetRef); c.lost = 0;
  showAngle(c);
  return true;
}
// after calibrating: is the camera placed well (from the side, not straight from the front)?
function showAngle(c) {
  if (!c.ang) return;
  const v = c.cal && c.video.videoWidth ? viewAngle(c.cal, c.video.videoWidth, c.video.videoHeight) : null;
  c.ang.textContent = v ? v.text : '';
  c.ang.className = 'hint small ' + (v ? (v.ok ? 'angok' : 'angwarn') : '');
}
// why: 'idle' (regular check), 'clear' (big change: darts pulled or camera moved), 'start'
function trackCam(c, why) {
  if (!c.stream || !c.calPts || !c.video.videoWidth) return { ok: false };
  c.lastTrack = Date.now();
  const r = refineCalibration(c.video, c.calPts, { search: why === 'idle' ? 0.1 : 0.35, levels: why === 'idle' ? [6, 3, 1.5] : [10, 6, 3, 1.5] });
  const base = c.calScore || 0.7;
  if (!r.error && r.score > Math.max(0.42, base * 0.72)) {
    c.lost = 0; c.track = { t: Date.now(), score: r.score, shift: r.shift };
    if (r.shift > 0.7) applyCal(c, r.points, null, r.shift > 1.5);
    return { ok: true, moved: r.shift > 4, shift: r.shift };
  }
  if (why === 'idle' && (c.lost || 0) < 1) { c.lost = (c.lost || 0) + 1; return { ok: false }; } // could be a hand in front: check again later
  const f = findBoard(c.video);
  if (!f.error) {
    applyCal(c, f.points, f.score, true); c.track = { t: Date.now(), score: f.score, shift: 99 };
    toast(`${c.name}: Scheibe neu gefunden und automatisch kalibriert`);
    return { ok: true, moved: true, found: true };
  }
  c.lost = (c.lost || 0) + 1;
  if (c.lost === 2) { toast(`${c.name} findet die Scheibe nicht mehr. Kamera ausrichten oder neu kalibrieren.`, 4000); setCamStatus(c, 'Scheibe nicht gefunden · bitte ausrichten oder kalibrieren', 'err'); }
  return { ok: false };
}
// after the camera starts: check the saved calibration or find the board automatically
function autoSetupCam(c, tries = 0) {
  if (!c.stream) return;
  if (!c.video.videoWidth || c.video.readyState < 2) { if (tries < 30) setTimeout(() => autoSetupCam(c, tries + 1), 300); return; }
  setCamStatus(c, 'sucht die Scheibe …');
  setTimeout(() => {
    if (c.calPts) {
      const r = trackCam(c, 'start');
      showAngle(c);
      setCamStatus(c, r.ok ? (r.moved ? 'läuft · Kalibrierung automatisch angepasst' : 'läuft · kalibriert') : 'Scheibe nicht gefunden · bitte kalibrieren', r.ok ? 'ok' : 'err');
    } else {
      const f = findBoard(c.video);
      if (!f.error) { applyCal(c, f.points, f.score, true); setCamStatus(c, 'läuft · automatisch kalibriert', 'ok'); toast(`${c.name}: Scheibe automatisch erkannt`); }
      else setCamStatus(c, 'Scheibe nicht automatisch gefunden · tippe „Kalibrieren“', 'err');
    }
    renderCamStrip(); ensureDetecting(); renderAutoStatus();
  }, 600);
}

// --- detection loop ---
let loop = null, groups = [], lastCommit = 0, lastMotion = 0, wasAuto = false;
function ensureDetecting() {
  if (loop) return;
  loop = setInterval(tick, 110);
}
function resetCams() { for (const c of Object.values(cams)) c.det.resetReference(); groups = []; }
function tick() {
  const act = activeCams();
  const onCams = screen === 'cams';
  const trainOn = aiOn();
  const autoOn = trainOn || (screen === 'game' && mode === 'auto' && match && !st.over && !isBotTurn() && $('modal').classList.contains('hidden'));
  if (onCams) for (const c of Object.values(cams)) drawOverlay(c);
  if (screen === 'game' && mode === 'auto') drawStrip();
  if (screen === 'model') drawAiCams();
  if (autoOn && !wasAuto) resetCams();
  wasAuto = autoOn;
  if (!act.length || (!onCams && !autoOn)) { if (!act.length) { clearInterval(loop); loop = null; } return; }
  let tracked = false;
  for (const c of act) {
    const ev = c.det.process(c.video);
    // regular re-check of the calibration while the scene is calm (one camera per tick)
    if (!ev && !tracked && !groups.length && c.det.stable >= 6 && c.det.state === 'idle' && Date.now() - (c.lastTrack || 0) > 4000) { tracked = true; trackCam(c, 'idle'); }
    if (onCams && c.det.debug) $('camDebug').textContent = act.map((x) => `${x.name}: Bewegung ${(x.det.debug?.motion * 100 || 0).toFixed(2)}% · Änderung ${(x.det.debug?.change * 100 || 0).toFixed(2)}%`).join('  |  ');
    if (!ev) continue;
    if (ev.type === 'dart') {
      if (onCams) { c.hits.push({ x: ev.x, y: ev.y, t: Date.now() }); continue; }
      onCamDart(c, ev);
    } else if (ev.type === 'clear') {
      // a big change is either darts pulled or the camera moved: ask the board model
      const tr = trackCam(c, 'clear');
      if (tr.moved) { if (!tr.found) toast(`${c.name} wurde verschoben – Kalibrierung automatisch angepasst`); continue; }
      if (ev.still) continue; // a hand came and went, the darts are still in the board
      if (onCams) { c.hits = []; continue; }
      if (trainOn) { aiClear(); continue; }
      onCamClear();
    } else if (ev.type === 'motion') lastMotion = Date.now();
  }
}
function onCamDart(c, ev) {
  const obs = { cam: c.id, x: ev.x, y: ev.y, ax: ev.ax, ay: ev.ay, conf: ev.conf, size: ev.px?.size || 0 };
  if (ev.snap) Object.defineProperty(obs, 'snap', { value: { ...ev.snap, px: ev.px, cal: c.calPts }, enumerable: false }); // not stored in the model
  const now = Date.now(), list = aiOn() ? ai.turn : turn;
  // Another camera's view of a dart we already have is matched by position, not by time, so a camera
  // that reports a little later can never swap the order of the darts.
  const near = (o) => Math.hypot(o.x - obs.x, o.y - obs.y);
  let best = null, bd = 50;
  for (const g of groups) if (!g.obs.some((o) => o.cam === c.id) && near(g.obs[0]) < bd) { bd = near(g.obs[0]); best = g; }
  // cameras that disagree a lot: still the same dart if it is the only open one and arrived together
  if (!best) { const open = groups.filter((g) => !g.obs.some((o) => o.cam === c.id) && now - g.t < 1000); if (open.length === 1 && groups.length === 1) best = open[0]; }
  if (best) { best.obs.push(obs); return; }
  // ... or to a dart that was already counted a moment ago (its position gets more exact)
  const late = list.filter((d) => d.source === 'cam' && d.obs && now - (d.t || 0) < 4000 && !d.obs.some((o) => o.cam === c.id) && near(d.obs[0]) < 50)
    .sort((a, b) => near(a.obs[0]) - near(b.obs[0]))[0];
  if (late) {
    late.obs.push(obs);
    if (!late.corrected && !(aiOn() && ai.check)) { const u = camDart({ obs: late.obs }); if (u) { late.throw = u.throw; late.pos = u.pos; late.alts = u.alts; } }
    aiOn() ? renderAi() : render();
    return;
  }
  if (list.length + groups.length >= 3) return;
  // a new dart: its place in the visit is fixed now, when the first camera sees it
  const g = { t: now, obs: [obs] };
  groups.push(g);
  setTimeout(() => {
    // keep the order: count every older open dart first
    while (groups.length) { const x = groups.shift(); finalizeGroup(x); if (x === g) break; }
  }, activeCams().length > 1 ? 1200 : 50);
}
// a detected dart: fused position, plus the alternatives when it sits right on a wire
function camDart(g) {
  const f = learner.fuse(g.obs);
  if (!f) return null;
  const odds = segmentOdds(f.x, f.y, f.sigma || 2.5);
  const d = { throw: odds[0].t, pos: { x: f.x, y: f.y }, obs: g.obs, source: 'cam', t: Date.now(), camsOn: activeCams().map((c) => c.id), det0: label(odds[0].t) };
  if (odds[0].p < 0.7 && odds[1]) d.alts = [odds[0].t, odds[1].t];
  return d;
}
// typical size of a dart in each camera (pixels that changed), learned from darts both cameras saw
const camSize = {};
// With two or more cameras, a small change that only one camera saw is no dart (a flight wobbling,
// light flicker, a dart flying past); it would take a slot and push the real darts back.
function phantom(g) {
  if (activeCams().length < 2) return false;
  if (g.obs.length > 1) { for (const o of g.obs) if (o.size) camSize[o.cam] = camSize[o.cam] ? camSize[o.cam] * 0.8 + o.size * 0.2 : o.size; return false; }
  const o = g.obs[0];
  return o.size > 0 && o.size < Math.max(35, 0.2 * (camSize[o.cam] || 0));
}
function finalizeGroup(g) {
  if (phantom(g)) return;
  if (aiOn()) { if (ai.turn.length < 3 && !ai.check) { const d = camDart(g); if (d) { ai.turn.push(d); if (ai.turn.length === 3) aiCheck(); renderAi(); } } return; }
  if (turn.length >= 3 || !match || st.over || isBotTurn()) return;
  const d = camDart(g);
  if (!d) return;
  turn.push(d);
  const v = turnVisit();
  render();
  if (v.finish) say('Check!'); else if (v.bust) say('Überworfen');
}
function onCamClear() {
  if (!turn.length || Date.now() - lastCommit < 2000) return;
  if (opts.autoConfirm) { toast('Darts gezogen – Aufnahme bestätigt'); commitTurn(); }
}
function renderAutoStatus() {
  if (mode !== 'auto' || !match) return;
  const act = activeCams(), any = Object.values(cams).some((c) => c.stream);
  let s;
  $('pane-auto').classList.toggle('empty', !any);
  if (!any) s = '';
  else if (!act.length) s = 'Kamera läuft, hat die Scheibe aber noch nicht gefunden. Unter „Verbinden“ kalibrieren.';
  else if (isRemoteTurn()) s = `${curPlayer().name} ist online dran.`;
  else if (isBotTurn()) s = 'Die KI ist dran.';
  else {
    const v = turnVisit();
    s = `${act.length} Kamera${act.length > 1 ? 's' : ''} aktiv · ${curPlayer().name} wirft. `;
    if (v?.finish) s += 'Check-out erkannt – bestätigen oder Darts ziehen.';
    else if (v?.bust) s += 'Überworfen – bestätigen oder Darts ziehen.';
    else if (turn.length === 3) s += 'Drei Darts erkannt – Darts ziehen oder bestätigen.';
    else s += `Warte auf Dart ${turn.length + 1} …`;
  }
  $('autoStatus').textContent = s;
}
$('autoConfirm').onclick = () => { if (!isBotTurn() && match && !st.over) { if (turn.length) commitTurn(); else commitVisit(visitFromDarts(st, [MISS, MISS, MISS])); } };
$('autoClear').onclick = () => { resetCams(); if (turn.length) commitTurn(); else toast('Referenzbild neu aufgenommen'); };
$('autoAdd').onclick = async () => {
  if (turn.length >= 3 || isBotTurn()) return;
  const r = await openPicker({ title: 'Fehlenden Dart antippen' });
  if (!r) return;
  learner.missed(activeCams().map((c) => c.id)); syncSensitivity();
  turn.push({ throw: r.action === 'set' ? r.throw : { ...MISS }, pos: r.pos, source: 'manual', corrected: true });
  for (const c of activeCams()) c.det.resetReference();
  render();
};

// =====================================================================
// MODEL SCREEN
// =====================================================================
// ----- KI-Training: throw, the app shows what it saw, the player fixes mistakes, the model learns -----
const ai = { on: false, turn: [], sel: -1, mod: 1, n: 0, ok: 0, diag: [] };
function aiOn() { return ai.on && screen === 'model' && $('modal').classList.contains('hidden'); }
$('aiBoard').innerHTML = boardSVG();
$('aiStart').onclick = () => {
  if (!activeCams().length) {
    toast(Object.values(cams).some((c) => c.stream) ? 'Kamera erst kalibrieren' : 'Erst unter „Verbinden“ eine Kamera starten');
    show('cams'); return;
  }
  ai.on = true; ai.turn = []; ai.sel = -1; ai.check = false; for (const c of Object.values(cams)) c.det.keepSnaps = true; resetCams(); ensureDetecting(); renderAiCams(); renderAi();
};
$('aiStop').onclick = () => { ai.on = false; syncSnaps(); ai.turn = []; ai.check = false; ai.sel = -1; renderAi(); };
$('aiSave').onclick = () => {
  if (!ai.check) { if (ai.turn.length) { aiCheck(); renderAi(); } else toast('Erst Pfeile werfen'); return; }
  const open = ai.turn.findIndex((d) => !aiDone(d));
  if (open >= 0) { ai.sel = open; renderAi(); toast('Bitte erst alle Pfeile prüfen'); return; }
  aiCommit(); toast('Runde gespeichert – Pfeile ziehen und weiterwerfen');
};
// round finished throwing: stop detecting, check dart by dart
function aiCheck() { ai.check = true; ai.sel = ai.turn.findIndex((d) => !aiDone(d)); }
const aiDone = (d) => d.phantom || !!d.truthT;
// ---- training data for the neural network (kept apart from players and statistics) ----
const learn = { collect: !!store.get('learnCollect', false) };
function syncSnaps() { for (const c of Object.values(cams)) c.det.keepSnaps = !!(ai.on || learn.collect); }
function saveLearn(list, kind) {
  const recs = [];
  for (const d of list) {
    const truth = d.truthLabel || label(d.throw);
    const views = (d.obs || []).filter((o) => o.snap).map((o) => ({ cam: o.cam, raw: { x: o.x, y: o.y, ax: o.ax, ay: o.ay, conf: o.conf }, px: o.snap.px, cal: o.snap.cal, before: o.snap.before, after: o.snap.after }));
    if (views.length) recs.push({ kind, truth, truthPos: d.truthPos || (d.corrected && d.pos ? { x: d.pos.x, y: d.pos.y } : null), detected: d.det0 || truth, corrected: truth !== (d.det0 || truth) || !!d.truthPos, cams: views });
    else if (d.source === 'manual' && truth !== 'Miss') recs.push({ kind, truth, truthPos: d.pos || null, detected: null, corrected: true, frames: activeCams().map((c) => ({ cam: c.id, cal: c.calPts, img: c.det.snapNow?.(c.video) })) });
  }
  if (recs.length) LD.addDarts(recs).then(renderLearn);
}
async function renderLearn() {
  if (!$('learnCount')) return;
  $('learnCollect').checked = learn.collect;
  const n = await LD.counts();
  $('learnCount').textContent = `${n.all} Pfeile gesammelt · ${n.open} noch nicht exportiert`;
  $('learnExport').disabled = !n.open; $('learnDelete').disabled = n.all === n.open;
}
$('learnCollect').onchange = (e) => {
  learn.collect = e.target.checked; store.set('learnCollect', learn.collect); syncSnaps(); renderLearn();
  toast(learn.collect ? 'Im Match werden jetzt Lerndaten gesammelt' : 'Lerndaten im Match: aus');
};
$('learnExport').onclick = async () => {
  const batch = await LD.takeBatch(250);
  if (!batch.length) { toast('Keine neuen Lerndaten'); return; }
  const blob = new Blob([JSON.stringify(LD.toFile(batch, { ua: navigator.userAgent, model: learner.stats() }))], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `dartapp-lerndaten-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  toast(`${batch.length} Pfeile exportiert`); renderLearn();
};
$('learnDelete').onclick = async () => {
  if (!confirm('Bereits exportierte Lerndaten vom Gerät löschen? (Spieler und Statistiken bleiben erhalten.)')) return;
  const n = await LD.deleteExported(); toast(`${n || 0} exportierte Pfeile gelöscht`); renderLearn();
};
syncSnaps();
function aiTruth(d) { return d.phantom ? null : d.truthT || d.throw; }
function renderAi() {
  const act = activeCams().length;
  $('aiBody').classList.toggle('hidden', !ai.on);
  $('aiStart').classList.toggle('hidden', ai.on);
  $('aiHint').textContent = ai.on
    ? (ai.check ? 'Prüfe jeden Pfeil: „✓ Stimmt“ oder den richtigen Wert tippen. Dann „Bestätigen“ und Pfeile ziehen.' : 'Wirf 3 Pfeile. Danach tippst du ein, was es wirklich war.')
    : act ? `${act} Kamera${act > 1 ? 's' : ''} bereit. Jede Runde macht die Erkennung für deinen Aufbau genauer.` : 'Starte zuerst unter „Verbinden“ die Kamera. Kalibriert wird automatisch.';
  if (!ai.on) return;
  let h = '';
  for (let i = 0; i < 3; i++) {
    const d = ai.turn[i], sel = ai.sel === i ? ' sel' : '';
    if (!d) { h += `<button class="aislot${sel}" data-i="${i}"><span><b>–</b><small>${i === ai.turn.length ? 'Dart nicht erkannt? Antippen' : ''}</small></span></button>`; continue; }
    let cls = 'f', body;
    if (d.phantom) { cls += ' fix'; body = `<s>${label(d.throw)}</s><b>✕</b><small>kein Dart</small>`; }
    else if (d.source === 'manual') { cls += ' fix'; body = `<b>${d.truthT ? label(d.truthT) : '?'}</b><small>nicht erkannt</small>`; }
    else if (d.truthT && label(d.truthT) !== label(d.throw)) { cls += ' fix'; body = `<s>${label(d.throw)}</s><b>${label(d.truthT)}</b><small>korrigiert</small>`; }
    else if (d.alts && !d.truthT) { cls += ' alt'; body = `<b>${label(d.throw)}?</b><small>oder ${label(d.alts[1])}</small>`; }
    else { cls += d.truthT ? ' ok' : ''; body = `<b>${label(d.throw)}</b><small>${d.truthT ? '✓ stimmt' : ai.check ? 'prüfen' : 'erkannt'}</small>`; }
    h += `<button class="aislot ${cls}${sel}" data-i="${i}"><span>${body}</span></button>`;
  }
  $('aiSlots').innerHTML = h;
  $('aiTip').textContent = ai.sel >= 0 ? `Pfeil ${ai.sel + 1}: Was war es wirklich? (Du kannst auch genau auf die Stelle im Board tippen.)` : ai.check ? 'Alle Pfeile geprüft. Tippe auf „Bestätigen“.' : ai.turn.length ? `${ai.turn.length} von 3 Pfeilen erkannt … (Pfeil nicht erkannt? Leeres Feld antippen.)` : 'Warte auf den ersten Pfeil …';
  $('aiSave').textContent = ai.check ? '✓ Bestätigen & nächste Runde' : 'Fertig geworfen';
  // keypad for the selected dart
  const d = ai.turn[ai.sel];
  $('aiKeys').classList.toggle('hidden', ai.sel < 0);
  if (ai.sel >= 0) {
    let k = '';
    if (d?.obs) k += `<button class="altb ok" data-t="${label(d.throw)}">✓ Stimmt: ${label(d.throw)}</button>`;
    if (d?.alts) k += `<button class="altb" data-t="${label(d.alts[1])}">Es war ${label(d.alts[1])}</button>`;
    k += `<button class="m ${ai.mod === 2 ? 'on' : ''}" data-m="2">Double</button><button class="m ${ai.mod === 3 ? 'on' : ''}" data-m="3">Triple</button><button data-t="25">25</button>`;
    for (let n = 1; n <= 20; n++) k += `<button data-n="${n}">${n}</button>`;
    k += `<button class="w" data-t="Bull">Bull</button><button data-t="Miss">Miss</button>`;
    k += d?.obs ? `<button class="w" data-x="phantom">Kein Dart</button>` : `<button class="w" data-x="del">Entfernen</button>`;
    $('aiKeys').innerHTML = k;
  }
  // board markers
  const marks = $('aiBoard').querySelector('.marks');
  if (marks) marks.innerHTML = ai.turn.map((d, i) => {
    let m = '';
    if (d.pos && d.obs) m += `<circle cx="${d.pos.x}" cy="${-d.pos.y}" r="7" fill="none" stroke="#f2c14e" stroke-width="3"/><text x="${d.pos.x + 10}" y="${-d.pos.y - 8}" fill="#f2c14e" font-size="18" font-weight="700">${i + 1}</text>`;
    if (d.truthPos) m += `<circle cx="${d.truthPos.x}" cy="${-d.truthPos.y}" r="6" fill="#2bd4ff" stroke="#000" stroke-width="2"/>`;
    return m;
  }).join('');
  const s = learner.stats();
  $('aiStats').innerHTML = `<div><b>${ai.n ? Math.round((ai.ok / ai.n) * 100) + ' %' : '–'}</b><span>diese Sitzung (${ai.ok}/${ai.n})</span></div>
    <div><b>${s.total ? Math.round(s.acc * 100) + ' %' : '–'}</b><span>letzte 50 Darts</span></div><div><b>${s.total}</b><span>Darts gelernt</span></div>`;
}
$('aiSlots').onclick = (e) => {
  const b = e.target.closest('.aislot'); if (!b) return;
  const i = +b.dataset.i;
  if (i > ai.turn.length) return;
  if (i === ai.turn.length) { if (ai.turn.length >= 3) return; ai.turn.push({ source: 'manual', truthT: null }); }
  ai.sel = i; ai.mod = 1; renderAi();
};
function aiSet(t, pos) {
  const d = ai.turn[ai.sel]; if (!d) return;
  d.truthT = t; d.truthPos = pos || null; d.phantom = false;
  ai.mod = 1; ai.sel = ai.check || ai.turn.length === 3 ? ai.turn.findIndex((x) => !aiDone(x)) : -1;
  renderAi();
}
$('aiKeys').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.m) { ai.mod = ai.mod === +b.dataset.m ? 1 : +b.dataset.m; renderAi(); return; }
  if (b.dataset.n) return aiSet({ m: ai.mod, n: +b.dataset.n });
  if (b.dataset.t) return aiSet(parseLabel(b.dataset.t));
  const d = ai.turn[ai.sel];
  if (b.dataset.x === 'phantom' && d) { d.phantom = true; d.truthT = null; ai.sel = ai.check ? ai.turn.findIndex((x) => !aiDone(x)) : -1; renderAi(); }
  if (b.dataset.x === 'del') { ai.turn.splice(ai.sel, 1); ai.sel = -1; renderAi(); }
};
$('aiBoard').addEventListener('pointerdown', (e) => {
  if (!ai.on || ai.sel < 0) return;
  const svg = $('aiBoard').querySelector('svg'), p = svgPointToBoard(svg, e.clientX, e.clientY);
  aiSet(segmentAt(p.x, p.y), p);
});
function aiCommit() {
  const ids = activeCams().map((c) => c.id);
  for (const d of ai.turn) {
    if (d.source === 'manual') { if (d.truthT) { learner.missed(ids); ai.n++; } continue; }
    if (d.phantom) { learner.phantom(d.obs.map((o) => o.cam)); ai.n++; continue; }
    const t = aiTruth(d), right = label(t) === label(d.throw);
    ai.n++; if (right) ai.ok++;
    if (!t.m && !d.truthPos) { if (!right) learner.data.history.push({ t: Date.now(), ok: 0 }); continue; } // a miss has no position to learn from
    const pos = d.truthPos || nearestInSegment(d.pos, t);
    learner.learn(d.obs, pos, !right || !!d.truthPos);
  }
  for (const d of ai.turn) for (const o of d.obs || []) if (o.snap) ai.diag.push({ cam: o.cam, detected: label(d.throw), truth: d.phantom ? 'kein Dart' : label(aiTruth(d)), truthPos: d.truthPos, raw: { x: o.x, y: o.y, ax: o.ax, ay: o.ay, conf: o.conf }, camsOn: d.camsOn, t: d.t ? new Date(d.t).toISOString() : null, px: o.snap.px, cal: o.snap.cal, before: o.snap.before, after: o.snap.after });
  for (const d of ai.turn) if (d.source === 'manual' && d.truthT) ai.diag.push({ missed: true, truth: label(d.truthT), frames: Object.values(cams).filter((c) => c.stream).map((c) => ({ cam: c.id, img: c.det.snapNow?.(c.video) })) });
  saveLearn(ai.turn.map((d) => ({ ...d, truthLabel: d.phantom ? 'kein Dart' : label(aiTruth(d)) })), 'training');
  if (ai.diag.length > 45) ai.diag.splice(0, ai.diag.length - 45);
  $('aiDiag').classList.toggle('hidden', !ai.diag.length);
  for (const c of Object.values(cams)) if (c.det.dirPrior) learner.cam(c.id).dir = { ...c.det.dirPrior };
  learner.save(); syncSensitivity();
  ai.turn = []; ai.sel = -1; ai.check = false; resetCams(); renderAi(); renderModel(true);
}
$('aiDiag').onclick = () => {
  const data = JSON.stringify({ app: 'dartapp', kind: 'diagnose', date: new Date().toISOString(), ua: navigator.userAgent, model: learner.stats(), connections: camLog, darts: ai.diag });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = `dartapp-diagnose-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Diagnose gespeichert. Schick mir die Datei im Chat.', 4000);
};
function aiClear() { /* pulling darts never saves a round: only „Bestätigen“ does */ }
function renderAiCams() {
  const list = activeCams();
  $('aiCams').innerHTML = list.map((c) => `<div class="vid"><video data-c="${c.id}" playsinline muted autoplay></video><canvas class="ov" data-c="${c.id}"></canvas><span class="label">${esc(c.name)}</span></div>`).join('');
  $('aiCams').querySelectorAll('video').forEach((v) => { v.srcObject = cams[v.dataset.c].stream; v.play().catch(() => {}); });
}
function drawAiCams() {
  if (!ai.on) return;
  $('aiCams').querySelectorAll('canvas').forEach((cv) => {
    const c = cams[cv.dataset.c]; if (!c?.cal || !c.video.videoWidth) return;
    const W = c.video.videoWidth, H = c.video.videoHeight;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
    drawWire(ctx, c.cal.Hi, W, H, W / 640);
    for (const d of ai.turn) if (d.pos) { const p = apply(c.cal.Hi, d.pos); ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 10, 0, 7); ctx.lineWidth = 4; ctx.strokeStyle = '#f2c14e'; ctx.stroke(); }
  });
}
function renderModel(statsOnly) {
  renderLearn();
  if (!statsOnly) { renderAi(); if (ai.on) renderAiCams(); }
  const s = learner.stats();
  $('mAcc').textContent = s.total ? Math.round(s.acc * 100) + ' %' : '–';
  $('mTotal').textContent = s.total;
  const errs = s.cams.filter((c) => c.samples);
  $('mErr').textContent = errs.length ? fmt(Math.min(...errs.map((c) => c.err)), 1) : '–';
  $('modelSub').textContent = s.total < 20
    ? 'Die Erkennung lernt aus jedem Dart, den du bestätigst oder korrigierst: im Spiel und hier im Training. Nach etwa 50 bis 100 Darts merkst du den Unterschied deutlich.'
    : `Gelernt aus ${s.total} Darts. Korrekturen zählen stärker als Bestätigungen. Das Modell bleibt auf diesem Gerät gespeichert.`;
  $('mCurve').innerHTML = s.curve.length ? s.curve.map((a, i) => `<i style="height:${Math.max(2, a * 100)}%" title="Block ${i + 1}: ${Math.round(a * 100)} %"></i>`).join('') : '<p class="hint">Noch keine Daten. Spiele mit Autoscore, dann wächst hier die Kurve.</p>';
  $('mCams').innerHTML = s.cams.length ? s.cams.map((c) => `<div class="camrow"><div><b>${esc(cams[c.id]?.name || c.id)}</b><span>Kamera</span></div><div><b>${c.samples}</b><span>Beispiele</span></div><div><b>${fmt(c.err)} mm</b><span>Restfehler</span></div><div><b>${Math.round(c.sensitivity * 100)}</b><span>Empfindlichkeit</span></div><div><b>${c.misses} / ${c.phantoms}</b><span>Verpasst / Fehlalarme</span></div></div>`).join('') : '<p class="hint">Noch keine Kameradaten.</p>';
}
$('mExport').onclick = () => {
  const data = learner.export();
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = 'dartapp-modell.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch { navigator.clipboard?.writeText(data).then(() => toast('Modell in Zwischenablage kopiert')); }
};
$('mImport').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { learner.import(await f.text()); syncSensitivity(); renderModel(); toast('Modell importiert'); } catch (err) { toast('Import fehlgeschlagen: ' + err.message); }
  e.target.value = '';
};
$('mReset').onclick = () => modal(`<h2>Modell zurücksetzen?</h2><p>Alles Gelernte auf diesem Gerät wird gelöscht. Das lässt sich nicht rückgängig machen (außer du hast vorher exportiert).</p><div class="actions"><button class="ghost" id="rNo">Abbrechen</button><button class="danger" id="rYes">Zurücksetzen</button></div>`, () => {
  $('rNo').onclick = closeModal;
  $('rYes').onclick = () => { learner.reset(); syncSensitivity(); closeModal(); renderModel(); toast('Modell zurückgesetzt'); };
});

// =====================================================================
// PHONE CAMERA MODE (?cam=CODE)
// =====================================================================
async function remoteMode(code) {
    show('remote');
  let facing = 'environment', stream = null, client = null;
  const slot = +params.get('slot') || 0;
  let dev = store.get('deviceId', ''); // lets the tablet recognise this phone again
  if (!dev) { dev = Math.random().toString(36).slice(2, 12); store.set('deviceId', dev); }
  const status = (k, msg) => {
    $('rTitle').textContent = k === 'connected' ? 'Verbunden' : k === 'error' ? 'Nicht verbunden' : 'Verbinde …';
    $('rStatus').textContent = k === 'connected' ? 'Stell das Handy quer neben das Board. Das ganze Board soll das Bild füllen. Lass diese Seite offen.' : msg;
    document.body.dataset.link = k;
  };
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { status('error', 'Kamera braucht HTTPS. Öffne den Link über https://'); return; }
    try {
      stream?.getTracks().forEach((t) => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } } });
      $('vPhone').srcObject = stream; $('vPhone').play().catch(() => {});
      $('rStart').classList.add('hidden');
      keepAwake();
      if (client) client.replaceStream(stream);
      else client = new PairClient(code, stream, { onStatus: status, slot, dev });
      // the phone stops the camera on its own sometimes (screen lock, other app): start it again
      stream.getVideoTracks()[0]?.addEventListener('ended', () => setTimeout(start, 500));
    } catch (e) { status('error', 'Kein Kamerazugriff: ' + e.name); }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    keepAwake();
    if (!stream || stream.getVideoTracks().every((t) => t.readyState === 'ended')) start();
    else client?.checkAlive();
  });
  $('rStart').onclick = start;
  $('rFlip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; start(); };
  // Peer library is loaded with defer; wait for it
  for (let i = 0; i < 40 && typeof Peer === 'undefined'; i++) await sleep(100);
  start();
}

// =====================================================================
// ONLINE GAMES
// =====================================================================
let net = null, lastTurnSent = '', onlinePid = null;
const netSend = (m) => net?.send(m);
const onlineUrl = (code) => `${location.origin}${location.pathname}?online=${code}`;
function qrSvg(text) { try { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch { return ''; } }
// what the guest sees: the remote flag flips, the host's account ids are not shared
function guestView(m) {
  const c = JSON.parse(JSON.stringify(m));
  c.settings.players = c.settings.players.map((p) => ({ ...p, pid: null, remote: !p.remote }));
  c.online = { role: 'guest', code: m.online.code };
  delete c.saved;
  return c;
}
function startOnlineHost(cfg, me) {
  const code = onlineCode(), url = onlineUrl(code);
  net?.destroy();
  modal(`<h2>Online-Spiel</h2><p>Schick deinem Gegner diesen Link. Er öffnet ihn, wählt oder erstellt seinen Account und tritt bei. Das Spiel startet automatisch.</p>
    <div class="invite"><div class="qrbox">${qrSvg(url)}</div><div><p class="code">${code}</p><p class="hint small">${esc(url)}</p>
    <div class="actions"><button class="primary" id="olShare">Link teilen</button><button class="ghost" id="olCopy">Kopieren</button></div></div></div>
    <p class="calstep" id="olStatus">Raum wird geöffnet …</p><div class="actions"><button class="ghost" id="olCancel">Abbrechen</button></div>`, () => {
    $('olShare').onclick = () => shareUrl(url, 'Spiel Darts online gegen mich:');
    $('olCopy').onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Link kopiert'), () => toast(url));
    $('olCancel').onclick = () => { net?.destroy(); net = null; closeModal(); };
  });
  net = new OnlineHost(code, {
    onStatus: (k, msg) => { const el = $('olStatus'); if (el) el.textContent = msg; if (k === 'lost') toast(msg, 3000); setOnlineBadge(k); },
    onMsg: (m) => onlineMsg(m, { cfg, me, code }),
  });
}
function onlineRematch() {
  const s = match.settings, code = match.online.code;
  match = newMatch({ ...s, firstStarter: (s.firstStarter + 1) % s.players.length });
  match.online = { role: 'host', code };
  turn = []; remoteTurn = []; saveMatch();
  netSend({ t: 'start', match: guestView(match) });
  show('game');
}
function onlineMsg(m, ctx) {
  const role = match?.online?.role || (ctx ? 'host' : 'guest');
  if (m.t === 'hello' && role === 'host') {
    if (match?.online?.code === (ctx?.code || net.code) && !st.over) { netSend({ t: 'sync', match: guestView(match) }); toast(`${m.name} ist wieder da`); return; }
    const me = ctx.me, cfg = ctx.cfg;
    let starter = cfg.starter ?? 0; if (starter < 0 || starter > 1) starter = Math.floor(Math.random() * 2);
    match = newMatch({
      start: cfg.start, out: cfg.out, in: cfg.in, legs: cfg.legs, sets: cfg.sets, firstStarter: starter,
      players: [{ name: slotName(me, 0), pid: me.type === 'profile' ? me.pid : null }, { name: String(m.name || 'Gegner').slice(0, 18), remote: true }],
    });
    match.online = { role: 'host', code: ctx.code };
    st = replay(match);
    turn = []; remoteTurn = []; typed = ''; saveMatch();
    netSend({ t: 'start', match: guestView(match) });
    closeModal(); show('game');
    say(`Online-Spiel gegen ${m.name}. Game on.`);
    return;
  }
  if ((m.t === 'start' || m.t === 'sync') && role === 'guest') {
    match = m.match;
    const mine = match.settings.players.find((p) => !p.remote);
    if (mine) mine.pid = onlinePid;
    st = replay(match); turn = []; remoteTurn = []; saveMatch();
    closeModal(); show('game');
    if (m.t === 'start') say('Online-Spiel. Game on.');
    return;
  }
  if (!match?.online) return;
  if (m.t === 'visit') { if (isRemoteTurn()) commitVisit(m.v, true); else netSend({ t: 'sync', match: role === 'host' ? guestView(match) : match }); }
  else if (m.t === 'turn') { remoteTurn = m.throws || []; render(); }
  else if (m.t === 'undo') { const v = undo(match); if (v) { saveMatch(); toast(`Gegner: Rückgängig (${v.bust ? 'Bust' : v.total})`); } render(); }
  else if (m.t === 'quit') { saveStats(false); toast('Dein Gegner hat das Spiel beendet', 3500); closeModal(); match = null; store.del('match'); show('home'); }
  else if (m.t === 'rematch' && role === 'host') { closeModal(); onlineRematch(); toast('Revanche!'); }
}
// live darts of the current turn for the opponent's screen
function sendLiveTurn() {
  if (!match?.online || isRemoteTurn()) return;
  const k = JSON.stringify(turn.map((d) => d.throw));
  if (k !== lastTurnSent) { lastTurnSent = k; netSend({ t: 'turn', throws: turn.map((d) => d.throw) }); }
}
function setOnlineBadge(k) { document.body.dataset.online = k || ''; }
// Guest: join screen (?online=CODE)
function onlineJoin(code) {
  show('onlineScr');
  let sel = store.get('dashPid', players()[0]?.id || '') || 'g';
  const draw = () => {
    const ps = players();
    $('onSub').textContent = `Du wurdest zu einem Dart-Duell eingeladen (Raum ${code}). Wähle deinen Spieler oder leg einen neuen an. Deine Statistik wird auf diesem Gerät gespeichert.`;
    $('onTiles').innerHTML = ps.map((p) => `<button type="button" class="tile ${sel === p.id ? 'on' : ''}" data-p="${p.id}"><i class="av" style="background:${p.color}">${esc(p.name[0])}</i><b>${esc(p.name)}</b></button>`).join('') +
      `<button type="button" class="tile ${sel === 'g' ? 'on' : ''}" data-p="g"><i class="av ghost">G</i><b>Gast</b></button><button type="button" class="tile add" data-p="new"><i class="av ghost">+</i><b>Neuer Spieler</b></button>` +
      (sel === 'g' ? `<input id="onGuest" class="guestname" maxlength="18" placeholder="Dein Name" value="${esc(store.get('guestName', ''))}">` : '');
  };
  draw();
  $('onTiles').onclick = (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    if (b.dataset.p === 'new') return askName((p) => { sel = p.id; draw(); });
    sel = b.dataset.p; draw();
  };
  $('onJoin').onclick = () => {
    const name = sel === 'g' ? ($('onGuest')?.value.trim() || 'Gast') : player(sel)?.name;
    if (sel === 'g') store.set('guestName', name);
    onlinePid = sel === 'g' ? null : sel;
    store.set('onlineGuest', { code, pid: onlinePid, name });
    $('onJoin').disabled = true;
    connectGuest(code, name);
  };
}
function connectGuest(code, name) {
  net?.destroy();
  net = new OnlineGuest(code, {
    onOpen: () => netSend({ t: 'hello', name }),
    onStatus: (k, msg) => { const el = $('onStatus'); if (el) el.textContent = k === 'connected' ? 'Verbunden – warte auf den Spielstart …' : msg; if (k === 'lost' && screen === 'game') toast(msg, 3000); setOnlineBadge(k); },
    onMsg: (m) => onlineMsg(m),
  });
}
// after a reload: reconnect a running online match
function resumeOnline() {
  if (!match?.online || st.over) return;
  if (match.online.role === 'host') {
    net = new OnlineHost(match.online.code, { onStatus: (k, msg) => { setOnlineBadge(k); if (k !== 'ready') toast(msg, 2500); }, onMsg: (m) => onlineMsg(m, { code: match.online.code }) });
  } else {
    const g = store.get('onlineGuest', {}); onlinePid = g.pid || null;
    const mine = match.settings.players.find((p) => !p.remote);
    connectGuest(match.online.code, mine?.name || g.name || 'Gast');
  }
}

// =====================================================================
// TV VIEW
// =====================================================================
function tvState() {
  if (!match) return { idle: true };
  st = st || replay(match);
  const S = st.settings, tvv = turnVisit();
  const list = isRemoteTurn() ? remoteTurn : turn.map((d) => d.throw);
  return {
    info: `${S.start} · ${S.out === 'double' ? 'Double Out' : S.out === 'master' ? 'Master Out' : 'Single Out'} · Leg ${st.legIdx + 1}${S.sets ? ' · First to ' + S.sets + ' Sets' : ' · First to ' + S.legs}`,
    sets: !!S.sets, over: st.over, winner: st.over ? st.players[st.winner].name : null,
    turn: list.map((t) => label(t)), pos: turn.map((d) => d.pos || null),
    total: tvv ? (tvv.bust ? 'BUST' : tvv.total) : null,
    players: st.players.map((p, i) => {
      const active = i === st.current && !st.over;
      let rest = p.rest, left = 3;
      if (active && tvv) { rest = tvv.bust ? p.rest : p.rest - tvv.total; left = 3 - list.length; }
      const r = rest <= 170 && left > 0 ? checkouts(rest, left, S.out, 1)[0] : null;
      const col = S.players[i].pid ? player(S.players[i].pid)?.color : null;
      return { name: p.name, color: col, active, rest, legs: p.legs, sets: p.sets, legAvg: legAvg(p.stats), avg: avg(p.stats), last: p.lastVisit ? (p.lastVisit.bust ? 'Bust' : p.lastVisit.total) : '–', route: r ? r.darts.map((d) => ({ l: label(d), d: d.m === 2 })) : [] };
    }),
  };
}
function renderTV(s) {
  const side = $('tvSide');
  if (!s || s.idle) { side.innerHTML = '<div class="tvidle"><h2>Dartapp</h2><p>Warte auf ein Spiel …</p></div>'; return; }
  const n = s.players.length;
  side.innerHTML = `<div class="tvinfo">${esc(s.info)}</div>` + s.players.map((p) => `<div class="tvp ${p.active ? 'on' : ''} n${n}">
      <div class="tvph"><span class="tvname">${p.color ? `<i class="av" style="background:${p.color}">${esc(p.name[0])}</i>` : ''}${esc(p.name)}</span><span class="tvtally">${s.sets ? `<b>${p.sets}</b><small>Sets</small>` : ''}<b>${p.legs}</b><small>Legs</small></span></div>
      <div class="tvrest">${p.rest}</div>
      <div class="tvroute">${p.active ? p.route.map((r) => `<span class="${r.d ? 'd' : ''}">${esc(r.l)}</span>`).join('') : ''}</div>
      <div class="tvstats"><span>Leg Ø <b>${fmt(p.legAvg)}</b></span><span>Match Ø <b>${fmt(p.avg)}</b></span><span>Letzte <b>${p.last}</b></span></div>
    </div>`).join('') +
    `<div class="tvturn">${[0, 1, 2].map((i) => `<span class="${s.turn[i] ? 'f' : ''}">${s.turn[i] ? esc(s.turn[i]) : ''}</span>`).join('')}<em>${s.total ?? ''}</em></div>` +
    (s.over ? `<div class="tvwin">${esc(s.winner)} gewinnt!</div>` : '');
  // board fallback (no video): show the current darts on a board
  const marks = $('tvBoard').querySelector('.marks');
  if (marks) marks.innerHTML = (s.pos || []).filter(Boolean).map((p) => `<circle cx="${p.x}" cy="${-p.y}" r="7" fill="#2bd4ff" stroke="#000" stroke-width="2"/>`).join('');
}
function tvVideo(stream) {
  const v = $('tvVideo');
  if (stream) { if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); } }
  else v.srcObject = null;
  $('tvBoard').classList.toggle('hidden', !!stream);
}
const bestStream = () => cams.remote.stream || cams.remote2.stream || cams.local.stream || null;
let tvLocal = false;
function openTvLocal() {
  tvLocal = true; document.body.classList.add('tvmode'); show('tvScr');
  tvVideo(bestStream()); renderTV(tvState());
  document.documentElement.requestFullscreen?.().catch(() => {});
}
$('tvExit').onclick = () => { tvLocal = false; document.body.classList.remove('tvmode'); if (document.fullscreenElement) document.exitFullscreen?.(); show(match && !st.over ? 'game' : 'home'); };
function openTvDialog() {
  const code = pairCode(), url = `${location.origin}${location.pathname}?tv=${code}`;
  modal(`<h2>Auf dem Fernseher zeigen</h2>
    <div class="tvopts">
      <article class="card"><h3>1 · Dieses Gerät spiegeln</h3><p class="hint">Bildschirm per AirPlay, Chromecast oder HDMI auf den Fernseher bringen und hier die TV-Ansicht öffnen.</p><button class="primary" id="tvHere">TV-Ansicht öffnen</button></article>
      <article class="card"><h3>2 · Fernseher oder Laptop als Anzeige</h3><p class="hint">Im Browser des Fernsehers (oder eines Laptops am Fernseher) diesen Link öffnen. Kamerabild und Spielstand kommen live vom Tablet.</p>
        <div class="invite"><div class="qrbox">${qrSvg(url)}</div><div><p class="code">${code}</p><p class="hint small">${esc(url)}</p><button class="ghost" id="tvCopy">Link kopieren</button><p class="hint" id="tvCount">${host?.tvs?.size ? host.tvs.size + ' Anzeige verbunden' : 'Noch keine Anzeige verbunden'}</p></div></div></article>
    </div><div class="actions"><button class="ghost" id="tvClose">Schließen</button></div>`, () => {
    $('tvHere').onclick = () => { closeModal(); openTvLocal(); };
    $('tvCopy').onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Link kopiert'), () => toast(url));
    $('tvClose').onclick = closeModal;
  });
}
// called after every render: push state to TV(s) and the online opponent
let tvTimer = null;
function afterRender() {
  sendLiveTurn();
  clearTimeout(tvTimer);
  tvTimer = setTimeout(() => {
    const s = tvState();
    if (tvLocal && screen === 'tvScr') renderTV(s);
    if (host?.tvs?.size) host.broadcast({ t: 'state', s });
  }, 60);
}
function onTvConnected(conn) {
  try { conn.send({ t: 'state', s: tvState() }); } catch {}
  host.callTv(conn, bestStream());
  toast('Fernseher verbunden');
}
function refreshTvStreams() { if (host?.tvs) for (const c of host.tvs) host.callTv(c, bestStream()); if (tvLocal) tvVideo(bestStream()); }
// TV device mode (?tv=CODE)
function tvRemoteMode(code) {
  document.body.classList.add('tvmode', 'tvremote'); show('tvScr');
  renderTV({ idle: true });
  const go = () => new TvClient(code, {
    onState: (m) => m?.t === 'state' && renderTV(m.s),
    onStream: (s) => tvVideo(s),
    onStatus: (k, msg) => { if (k !== 'connected') $('tvSide').querySelector('.tvidle p') && ($('tvSide').querySelector('.tvidle p').textContent = msg); },
  });
  (async () => { for (let i = 0; i < 50 && typeof Peer === 'undefined'; i++) await sleep(100); go(); keepAwake(); })();
}

// test hook (used by the automated browser tests)
window.dartDebug = { camLog, cams, trackCam, ai, learner, finalizeGroup, setMode: (m) => setMode(m) };

// =====================================================================
// BOOT
// =====================================================================
renderNums();
$('tvBoard').innerHTML = boardSVG();
document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.mode === mode));
['total', 'darts', 'auto'].forEach((x) => $('pane-' + x).classList.toggle('hidden', x !== mode));
renderCamStrip();
if (params.get('cam')) remoteMode(clean(params.get('cam')));
else if (params.get('tv')) tvRemoteMode(clean(params.get('tv')));
else {
  const oc = params.get('online') && clean(params.get('online'));
  (async () => { for (let i = 0; i < 50 && typeof Peer === 'undefined'; i++) await sleep(100);
    if (oc && !(match?.online?.code === oc && !st.over)) onlineJoin(oc); else resumeOnline(); })();
  if (oc) window.history.replaceState(null, '', location.pathname);
  if (match && !st.over && !oc) { show('game'); maybeBot(); } else if (!oc) show('home');
  addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  (async () => { for (let i = 0; i < 50 && typeof Peer === 'undefined'; i++) await sleep(100); if (!host && typeof Peer !== 'undefined') startHost(); })();
}
// Service worker + "new version" hint (a running game is saved, so reloading is safe)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const hadController = !!navigator.serviceWorker.controller;
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'activated' && hadController) {
          const t = $('toast'); t.innerHTML = 'Neue Version geladen <button class="linkbtn" id="swReload">Neu laden</button>'; t.classList.add('show');
          $('swReload').onclick = () => location.reload();
          clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 15000);
        }
      });
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
