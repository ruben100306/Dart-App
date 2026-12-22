// Screen for Cricket / Cut-Throat / Shanghai / Half-It / Killer.
import { PARTY, CRICKET_NUMS, newParty, replayParty, botAim, mpr } from './party.js';
import { label } from './board.js';
import { throwAt, levelById } from './bot.js';
import { getJSON, setJSON } from './storage.js';

let ui = null, g = null, mult = 1, botBusy = false;
const KEY = 'dartapp.party';
export const partyResults = () => getJSON(KEY, []);
export const partyActive = () => { const s = g && replayParty(g); return !!(g && !s.over); };

export function initPartyUI(helpers) {
  ui = helpers;
  g = ui.store.get('partyGame', null);
  const { $ } = ui;
  $('party').addEventListener('click', onClick);
}

export function startParty(mode, players, starter) {
  if (starter < 0 || starter >= players.length) starter = Math.floor(Math.random() * players.length);
  g = newParty(mode, players, starter); mult = 1;
  save(); ui.show('party');
  ui.say(`${PARTY[mode].name}. Game on. ${players[starter].name} beginnt.`);
}
const save = () => ui.store.set('partyGame', g);

const marksSym = (m) => ['', '/', '✕', 'ⓧ'][Math.min(m, 3)];
export function renderParty() {
  const { $, esc } = ui;
  if (!g) { ui.show('home'); return; }
  const s = replayParty(g), cr = g.mode === 'cricket' || g.mode === 'cutthroat';
  const head = `<div class="ptop"><button class="ibtn" data-pa="home" aria-label="Zur Startseite, Spiel bleibt gespeichert"><svg class="i"><use href="#i-back"/></svg></button><h2>${esc(PARTY[g.mode].name)}</h2><span>${s.roundsTotal ? `Runde ${Math.min(s.round + 1, s.roundsTotal)} von ${s.roundsTotal}` : ''}${s.target ? ` · Ziel <b>${esc(s.target.label)}</b>` : ''}</span></div>`;
  let board;
  if (cr) {
    board = `<table class="crtab"><thead><tr><th></th>${s.P.map((p, i) => `<th class="${i === s.cur && !s.over ? 'on' : ''}">${esc(p.name)}<b>${p.score}</b><small>MPR ${mpr(p).toFixed(2).replace('.', ',')}</small></th>`).join('')}</tr></thead>
      <tbody>${CRICKET_NUMS.map((k) => { const closed = s.P.every((p) => p.marks[k] >= 3); return `<tr class="${closed ? 'closed' : ''}"><td class="num">${k === 25 ? 'Bull' : k}</td>${s.P.map((p, i) => `<td class="mk ${i === s.cur && !s.over ? 'on' : ''}">${marksSym(p.marks[k])}</td>`).join('')}</tr>`; }).join('')}</tbody></table>`;
  } else {
    board = `<div class="pcards n${s.P.length}">${s.P.map((p, i) => `<article class="pc ${i === s.cur && !s.over ? 'active' : ''} ${p.out ? 'out' : ''}">
      <div class="pcname">${esc(p.name)}${g.players[i].bot ? ' <small>KI</small>' : ''}</div>
      ${g.mode === 'killer' ? `<div class="pcbig">${p.num}</div><div class="pcsub">${p.out ? 'raus' : `${'❤'.repeat(p.lives)}${p.killer ? ' · <b>Killer</b>' : ' · eigenes Doppel D' + p.num + ' treffen'}`}</div>` : `<div class="pcbig">${p.score}</div><div class="pcsub">Punkte</div>`}
    </article>`).join('')}</div>`;
  }
  const visit = `<div class="pvisit">${[0, 1, 2].map((k) => `<span>${s.inVisit[k] ? label(s.inVisit[k]) : ''}</span>`).join('')}<em>${esc(s.P[s.cur]?.name || '')} wirft</em></div>`;
  const nums = cr ? [20, 19, 18, 17, 16, 15] : [...Array(20)].map((_, i) => i + 1);
  const pad = `<div class="ppad ${cr ? 'cr' : ''}">
    <div class="pmult"><button data-pm="2" class="${mult === 2 ? 'on' : ''}">Double</button><button data-pm="3" class="${mult === 3 ? 'on' : ''}">Triple</button></div>
    <div class="pnums">${nums.map((n) => `<button data-pn="${n}">${mult === 3 ? 'T' : mult === 2 ? 'D' : ''}${n}</button>`).join('')}<button data-pn="25" class="bull">${mult >= 2 ? 'Bull' : '25'}</button></div>
    <div class="pbot"><button data-pn="0" class="bmiss">Miss</button><button data-pa="undo" class="bback" ${g.darts.length ? '' : 'disabled'}>↶ Zurück</button><button data-pa="quit" class="ghost">Beenden</button></div></div>`;
  $('party').innerHTML = `${head}<div class="pgrid"><div>${board}${visit}</div>${pad}</div>`;
  const botTurn = g.players[s.cur]?.bot && !s.over;
  $('party').querySelectorAll('.ppad button').forEach((b) => { if (b.dataset.pa !== 'quit') b.disabled = botTurn || (b.dataset.pa === 'undo' && !g.darts.length); });
  if (s.over) finish(s);
  else if (botTurn) runBot();
}

