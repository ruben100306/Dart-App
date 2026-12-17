import { boardSVG, svgPointToBoard, segmentAt, label, val, MISS, R, ORDER } from './board.js';
import { checkouts, minDarts } from './checkout.js';
import { newMatch, replay, addVisit, undo, visitFromDarts, visitFromTotal, avg, avgF9 } from './game.js';
import { LEVELS, levelById, botDart } from './bot.js';
import { Detector, calibrationMatrices, apply, CAL_TARGETS } from './vision.js';
import { Learner } from './learn.js';
import { pairCode, newPairCode, remoteUrl, PairHost, PairClient } from './pair.js';

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { const v = localStorage.getItem('dartapp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('dartapp.' + k, JSON.stringify(v)); } catch {} },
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

const learner = new Learner();
const params = new URLSearchParams(location.search);

// ---------- screens ----------
const SCREENS = ['home', 'game', 'cams', 'model', 'remote'];
let screen = 'home';
function show(name) {
  screen = name;
  SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== name));
  $('navCams').classList.toggle('on', name === 'cams');
  $('navModel').classList.toggle('on', name === 'model');
  if (name === 'model') renderModel();
  if (name === 'cams') renderCams();
  if (name === 'game') { render(); keepAwake(); }
  if (name === 'home') renderHome();
}
$('goHome').onclick = () => (match && !st.over && screen !== 'game' ? show('game') : show('home'));
$('navCams').onclick = () => show('cams');
$('navModel').onclick = () => show('model');
$('navFull').onclick = () => {
  const d = document;
  if (!d.fullscreenElement) d.documentElement.requestFullscreen?.().catch(() => {}); else d.exitFullscreen?.();
};
let wakeLock = null;
async function keepAwake() { try { if (!wakeLock) { wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => (wakeLock = null)); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (screen === 'game' || screen === 'remote')) keepAwake(); });

// ---------- caller (speech) ----------
let opts = store.get('opts', { caller: true, autoConfirm: true });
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
// SETUP
// =====================================================================
let botLevel = store.get('botLevel', 3);
function renderHome() {
  const s = store.get('setup', null);
  if (s) {
    const setRadio = (name, v) => { const el = document.querySelector(`input[name=${name}][value="${v}"]`); if (el) el.checked = true; };
    setRadio('start', [301, 501, 701].includes(s.start) ? s.start : 'custom');
    if (![301, 501, 701].includes(s.start)) $('customStart').value = s.start;
    setRadio('out', s.out); setRadio('in', s.in); setRadio('p2', s.p2type || 'human');
    $('legs').value = s.legs; $('sets').value = s.sets;
    $('p1name').value = s.p1 || 'Spieler 1'; $('p2name').value = s.p2 || 'Spieler 2';
  }
  $('optCaller').checked = opts.caller; $('optAutoConfirm').checked = opts.autoConfirm;
  $('customStart').classList.toggle('hidden', document.querySelector('input[name=start]:checked').value !== 'custom');
  $('resumeBtn').classList.toggle('hidden', !(match && !st.over));
  renderBotBox();
}
function renderBotBox() {
  const isBot = document.querySelector('input[name=p2]:checked').value === 'bot';
  $('botBox').classList.toggle('hidden', !isBot);
  $('botLevels').innerHTML = LEVELS.map((l) => `<button type="button" data-l="${l.id}" class="${l.id === botLevel ? 'on' : ''}"><b>${l.id}</b><small>${esc(l.name)}</small></button>`).join('');
  const L = levelById(botLevel);
  $('botHint').textContent = `Stufe ${L.id} · ${L.name}: wirft im Schnitt etwa ${L.avg} Punkte pro Aufnahme und checkt mit Fehlern wie ein echter Spieler.`;
  if (isBot && /^Spieler 2$|^KI[ -]/.test($('p2name').value)) $('p2name').value = 'KI-Bot';
}
$('botLevels').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; botLevel = +b.dataset.l; store.set('botLevel', botLevel); renderBotBox(); };
$('setup').addEventListener('change', (e) => {
  if (e.target.name === 'start') $('customStart').classList.toggle('hidden', e.target.value !== 'custom');
  if (e.target.name === 'p2') { if (e.target.value === 'human' && /^KI[ -]/.test($('p2name').value)) $('p2name').value = 'Spieler 2'; renderBotBox(); }
});
$('setup').addEventListener('submit', (e) => {
  e.preventDefault();
  const sv = document.querySelector('input[name=start]:checked').value;
  const start = sv === 'custom' ? Math.max(21, Math.min(9999, parseInt($('customStart').value) || 501)) : +sv;
  const p2type = document.querySelector('input[name=p2]:checked').value;
  const s = {
    start, out: document.querySelector('input[name=out]:checked').value, in: document.querySelector('input[name=in]:checked').value,
    legs: Math.max(1, parseInt($('legs').value) || 1), sets: Math.max(0, parseInt($('sets').value) || 0),
    p1: $('p1name').value.trim() || 'Spieler 1', p2: $('p2name').value.trim() || (p2type === 'bot' ? 'KI-Bot' : 'Spieler 2'), p2type,
  };
  store.set('setup', s);
  opts = { caller: $('optCaller').checked, autoConfirm: $('optAutoConfirm').checked };
  store.set('opts', opts);
  match = newMatch({
    start: s.start, out: s.out, in: s.in, legs: s.legs, sets: s.sets, firstStarter: $('p2starts').checked ? 1 : 0,
    players: [{ name: s.p1 }, { name: s.p2, bot: p2type === 'bot' ? botLevel : null }],
  });
  turn = []; typed = '';
  saveMatch();
  setMode($('optAuto').checked ? 'auto' : mode);
  show('game');
  say(`${s.start}. Game on. ${match.settings.players[match.settings.firstStarter].name} beginnt.`);
  maybeBot();
});
$('resumeBtn').onclick = () => show('game');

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
const isBotTurn = () => !!(match && !st.over && curPlayer().bot);
function turnVisit() { return turn.length ? visitFromDarts(st, turn.map((d) => d.throw)) : null; }

