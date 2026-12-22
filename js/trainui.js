// Training screen: placement belt, "today" plan, training paths, drill library, recent results.
import { MODES, SKILLS, modeById, startTraining, PATHS, pathProgress, dailyPlan, streak, bestOf, beltHtml, sparkline } from './training.js';
import { players, player, trainings, addTraining, history, summary } from './profiles.js';
import { levelById } from './bot.js';

let ui = null;
const num = (v) => (Number.isInteger(v) ? String(v) : (+v).toFixed(1).replace('.', ','));
const optSel = {}; // chosen option per drill (e.g. score target)

export function initTrainUI(helpers) {
  ui = helpers;
  const { $ } = ui;
  $('trainPlayer').onchange = (e) => { ui.store.set('trainPid', e.target.value); renderTrainSetup(); };
  $('train').addEventListener('click', onClick);
  $('train').addEventListener('change', (e) => { const r = e.target.closest('input[data-opt]'); if (r) optSel[r.dataset.opt] = r.value; });
}

const pidNow = () => ui.$('trainPlayer').value;
const optsText = (m, o) => { const M = modeById(m); if (!M?.opts || !o) return ''; const v = M.opts.values.find((x) => String(x[0]) === String(o[M.opts.key])); return v ? ' ' + v[1] : ''; };