function addDart(d) {
  const before = replayParty(g);
  if (before.over) return;
  g.darts.push(d); mult = 1; save();
  const s = replayParty(g);
  if (s.inVisit.length === 0 && !s.over) { // visit just ended
    const p = before.P[before.cur], pts = g.mode === 'cricket' || g.mode === 'cutthroat' ? null : s.P[before.cur].score - p.score;
    if (pts !== null && g.mode !== 'killer') ui.say(String(pts));
  }
  renderParty();
}

async function runBot() {
  if (botBusy) return; botBusy = true;
  try {
    const lvl = levelById(g.players[replayParty(g).cur].bot);
    for (let k = 0; k < 3; k++) {
      await new Promise((r) => setTimeout(r, 650));
      if (ui.screen() !== 'party') return;
      const s = replayParty(g); if (s.over || !g.players[s.cur].bot) break;
      const t = throwAt(botAim(g, s), lvl.sigma);
      g.darts.push(t.throw); save();
      const s2 = replayParty(g);
      ui.$('party').querySelector('.pvisit')?.replaceWith(Object.assign(document.createElement('div'), { className: 'pvisit', innerHTML: [0, 1, 2].map((i) => `<span>${s2.inVisit[i] ? label(s2.inVisit[i]) : ''}</span>`).join('') }));
      if (s2.over || s2.cur !== s.cur) break;
    }
  } finally { botBusy = false; }
  renderParty();
}

function finish(s) {
  if (g.saved) return showEnd(s);
  g.saved = true; save();
  const list = partyResults().filter((r) => r.id !== g.id);
  list.push({ id: g.id, date: Date.now(), mode: g.mode, players: g.players.map((p, i) => ({ pid: p.pid || null, name: p.name, score: s.P[i].score, mpr: Math.round(mpr(s.P[i]) * 100) / 100, won: i === s.winner })), rounds: s.round });
  setJSON(KEY, list);
  ui.say(`Game shot. ${s.P[s.winner].name} gewinnt`);
  showEnd(s);
}
function showEnd(s) {
  const { $, esc } = ui, w = s.P[s.winner], cr = g.mode === 'cricket' || g.mode === 'cutthroat';
  ui.modal(`<div class="winner"><h2>${esc(PARTY[g.mode].name)}</h2><div class="big">${esc(w.name)}</div><p>${w.shanghai ? 'Shanghai!' : 'gewinnt'}</p>
    <table class="ptable">${s.P.map((p) => `<tr><td>${esc(p.name)}</td><td><b>${g.mode === 'killer' ? (p.out ? 'raus' : '❤'.repeat(p.lives)) : p.score}</b></td>${cr ? `<td>MPR ${mpr(p).toFixed(2).replace('.', ',')}</td>` : ''}</tr>`).join('')}</table></div>
    <div class="actions"><button class="ghost" id="pHome">Start</button><button class="primary" id="pAgain">Revanche</button></div>`, () => {
    $('pHome').onclick = () => { ui.closeModal(); g = null; save(); ui.show('home'); };
    $('pAgain').onclick = () => { ui.closeModal(); startParty(g.mode, g.players, (g.starter + 1) % g.players.length); };
  });
}

function onClick(e) {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.pm) { mult = mult === +b.dataset.pm ? 1 : +b.dataset.pm; return renderParty(); }
  if (b.dataset.pn !== undefined) {
    const n = +b.dataset.pn;
    if (!n) return addDart({ m: 0, n: 0 });
    return addDart({ m: n === 25 ? Math.min(mult, 2) : mult, n });
  }
  if (b.dataset.pa === 'home') return ui.show('home');
  if (b.dataset.pa === 'undo') {
    // undo the last human dart (and bot darts after it)
    do { g.darts.pop(); } while (g.darts.length && g.players[replayParty(g).cur]?.bot);
    g.saved = false; save(); return renderParty();
  }
  if (b.dataset.pa === 'quit') {
    ui.modal(`<h2>Spiel beenden?</h2><p>Dieses Spiel wird nicht gewertet.</p><div class="actions"><button class="ghost" id="pqNo">Weiterspielen</button><button class="danger" id="pqYes">Beenden</button></div>`, () => {
      ui.$('pqNo').onclick = ui.closeModal;
      ui.$('pqYes').onclick = () => { ui.closeModal(); g = null; save(); ui.show('home'); };
    });
  }
}