function render() {
  if (!match) return;
  st = replay(match);
  const S = st.settings, tv = turnVisit();
  $('scoreboard').innerHTML = st.players.map((p, i) => {
    const active = i === st.current && !st.over;
    let rest = p.rest, dartsLeft = 3;
    if (active && tv) { rest = tv.bust ? p.rest : p.rest - tv.total; dartsLeft = 3 - turn.length; }
    const routes = rest <= 180 && dartsLeft > 0 ? checkouts(rest, dartsLeft, S.out, 2) : [];
    let routeHtml;
    if (!p.opened && S.in === 'double') routeHtml = '<span class="none">Double zum Starten</span>';
    else if (routes.length) routeHtml = routes[0].darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('');
    else routeHtml = rest <= 170 && rest > 1 ? `<span class="none">Kein Finish mit ${dartsLeft} Dart${dartsLeft > 1 ? 's' : ''}</span>` : '<span class="none">&nbsp;</span>';
    const alt = routes[1] ? `<div class="route alt">${routes[1].darts.map((d) => `<span>${label(d)}</span>`).join('')}</div>` : '';
    const lv = p.lastVisit;
    const last = lv ? (lv.bust ? 'Bust' : lv.total) : '–';
    const tag = p.bot ? `<small>KI · ${esc(levelById(p.bot).name)}</small>` : '';
    return `<article class="pl ${active ? 'active' : ''}" data-i="${i}">
      <div class="head"><div class="name">${esc(p.name)}${tag}</div>
        <div class="tally">${S.sets ? `<span class="pill">${p.sets}<small>Sets</small></span>` : ''}<span class="pill">${p.legs}<small>Legs</small></span></div></div>
      <div class="rest">${rest}</div>
      <div class="route">${routeHtml}</div>${active ? alt : ''}
      <div class="stats"><div><b>${fmt(avg(p.stats))}</b>Average</div><div><b>${p.stats.legDarts}</b>Darts</div><div><b>${last}</b>Letzte</div></div>
      ${active && botBusy ? '<div class="botthink">KI wirft …</div>' : ''}
    </article>`;
  }).join('') + `<div class="legline">${S.start} · ${S.out === 'double' ? 'Double Out' : S.out === 'master' ? 'Master Out' : 'Single Out'} · Leg ${st.legIdx + 1} · First to ${S.legs} Leg${S.legs > 1 ? 's' : ''}${S.sets ? ` · First to ${S.sets} Sets` : ''}</div>`;
  renderSlots(tv);
  renderTyped();
  $('undoBtn').disabled = botBusy || (!turn.length && !match.legs.some((l) => l.visits.length));
  document.querySelectorAll('.inputs button').forEach((b) => (b.disabled = isBotTurn()));
  renderAutoStatus();
}
function renderSlots(tv) {
  let h = '';
  for (let i = 0; i < 3; i++) {
    const d = turn[i];
    if (d) h += `<button class="slot f ${d.source === 'cam' ? 'cam' : ''} ${d.corrected ? 'fixed' : ''}" data-i="${i}">${label(d.throw)}</button>`;
    else h += `<div class="slot"></div>`;
  }
  if (tv) h += `<div class="slot total">${tv.bust ? 'BUST' : tv.total}</div>`;
  $('slots').innerHTML = h;
}
$('slots').onclick = async (e) => {
  const b = e.target.closest('.slot.f'); if (!b || isBotTurn()) return;
  const i = +b.dataset.i, d = turn[i];
  const r = await openPicker({ pos: d.pos, title: `Dart ${i + 1} korrigieren`, allowDelete: true });
  if (!r) return;
  if (r.action === 'delete') { if (d.obs) learner.phantom(d.obs.map((o) => o.cam)); turn.splice(i, 1); }
  else if (r.action === 'miss') { d.throw = { ...MISS }; d.noLearn = true; d.corrected = true; }
  else { d.throw = r.throw; d.pos = r.pos; d.corrected = true; }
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
const QUICK = [26, 41, 45, 60, 81, 85, 100, 121, 140, 180];
$('keypad').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('') + `<button data-k="bk" class="bk">⌫</button><button data-k="0">0</button><button data-k="ok" class="ok">OK</button>`;
$('quick').innerHTML = QUICK.map((n) => `<button data-q="${n}">${n}</button>`).join('') + `<button class="wide" data-q="rest">Check-out (Rest)</button>`;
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
  const d = $('typed').parentElement;
  d.classList.toggle('err', !!err);
  $('typedHint').textContent = err || (match && !st.over ? `${curPlayer().name} wirft · Rest ${curPlayer().rest}` : '');
}
async function submitTotal(total) {
  if (!match || st.over || isBotTurn()) return;
  let v = visitFromTotal(st, total);
  if (v.error) { renderTyped(v.error); return; }
  if (v.finish && v.minDarts < 3) {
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

// ----- per-dart input -----
function renderNums() {
  const nums = [...Array(20)].map((_, i) => i + 1);
  $('nums').innerHTML = nums.map((n) => `<button data-n="${n}">${mult === 3 ? 'T' : mult === 2 ? 'D' : ''}${n}</button>`).join('') +
    `<button data-n="25" class="sp">${mult >= 2 ? 'Bull' : '25'}</button><button data-n="0" class="sp">Miss</button><button data-n="board" class="sp">Board</button><button data-n="bk" class="bkd">⌫</button>`;
}
$('mult').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  mult = +b.dataset.m; document.querySelectorAll('#mult button').forEach((x) => x.classList.toggle('on', x === b)); renderNums();
};
$('nums').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b || isBotTurn() || !match || st.over) return;
  const n = b.dataset.n;
  if (n === 'bk') { turn.pop(); return render(); }
  let t;
  if (n === 'board') { const r = await openPicker({ title: 'Treffer antippen' }); if (!r) return; t = r.action === 'set' ? r.throw : { ...MISS }; }
  else if (n === '0') t = { ...MISS };
  else if (n === '25') t = { m: Math.min(mult, 2), n: 25 };
  else t = { m: mult, n: +n };
  if (mult !== 1) { mult = 1; document.querySelectorAll('#mult button').forEach((x) => x.classList.toggle('on', x.dataset.m === '1')); renderNums(); }
  turn.push({ throw: t, source: 'manual' });
  afterDart();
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
  let v = visitFromDarts(st, throws);
  if (!v.bust && !v.finish) { while (throws.length < 3) throws.push({ ...MISS }); v = visitFromDarts(st, throws); }
  // training data from camera darts
  if (turn.some((d) => d.obs)) for (const c of Object.values(cams)) if (c.det.dirPrior) learner.cam(c.id).dir = { ...c.det.dirPrior };
  for (const d of turn) if (d.obs?.length && !d.noLearn && d.pos) learner.learn(d.obs, d.pos, !!d.corrected);
  turn = [];
  commitVisit(v);
}
function commitVisit(v) {
  const name = curPlayer().name;
  st = addVisit(match, v);
  saveMatch();
  lastCommit = Date.now();
  if (v.bust) say('Überworfen'); else if (v.total === 180) say('Hundertachtzig!'); else if (!v.finish) say(String(v.total));
  render();
  document.querySelector('.pl.active')?.classList.add('flash');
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
  if (v) { saveMatch(); toast(`Rückgängig: ${v.bust ? 'Bust' : v.total} von ${st.players[v.p].name}`); }
  render();
  if (isBotTurn()) { // don't let the bot immediately rethrow over an undo; undo its visit too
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
  if (!isBotTurn() || botBusy) return;
  botBusy = true; turn = []; render();
  await sleep(900);
  const level = curPlayer().bot, out = st.settings.out;
  try {
    for (let i = 0; i < 3; i++) {
      if (!match || screen === 'home') break;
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
  }
  if (match && turn.length) commitTurn();
}

// ----- stats & winner -----
function statsTable() {
  const P = st.players;
  const row = (lbl, f) => `<tr><td>${lbl}</td>${P.map((p) => `<td>${f(p.stats, p)}</td>`).join('')}</tr>`;
  return `<table class="stable"><thead><tr><th></th>${P.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>
    ${row('Average', (s) => fmt(avg(s), 2))}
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
$('statsBtn').onclick = () => { if (!match) return; modal(`<h2>Statistik</h2>${statsTable()}<div class="actions"><button class="ghost" id="mAbort">Spiel beenden</button><button class="primary" id="mClose">Schließen</button></div>`, () => {
  $('mClose').onclick = closeModal;
  $('mAbort').onclick = () => { closeModal(); match = null; store.del('match'); show('home'); };
}); };
function showWinner() {
  const w = st.players[st.winner];
  const score = st.settings.sets ? st.players.map((p) => p.sets).join(' : ') + ' Sets' : st.players.map((p) => p.legs).join(' : ') + ' Legs';
  modal(`<div class="winner"><h2>Spiel vorbei</h2><div class="big">${esc(w.name)}</div><p>gewinnt ${score}</p></div>${statsTable()}
    <div class="actions"><button class="ghost" id="wHome">Neues Spiel</button><button class="primary" id="wRematch">Revanche</button></div>`, () => {
    $('wHome').onclick = () => { closeModal(); show('home'); };
    $('wRematch').onclick = () => {
      closeModal();
      const s = match.settings;
      match = newMatch({ ...s, firstStarter: (s.firstStarter + 1) % s.players.length });
      turn = []; saveMatch(); show('game'); maybeBot();
    };
  });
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
  local: { id: 'local', name: 'Kamera 1', video: $('vLocal'), ov: $('ovLocal'), st: $('stLocal'), stream: null, det: new Detector(), hits: [] },
  remote: { id: 'remote', name: 'Handy', video: $('vRemote'), ov: $('ovRemote'), st: $('stRemote'), stream: null, det: new Detector(), hits: [] },
};
for (const c of Object.values(cams)) {
  const pts = store.get('cal.' + c.id, null);
  if (pts) { c.cal = calibrationMatrices(pts); c.calPts = pts; c.det.setCalibration(c.cal); }
}
syncSensitivity();
function syncSensitivity() {
  for (const c of Object.values(cams)) { const lc = learner.cam(c.id); c.det.sensitivity = lc.sensitivity; if (lc.dir && !c.det.dirPrior) c.det.dirPrior = { ...lc.dir }; }
  $('sens').value = Math.round(learner.cam('local').sensitivity * 100);
}
$('sens').oninput = (e) => { for (const c of Object.values(cams)) { learner.cam(c.id).sensitivity = e.target.value / 100; } learner.save(); syncSensitivity(); };
const activeCams = () => Object.values(cams).filter((c) => c.stream && c.cal);
function setCamStatus(c, txt, cls = '') { c.st.textContent = txt; c.st.className = 'status ' + cls; $('camDot').classList.toggle('on', Object.values(cams).some((x) => x.stream)); }

async function listCams() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const sel = $('camSelect'), saved = store.get('camDevice', '');
    sel.innerHTML = `<option value="">Rückkamera (Standard)</option>` + devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Kamera ' + (i + 1))}</option>`).join('');
    if (saved && devs.some((d) => d.deviceId === saved)) sel.value = saved;
  } catch {}
}
async function startLocal() {
  const c = cams.local;
  if (!navigator.mediaDevices?.getUserMedia) { setCamStatus(c, 'Kamera braucht HTTPS oder localhost', 'err'); return; }
  stopLocal();
  const id = $('camSelect').value;
  try {
    c.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: 'environment' }), width: { ideal: 1280 }, height: { ideal: 720 } } });
    store.set('camDevice', id);
    c.video.srcObject = c.stream; await c.video.play().catch(() => {});
    setCamStatus(c, c.cal ? 'läuft · kalibriert' : 'läuft · bitte kalibrieren', c.cal ? 'ok' : '');
    c.det.resetReference();
    listCams(); ensureDetecting(); renderCamStrip();
  } catch (e) { setCamStatus(c, 'Kein Zugriff: ' + e.name, 'err'); }
}
function stopLocal() { const c = cams.local; c.stream?.getTracks().forEach((t) => t.stop()); c.stream = null; c.video.srcObject = null; setCamStatus(c, 'aus'); renderCamStrip(); }
$('camStart').onclick = startLocal;
$('camStop').onclick = stopLocal;
$('calLocal').onclick = () => calibrate(cams.local);
$('calRemote').onclick = () => calibrate(cams.remote);