export function renderTrainSetup() {
  const { $, esc, fmtDate } = ui;
  $('trainRun').classList.add('hidden'); $('trainSetup').classList.remove('hidden');
  const ps = players();
  let cur = ui.store.get('trainPid', ui.store.get('dashPid', ''));
  if (cur && !ps.some((p) => p.id === cur)) cur = ps[0]?.id || '';
  $('trainPlayer').innerHTML = ps.map((p) => `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('') + `<option value="" ${cur ? '' : 'selected'}>Gast</option>`;
  const pid = pidNow();
  const trs = pid ? trainings().filter((t) => t.pid === pid) : [];
  const jdc = bestOf(trs, 'jdc');
  $('trainBelt').innerHTML = pid ? (jdc ? `<span class="hint">Einstufung</span> ${beltHtml(jdc.score)} <span class="hint">${jdc.score} Punkte</span> <button class="linkbtn" data-run="jdc">neu einstufen</button>` : `<button class="ghost" data-run="jdc">Einstufung machen</button>`) : '';

  // today
  if (pid) {
    const plan = dailyPlan(trs, summary(pid)), sk = streak(trs);
    $('trainToday').innerHTML = `<div class="todayhead"><h2>Dein Plan für heute</h2><span class="hint">${sk.days ? `${sk.days} Tag${sk.days > 1 ? 'e' : ''} in Folge · ` : ''}diese Woche ${sk.week} von 3 Einheiten</span></div>
      <div class="today">${plan.map((x) => { const M = modeById(x.mode); return `<button class="todo ${x.done ? 'done' : ''}" data-run="${x.mode}" ${x.opts ? `data-o='${esc(JSON.stringify(x.opts))}'` : ''}><b>${x.done ? '✓ ' : ''}${esc(M.name + optsText(x.mode, x.opts))}</b><small>${esc(x.why)}</small></button>`; }).join('')}</div>`;
  } else $('trainToday').innerHTML = '<p class="hint">Wähle oben rechts einen Spieler, dann bekommst du hier jeden Tag passende Übungen. Als Gast findest du alles unter „Alle Übungen“.</p>';

  // paths
  const hist = pid ? history().filter((r) => r.pid === pid) : [];
  $('trainPaths').innerHTML = PATHS.map((P) => {
    const i = pid ? pathProgress(P, trs, hist, (lv) => levelById(lv).name) : 0, n = P.stages.length, open = ui.store.get('openPath', '') === P.id;
    const next = P.stages[i];
    return `<article class="tpath ${i >= n ? 'fin' : ''}">
      <div class="tphead"><h3>${esc(P.name)}</h3><span class="hint">${i >= n ? 'Abgeschlossen ✓' : `Stufe ${i + 1} von ${n}`}</span></div>
      <p class="hint">${esc(P.desc)}</p>
      <div class="tprog"><i style="width:${(i / n) * 100}%"></i></div>
      ${next ? `<p class="tnext"><b>Nächste Stufe:</b> ${esc(next.text)}</p>` : ''}
      <div class="actions">${next && pid ? `<button class="primary" data-path="${P.id}" data-stage="${i}">${next.mode === 'bot' ? 'Match starten' : 'Stufe starten'}</button>` : ''}<button class="ghost" data-toggle="${P.id}">${open ? 'Stufen ausblenden' : 'Alle Stufen'}</button></div>
      ${open ? `<ol class="tstages">${P.stages.map((s, k) => `<li class="${k < i ? 'ok' : k === i ? 'now' : ''}">${k < i ? '✓ ' : ''}${esc(s.text)}</li>`).join('')}</ol>` : ''}
    </article>`;
  }).join('');

  // library grouped by skill
  $('tmodes').innerHTML = SKILLS.map((S) => {
    const ms = MODES.filter((m) => m.skill === S.id);
    return `<h3 class="skillh">${esc(S.name)}</h3><div class="tmodes">${ms.map((m) => {
      const sel = optSel[m.id] ?? m.opts?.values[0][0];
      const mine = trs.filter((t) => t.mode === m.id), best = bestOf(trs, m.id);
      return `<article class="tmode" data-m="${m.id}"><h3>${esc(m.name)}</h3><p>${esc(m.desc)}</p>
        ${m.opts ? `<div class="seg small">${m.opts.values.map(([v, t]) => `<label><input type="radio" name="opt-${m.id}" data-opt="${m.id}" value="${v}" ${String(v) === String(sel) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>` : ''}
        ${best ? `<div class="tbest"><span>Bestwert <b>${num(best.score)}${m.unit === '%' ? ' %' : ''}</b> ${m.unit !== '%' ? esc(m.unit) : ''}${m.opts ? ` (${esc(optsText(m.id, best.opts).trim())})` : ''}</span>${sparkline(mine.slice(-12).map((t) => t.score), m.better)}</div>` : ''}
        <button class="primary" data-run="${m.id}">Starten</button></article>`;
    }).join('')}</div>`;
  }).join('');

  const tr = trs.slice(-8).reverse();
  $('trainBest').innerHTML = tr.length ? `<article class="card"><h3>Letzte Trainings</h3><div class="rlist">${tr.map((t) => `<div class="ritem"><span class="res o">T</span><div><b>${esc((modeById(t.mode)?.name || t.mode) + optsText(t.mode, t.opts))}</b><small>${fmtDate(t.date)} · ${esc(t.text)}</small></div></div>`).join('')}</div></article>` : '';
}

function onClick(e) {
  const tg = e.target.closest('[data-toggle]');
  if (tg) { ui.store.set('openPath', ui.store.get('openPath', '') === tg.dataset.toggle ? '' : tg.dataset.toggle); return renderTrainSetup(); }
  const pb = e.target.closest('[data-path]');
  if (pb) {
    const P = PATHS.find((x) => x.id === pb.dataset.path), st = P.stages[+pb.dataset.stage];
    if (st.mode === 'bot') return ui.startBotMatch(st.goal, pidNow());
    return run(st.mode, st.opts || {}, `${P.name}, Stufe ${+pb.dataset.stage + 1}`);
  }
  const b = e.target.closest('[data-run]');
  if (b) {
    const m = b.dataset.run, M = modeById(m);
    let o = b.dataset.o ? JSON.parse(b.dataset.o) : {};
    if (!b.dataset.o && M.opts) o = { [M.opts.key]: optSel[m] ?? M.opts.values[0][0] };
    run(m, o);
  }
}

function run(m, o, stage) {
  const { $, esc } = ui;
  const pid = pidNow(), pl = pid ? player(pid) : null;
  const opts = { ...o, playerName: pl ? pl.name : 'Gast', fav: pl?.fav || 0, stage };
  $('trainSetup').classList.add('hidden'); $('trainRun').classList.remove('hidden');
  window.scrollTo(0, 0);
  ui.keepAwake();
  startTraining(m, opts, {
    root: $('trainRun'), say: ui.say,
    onDone: (r) => {
      if (!r) return renderTrainSetup();
      const M = modeById(m), prev = pid ? bestOf(trainings().filter((t) => t.pid === pid), m, (t) => !M.opts || String(t.opts?.[M.opts.key]) === String(r.opts?.[M.opts.key])) : null;
      if (pid) addTraining({ pid, name: opts.playerName, mode: m, score: r.score, text: r.text, date: Date.now(), ...(r.opts ? { opts: r.opts } : {}), ...(r.detail ? { detail: r.detail } : {}) });
      const rec = prev && (M.better === 'low' ? r.score < prev.score : r.score > prev.score);
      ui.modal(`<div class="winner"><h2>${rec ? 'Neuer Bestwert!' : 'Training fertig'}</h2><div class="big">${esc(r.text.split(' · ')[0])}</div><p>${esc(r.text)}</p>${prev && !rec ? `<p class="hint">Bestwert bisher: ${num(prev.score)}</p>` : ''}${!pid ? '<p class="hint">Als Gast wird nichts gespeichert.</p>' : ''}</div>
        <div class="actions"><button class="ghost" id="trBack">Übersicht</button><button class="primary" id="trAgain">Nochmal</button></div>`, () => {
        $('trBack').onclick = () => { ui.closeModal(); renderTrainSetup(); };
        $('trAgain').onclick = () => { ui.closeModal(); run(m, o, stage); };
      });
    },
  });
}