// --- pairing (host) ---
let host = null;
function startHost() {
  host?.destroy();
  const code = pairCode();
  $('pairCode').textContent = code;
  const url = remoteUrl(code);
  $('pairLink').textContent = url;
  try {
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch { $('qr').textContent = 'QR nicht verfügbar'; }
  host = new PairHost(code, {
    onStream: async (s) => {
      const c = cams.remote; c.stream = s; c.video.srcObject = s; await c.video.play().catch(() => {});
      $('qrBox').classList.add('hidden'); c.det.resetReference();
      setCamStatus(c, c.cal ? 'verbunden · kalibriert' : 'verbunden · bitte kalibrieren', c.cal ? 'ok' : '');
      toast('Handy-Kamera verbunden'); ensureDetecting(); renderCamStrip();
    },
    onClose: () => { const c = cams.remote; c.stream = null; c.video.srcObject = null; $('qrBox').classList.remove('hidden'); setCamStatus(c, 'getrennt · wartet'); renderCamStrip(); },
    onStatus: (k, msg) => { if (!cams.remote.stream || k === 'connected') setCamStatus(cams.remote, msg, k === 'error' ? 'err' : k === 'connected' ? 'ok' : ''); },
  });
}
$('copyLink').onclick = () => navigator.clipboard?.writeText(remoteUrl(pairCode())).then(() => toast('Link kopiert'), () => toast(remoteUrl(pairCode())));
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
    <div class="actions"><button class="ghost" id="calSnap">Neues Bild</button><button class="ghost" id="calReset">Punkte löschen</button><button class="ghost" id="calCancel">Abbrechen</button><button class="primary" id="calSave" disabled>Speichern</button></div>`, () => {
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
      pts.forEach((p, i) => {
        ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 9 * s, 0, 7); ctx.lineWidth = 3 * s; ctx.strokeStyle = '#2bd4ff'; ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x * W, p.y * H, 2 * s, 0, 7); ctx.fillStyle = '#2bd4ff'; ctx.fill();
        ctx.font = `bold ${16 * s}px sans-serif`; ctx.fillText(['20', '6', '3', '11'][i], p.x * W + 12 * s, p.y * H - 10 * s);
      });
      $('calStep').textContent = pts.length < 4 ? `Tippe auf die Außenkante des Doppelrings: ${CAL_TARGETS[pts.length].name} (${pts.length + 1}/4)` : 'Passt das Gitter aufs Board? Punkte kannst du verschieben.';
      $('calSave').disabled = pts.length !== 4;
    };
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    cv.addEventListener('pointerdown', (e) => {
      const p = pos(e), r = cv.getBoundingClientRect();
      drag = pts.findIndex((q) => Math.hypot((q.x - p.x) * r.width, (q.y - p.y) * r.height) < 28);
      if (drag < 0 && pts.length < 4) { pts.push(p); drag = pts.length - 1; }
      cv.setPointerCapture(e.pointerId); draw();
    });
    cv.addEventListener('pointermove', (e) => { if (drag < 0) return; pts[drag] = pos(e); draw(); });
    cv.addEventListener('pointerup', () => (drag = -1));
    $('calSnap').onclick = () => { snap(); draw(); };
    $('calReset').onclick = () => { pts = []; draw(); };
    $('calCancel').onclick = closeModal;
    $('calSave').onclick = () => {
      const m = calibrationMatrices(pts);
      if (!m) { toast('Punkte ungültig'); return; }
      c.cal = m; c.calPts = pts; c.det.setCalibration(m); store.set('cal.' + c.id, pts);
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
  const list = Object.values(cams).filter((c) => c.stream);
  $('camStrip').innerHTML = list.length ? list.map((c) => `<div class="vid"><video data-c="${c.id}" playsinline muted autoplay></video><canvas class="ov" data-c="${c.id}"></canvas><span class="label">${esc(c.name)}${c.cal ? '' : ' · nicht kalibriert'}</span></div>`).join('')
    : `<div class="hint">Keine Kamera aktiv. Öffne <b>Kameras</b> oben, starte die Kamera und kalibriere sie.</div>`;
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

// --- detection loop ---
let loop = null, group = null, lastCommit = 0, lastMotion = 0, wasAuto = false;
function ensureDetecting() {
  if (loop) return;
  loop = setInterval(tick, 110);
}
function resetCams() { for (const c of Object.values(cams)) c.det.resetReference(); group = null; }
function tick() {
  const act = activeCams();
  const onCams = screen === 'cams';
  const autoOn = screen === 'game' && mode === 'auto' && match && !st.over && !isBotTurn() && $('modal').classList.contains('hidden');
  if (onCams) for (const c of Object.values(cams)) drawOverlay(c);
  if (screen === 'game' && mode === 'auto') drawStrip();
  if (autoOn && !wasAuto) resetCams();
  wasAuto = autoOn;
  if (!act.length || (!onCams && !autoOn)) { if (!act.length) { clearInterval(loop); loop = null; } return; }
  for (const c of act) {
    const ev = c.det.process(c.video);
    if (onCams && c.det.debug) $('camDebug').textContent = act.map((x) => `${x.name}: Bewegung ${(x.det.debug?.motion * 100 || 0).toFixed(2)}% · Änderung ${(x.det.debug?.change * 100 || 0).toFixed(2)}%`).join('  |  ');
    if (!ev) continue;
    if (ev.type === 'dart') {
      if (onCams) { c.hits.push({ x: ev.x, y: ev.y, t: Date.now() }); continue; }
      onCamDart(c, ev);
    } else if (ev.type === 'clear') {
      if (onCams) { c.hits = []; continue; }
      onCamClear();
    } else if (ev.type === 'motion') lastMotion = Date.now();
  }
}
function onCamDart(c, ev) {
  if (turn.length >= 3) return;
  const obs = { cam: c.id, x: ev.x, y: ev.y, ax: ev.ax, ay: ev.ay, conf: ev.conf };
  if (group && Date.now() - group.t < 900 && !group.obs.some((o) => o.cam === c.id)) { group.obs.push(obs); return; }
  group = { t: Date.now(), obs: [obs] };
  const g = group;
  setTimeout(() => {
    if (group !== g) { finalizeGroup(g); return; }
    group = null; finalizeGroup(g);
  }, activeCams().length > 1 ? 900 : 50);
}
function finalizeGroup(g) {
  if (turn.length >= 3 || !match || st.over || isBotTurn()) return;
  const f = learner.fuse(g.obs);
  if (!f) return;
  const t = segmentAt(f.x, f.y);
  turn.push({ throw: t, pos: { x: f.x, y: f.y }, obs: g.obs, source: 'cam' });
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
  if (!any) s = 'Keine Kamera aktiv. Oben unter „Kameras“ starten.';
  else if (!act.length) s = 'Kamera läuft, ist aber noch nicht kalibriert.';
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
function renderModel() {
  const s = learner.stats();
  $('mAcc').textContent = s.total ? Math.round(s.acc * 100) + ' %' : '–';
  $('mTotal').textContent = s.total;
  const errs = s.cams.filter((c) => c.samples);
  $('mErr').textContent = errs.length ? fmt(Math.min(...errs.map((c) => c.err)), 1) : '–';
  $('modelSub').textContent = s.total < 20
    ? 'Das Modell lernt aus jedem bestätigten und jedem korrigierten Dart. Nach etwa 50 bis 100 Darts pro Kamera merkst du den Unterschied deutlich.'
    : `Gelernt aus ${s.total} Darts. Korrekturen zählen stärker als Bestätigungen. Das Modell bleibt auf diesem Gerät gespeichert.`;
  $('mCurve').innerHTML = s.curve.length ? s.curve.map((a, i) => `<i style="height:${Math.max(2, a * 100)}%" title="Block ${i + 1}: ${Math.round(a * 100)} %"></i>`).join('') : '<p class="hint">Noch keine Daten. Spiele mit Autoscore, dann wächst hier die Kurve.</p>';
  $('mCams').innerHTML = s.cams.length ? s.cams.map((c) => `<div class="camrow"><div><b>${c.id === 'local' ? 'Kamera 1' : 'Handy'}</b><span>Kamera</span></div><div><b>${c.samples}</b><span>Beispiele</span></div><div><b>${fmt(c.err)} mm</b><span>Restfehler</span></div><div><b>${Math.round(c.sensitivity * 100)}</b><span>Empfindlichkeit</span></div><div><b>${c.misses} / ${c.phantoms}</b><span>Verpasst / Fehlalarme</span></div></div>`).join('') : '<p class="hint">Noch keine Kameradaten.</p>';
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
  document.querySelector('.top nav').classList.add('hidden');
  show('remote');
  let facing = 'environment', stream = null, client = null;
  const status = (k, msg) => { $('rStatus').textContent = msg; $('rStatus').style.color = k === 'error' ? '#ff9a9a' : k === 'connected' ? '#7be0a2' : ''; };
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { status('error', 'Kamera braucht HTTPS. Öffne den Link über https://'); return; }
    try {
      stream?.getTracks().forEach((t) => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } } });
      $('vPhone').srcObject = stream; $('vPhone').play().catch(() => {});
      $('rStart').classList.add('hidden');
      keepAwake();
      if (client) client.replaceStream(stream);
      else client = new PairClient(code, stream, { onStatus: status });
    } catch (e) { status('error', 'Kein Kamerazugriff: ' + e.name); }
  };
  $('rStart').onclick = start;
  $('rFlip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; start(); };
  // Peer library is loaded with defer; wait for it
  for (let i = 0; i < 40 && typeof Peer === 'undefined'; i++) await sleep(100);
  start();
}

// =====================================================================
// BOOT
// =====================================================================
renderNums();
document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.mode === mode));
['total', 'darts', 'auto'].forEach((x) => $('pane-' + x).classList.toggle('hidden', x !== mode));
renderCamStrip();
if (params.get('cam')) remoteMode(params.get('cam').toUpperCase().replace(/[^A-Z0-9]/g, ''));
else {
  if (match && !st.over) { show('game'); maybeBot(); } else show('home');
  (async () => { for (let i = 0; i < 50 && typeof Peer === 'undefined'; i++) await sleep(100); if (!host && typeof Peer !== 'undefined') startHost(); })();
}
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
