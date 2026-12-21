// Training: drill library, run engine, JDC placement (belts), daily plan and training paths.
// Results are stored as { pid, name, mode, score, text, date, opts?, detail? } in dartapp.training
// (same format as before; opts/detail are new optional fields).
import { checkouts } from './checkout.js';
import { label } from './board.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt1 = (n) => (Number.isFinite(n) ? n.toFixed(1).replace('.', ',') : '–');
const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

export const SKILLS = [
  { id: 'test', name: 'Einstufung' },
  { id: 'scoring', name: 'Scoring' },
  { id: 'doubles', name: 'Doppel' },
  { id: 'checkout', name: 'Checkout' },
  { id: 'precision', name: 'Präzision' },
];

// better: 'low' = fewer is better (darts), 'high' = more is better
export const MODES = [
  { id: 'jdc', skill: 'test', name: 'JDC Challenge', unit: 'Punkte', better: 'high', desc: 'Der Einstufungstest: Shanghai 10–15, jedes Doppel einmal plus Bull, Shanghai 15–20. Ergibt deine Gürtelfarbe.' },
  { id: 'score', skill: 'scoring', name: 'Score-Training', unit: 'Punkte', better: 'high', desc: '99 Darts auf eine Zahl. Single 1, Double 2, Triple 3 Punkte. Richtwert für Einsteiger: 70 bis 80 auf der 20.', opts: { key: 'target', label: 'Zahl', values: [[20, '20'], [19, '19'], [18, '18']] } },
  { id: 'avg102', skill: 'scoring', name: '102-Darts-Average', unit: 'Ø', better: 'high', desc: '34 Aufnahmen frei auf Punkte. Zeigt deinen echten Trainings-Average.' },
  { id: 'dblatc', skill: 'doubles', name: 'Doppel rund um die Uhr', unit: 'Darts', better: 'low', desc: 'D1 bis D20, jedes Doppel so lange, bis es sitzt. Zeigt deine Quote pro Doppel.' },
  { id: 'bobs', skill: 'doubles', name: "Bob's 27", unit: 'Punkte', better: 'high', desc: 'Start mit 27 Punkten, D1 bis Bull, 3 Darts je Doppel. Treffer bringen Punkte, kein Treffer kostet. Bei 0 ist Schluss.' },
  { id: 'co', skill: 'checkout', name: 'Checkout-Training', unit: '%', better: 'high', desc: '10 zufällige Restwerte, je 3 Darts. Zeigt deine Quote.', opts: { key: 'range', label: 'Bereich', values: [['2-40', '2–40'], ['41-100', '41–100'], ['101-170', '101–170'], ['2-170', 'Alle']] } },
  { id: 'catch40', skill: 'checkout', name: 'Catch 40', unit: 'Punkte', better: 'high', desc: 'Restwerte 61 bis 100, je 6 Darts. In 2 Darts 3 Punkte, in 3 Darts 2, in 4 bis 6 Darts 1 Punkt.' },
  { id: 'plus80', skill: 'checkout', name: '80 plus', unit: 'Endstand', better: 'high', desc: 'Start bei 80, 20 Versuche mit je 3 Darts. Geschafft: 10 höher. Nicht geschafft: 1 runter.' },
  { id: 'ladder121', skill: 'checkout', name: '121-Leiter', unit: 'höchste Zahl', better: 'high', desc: 'Start bei 121, 10 Versuche mit je 6 Darts. Geschafft: eine Zahl höher. Nicht geschafft: eine Zahl runter (nie unter 121).' },
  { id: 'atc', skill: 'precision', name: 'Around the Clock', unit: 'Darts', better: 'low', desc: '1 bis 20 und Bull der Reihe nach treffen. So wenig Darts wie möglich.', opts: { key: 'ring', label: 'Feld', values: [['S', 'Alle Felder'], ['D', 'Doubles'], ['T', 'Triples']] } },
  { id: 'bull500', skill: 'precision', name: 'Bull 500', unit: 'Darts', better: 'low', desc: 'Nur auf das Bull: 25 oder 50 Punkte pro Treffer, bis 500 erreicht sind.' },
];
export const modeById = (id) => MODES.find((m) => m.id === id);
export const isBetter = (mode, a, b) => (modeById(mode)?.better === 'low' ? a < b : a > b);

// ---------- JDC belts ----------
export const BELTS = [
  { min: 850, name: 'Schwarz', color: '#111', ink: '#fff' }, { min: 700, name: 'Rot', color: '#d62f2f', ink: '#fff' },
  { min: 600, name: 'Blau', color: '#3d8bfd', ink: '#fff' }, { min: 450, name: 'Grün', color: '#22a05a', ink: '#fff' },
  { min: 300, name: 'Gelb', color: '#f2c14e', ink: '#111' }, { min: 150, name: 'Lila', color: '#8e5bd6', ink: '#fff' },
  { min: 0, name: 'Weiß', color: '#efe3c4', ink: '#111' },
];
export const beltFor = (score) => BELTS.find((b) => score >= b.min);
export function bestOf(trs, mode, filter = () => true) {
  const r = trs.filter((t) => t.mode === mode && filter(t));
  return r.length ? r.reduce((a, b) => (isBetter(mode, b.score, a.score) ? b : a)) : null;
}
export const beltHtml = (score, small) => { const b = beltFor(score); return `<span class="belt ${small ? 'sm' : ''}" style="background:${b.color};color:${b.ink}" title="JDC ${score} Punkte">${b.name}</span>`; };

// ---------- engine ----------
const dartBtns = (miss = 'Miss') => `<div class="tbtns four"><button class="tb miss" data-a="m0">${miss}</button><button class="tb hit" data-a="m1">Single</button><button class="tb hit d" data-a="m2">Double</button><button class="tb hit t" data-a="m3">Triple</button></div>`;
const hitMiss = (hit = 'Treffer', miss = 'Daneben') => `<div class="tbtns"><button class="tb hit" data-a="hit">${hit}</button><button class="tb miss" data-a="miss">${miss}</button></div>`;
const prog = (i, n) => `<div class="tprog"><i style="width:${Math.min(100, (i / n) * 100)}%"></i></div>`;
const visitDarts = (log) => `<div class="tvisit">${[0, 1, 2].map((k) => `<span>${log[k] ?? ''}</span>`).join('')}</div>`;

const ENGINES = {
  atc: {
    init(T, o) { T.targets = [...Array(20)].map((_, i) => i + 1).concat(['Bull']); T.i = 0; T.ring = o.ring || 'S'; },
    view(T) {
      const t = T.targets[T.i], pre = T.ring === 'D' ? 'D' : T.ring === 'T' ? 'T' : '';
      return `<div class="tbig">${t === 'Bull' ? 'Bull' : pre + t}</div>${prog(T.i, T.targets.length)}
        <p class="tinfo">Ziel ${T.i + 1} von ${T.targets.length} · ${T.darts} Darts · ${T.darts ? Math.round((T.hits / T.darts) * 100) : 0} % Treffer</p>${hitMiss()}`;
    },
    act(T, a) { T.darts++; if (a === 'hit') { T.hits++; T.log.push(T.darts); T.i++; if (T.i >= T.targets.length) return true; } },
    result(T) { return { score: T.darts, text: `${T.darts} Darts für die Runde · Trefferquote ${Math.round((T.hits / T.darts) * 100)} %` }; },
  },
  bobs: {
    init(T) { T.targets = [...Array(20)].map((_, i) => i + 1).concat([25]); T.i = 0; T.score = 27; },
    view(T) {
      const n = T.targets[T.i];
      return `<div class="tbig">${n === 25 ? 'Bull' : 'D' + n}</div><p class="tinfo">Punkte <b>${T.score}</b> · Runde ${T.i + 1} von 21 · Treffer zählen ${n === 25 ? 50 : 2 * n}, kein Treffer kostet ${n === 25 ? 50 : 2 * n}</p>
        ${prog(T.i, 21)}<p class="tinfo">Wie viele Darts im Doppel?</p>
        <div class="tbtns four">${[0, 1, 2, 3].map((k) => `<button class="tb ${k ? 'hit' : 'miss'}" data-a="b${k}">${k}</button>`).join('')}</div>`;
    },
    act(T, a) {
      const k = +a.slice(1), n = T.targets[T.i], v = n === 25 ? 50 : 2 * n;
      T.darts += 3; T.hits += k; T.score += k ? k * v : -v; T.log.push(k);
      if (T.score <= 0) return true;
      T.i++; if (T.i >= T.targets.length) return true;
    },
    result(T) {
      const score = Math.max(0, T.score);
      return { score, text: T.score > 0 ? `${T.score} Punkte · ${T.hits} von ${T.darts} Darts im Doppel` : `Bei ${T.targets[T.i] === 25 ? 'Bull' : 'D' + T.targets[T.i]} auf ${T.score} gefallen`, detail: T.log };
    },
  },
  co: {
    init(T, o) {
      const [lo, hi] = String(o.range || '2-40').split('-').map(Number);
      T.rounds = 10; T.i = 0; T.ok = 0; T.used = 0; T.nums = [];
      while (T.nums.length < T.rounds) { const n = rnd(lo, hi); if (checkouts(n, 3, 'double', 1).length) T.nums.push(n); }
    },
    view(T) {
      const n = T.nums[T.i], r = checkouts(n, 3, 'double', 2, T.fav);
      return `<div class="tbig">${n}</div><div class="route big">${r[0].darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('')}</div>
        ${r[1] ? `<div class="route alt">${r[1].darts.map((d) => `<span>${label(d)}</span>`).join('')}</div>` : ''}
        ${prog(T.i, T.rounds)}<p class="tinfo">Zahl ${T.i + 1} von ${T.rounds} · gecheckt ${T.ok}</p>
        <div class="tbtns four"><button class="tb hit" data-a="c1">1 Dart</button><button class="tb hit" data-a="c2">2 Darts</button><button class="tb hit" data-a="c3">3 Darts</button><button class="tb miss" data-a="c0">Nicht geschafft</button></div>`;
    },
    act(T, a) { const k = +a.slice(1); T.log.push({ n: T.nums[T.i], darts: k }); T.darts += k || 3; if (k) { T.ok++; T.used += k; T.hits++; } T.i++; if (T.i >= T.rounds) return true; },
    result(T) { const score = Math.round((T.ok / T.rounds) * 100); return { score, text: `${T.ok} von ${T.rounds} gecheckt (${score} %)` + (T.ok ? ` · Ø ${fmt1(T.used / T.ok)} Darts pro Finish` : ''), detail: T.log }; },
  },
  score: {
    init(T, o) { T.target = +o.target || 20; T.points = 0; T.cur = []; },
    view(T) {
      return `<div class="tbig">${T.target}</div>${prog(T.darts, 99)}
        <p class="tinfo">Dart ${Math.min(99, T.darts + 1)} von 99 · Punkte <b>${T.points}</b> · Schnitt ${T.darts ? fmt1((T.points / T.darts) * 3) : '–'} pro Aufnahme</p>
        ${visitDarts(T.cur.map((m) => ['–', 'S', 'D', 'T'][m]))}${dartBtns()}`;
    },
    act(T, a) { const m = +a.slice(1); T.darts++; T.points += m; if (m) T.hits++; T.cur.push(m); if (T.cur.length === 3) { T.log.push(T.cur); T.cur = []; } if (T.darts >= 99) return true; },
    result(T) { return { score: T.points, text: `${T.points} Punkte auf die ${T.target} · ${Math.round((T.hits / T.darts) * 100)} % im Segment` }; },
  },
  avg102: {
    init(T) { T.visits = []; T.typed = ''; },
    view(T) {
      const pts = T.visits.reduce((a, b) => a + b, 0), a = T.visits.length ? (pts / T.visits.length) : 0;
      return `<div class="tbig sm">${T.typed || '0'}</div>${prog(T.visits.length, 34)}
        <p class="tinfo">Aufnahme ${Math.min(34, T.visits.length + 1)} von 34 · Ø <b>${fmt1(a)}</b> · letzte ${T.visits.slice(-3).join(', ') || '–'}</p>
        <div class="tkeys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-a="k${n}">${n}</button>`).join('')}<button data-a="kb" class="bk">⌫</button><button data-a="k0">0</button><button data-a="kok" class="ok">OK</button></div>
        <div class="tquick">${[26, 41, 45, 60, 81, 85, 100, 140, 180].map((n) => `<button data-a="q${n}">${n}</button>`).join('')}</div>`;
    },
    act(T, a) {
      if (a === 'kb') { T.typed = T.typed.slice(0, -1); return 'keep'; }
      if (a.startsWith('k') && a !== 'kok') { if (T.typed.length < 3) T.typed += a.slice(1); return 'keep'; }
      const v = a.startsWith('q') ? +a.slice(1) : +(T.typed || 0);
      if (v > 180 || [163, 166, 169, 172, 173, 175, 176, 178, 179].includes(v)) { T.typed = ''; T.error = `${v} geht mit 3 Darts nicht`; return 'keep'; }
      T.typed = ''; T.visits.push(v); T.darts += 3;
      if (T.visits.length >= 34) return true;
    },
    result(T) {
      const pts = T.visits.reduce((a, b) => a + b, 0), a = pts / Math.max(1, T.visits.length);
      return { score: Math.round(a * 100) / 100, text: `Ø ${fmt1(a)} über ${T.visits.length} Aufnahmen · ${pts} Punkte · ${T.visits.filter((v) => v >= 100).length}× 100+`, detail: T.visits };
    },
  },
  dblatc: {
    init(T) { T.i = 0; T.per = Array(20).fill(0); },
    view(T) {
      return `<div class="tbig">D${T.i + 1}</div>${prog(T.i, 20)}
        <p class="tinfo">Doppel ${T.i + 1} von 20 · ${T.darts} Darts · auf D${T.i + 1} bisher ${T.per[T.i]}</p>${hitMiss()}`;
    },
    act(T, a) { T.darts++; T.per[T.i]++; if (a === 'hit') { T.hits++; T.i++; if (T.i >= 20) return true; } },
    result(T) {
      const worst = T.per.map((d, i) => [i + 1, d]).sort((a, b) => b[1] - a[1]).slice(0, 3).filter((x) => x[1] > 1);
      return { score: T.darts, text: `${T.darts} Darts für alle Doppel · Quote ${Math.round((T.hits / T.darts) * 100)} %` + (worst.length ? ` · am schwersten: ${worst.map(([n, d]) => `D${n} (${d})`).join(', ')}` : ''), detail: T.per };
    },
  },
  bull500: {
    init(T) { T.points = 0; T.cur = []; },
    view(T) {
      return `<div class="tbig">Bull</div>${prog(T.points, 500)}<p class="tinfo">Punkte <b>${T.points}</b> von 500 · ${T.darts} Darts · ${T.darts ? Math.round((T.hits / T.darts) * 100) : 0} % Treffer</p>
        ${visitDarts(T.cur)}<div class="tbtns three"><button class="tb miss" data-a="p0">Daneben</button><button class="tb hit" data-a="p25">25</button><button class="tb hit d" data-a="p50">50</button></div>`;
    },
    act(T, a) { const v = +a.slice(1); T.darts++; T.points += v; if (v) T.hits++; T.cur.push(v || '–'); if (T.cur.length === 3) T.cur = []; if (T.points >= 500) return true; },
    result(T) { return { score: T.darts, text: `500 in ${T.darts} Darts · ${Math.round((T.hits / T.darts) * 100)} % Treffer` }; },
  },
  catch40: {
    init(T) { T.n = 61; T.points = 0; },
    view(T) {
      const r = checkouts(T.n, 3, 'double', 1, T.fav)[0];
      return `<div class="tbig">${T.n}</div>${r ? `<div class="route big">${r.darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('')}</div>` : ''}
        ${prog(T.n - 61, 40)}<p class="tinfo">Zahl ${T.n - 60} von 40 · Punkte <b>${T.points}</b></p>
        <div class="tbtns four"><button class="tb hit" data-a="c3">2 Darts</button><button class="tb hit" data-a="c2">3 Darts</button><button class="tb hit" data-a="c1">4–6 Darts</button><button class="tb miss" data-a="c0">Nicht geschafft</button></div>`;
    },
    act(T, a) { const p = +a.slice(1); T.points += p; T.log.push({ n: T.n, p }); if (p) T.hits++; T.darts += 6; T.n++; if (T.n > 100) return true; },
    result(T) { return { score: T.points, text: `${T.points} von 120 Punkten · ${T.hits} von 40 gecheckt`, detail: T.log }; },
  },
  plus80: {
    init(T) { T.n = 80; T.i = 0; T.best = 80; },
    view(T) {
      const r = checkouts(T.n, 3, 'double', 1, T.fav)[0];
      return `<div class="tbig">${T.n}</div>${r ? `<div class="route big">${r.darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('')}</div>` : '<p class="tinfo">Mit 3 Darts nicht auscheckbar, stellen und weiter.</p>'}
        ${prog(T.i, 20)}<p class="tinfo">Versuch ${T.i + 1} von 20 · bisher höchste Zahl ${T.best}</p>${hitMiss('Gecheckt', 'Nicht geschafft')}`;
    },
    act(T, a) { T.darts += 3; T.log.push({ n: T.n, ok: a === 'hit' }); if (a === 'hit') { T.hits++; T.n = Math.min(170, T.n + 10); } else T.n = Math.max(2, T.n - 1); T.best = Math.max(T.best, T.n); T.i++; if (T.i >= 20) return true; },
    result(T) { return { score: T.n, text: `Endstand ${T.n} · ${T.hits} von 20 gecheckt · höchste Zahl ${T.best}`, detail: T.log }; },
  },
  ladder121: {
    init(T) { T.n = 121; T.i = 0; T.best = 121; T.topOk = 0; },
    view(T) {
      const r = checkouts(T.n, 3, 'double', 1, T.fav)[0];
      return `<div class="tbig">${T.n}</div>${r ? `<div class="route big">${r.darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('')}</div>` : ''}
        ${prog(T.i, 10)}<p class="tinfo">Versuch ${T.i + 1} von 10 · 6 Darts · höchste geschaffte Zahl ${T.topOk || '–'}</p>${hitMiss('Gecheckt', 'Nicht geschafft')}`;
    },
    act(T, a) { T.darts += 6; T.log.push({ n: T.n, ok: a === 'hit' }); if (a === 'hit') { T.hits++; T.topOk = Math.max(T.topOk, T.n); T.n = Math.min(170, T.n + 1); } else T.n = Math.max(121, T.n - 1); T.i++; if (T.i >= 10) return true; },
    result(T) { return { score: T.topOk, text: T.topOk ? `Höchste geschaffte Zahl ${T.topOk} · ${T.hits} von 10 gecheckt` : 'Keine Zahl geschafft', detail: T.log }; },
  },
  jdc: {
    // part 1: Shanghai 10..15, part 2: D1..D20 + Bull (one dart each), part 3: Shanghai 15..20
    init(T) { T.part = 1; T.num = 10; T.cur = []; T.p = [0, 0, 0]; T.dbl = 1; T.sh = 0; },
    view(T) {
      const head = `<p class="tpart">Teil ${T.part} von 3 · ${T.part === 2 ? 'Doppel, je 1 Dart, Treffer 50 Punkte' : 'Shanghai, je 3 Darts, Single/Double/Triple in einer Aufnahme = 100 Bonus'}</p>`;
      const total = T.p[0] + T.p[1] + T.p[2];
      if (T.part === 2) {
        const t = T.dbl <= 20 ? 'D' + T.dbl : 'Bull';
        return `${head}<div class="tbig">${t}</div>${prog(T.dbl - 1, 21)}<p class="tinfo">Gesamt <b>${total}</b> · ${beltHtml(total, true)}</p>${hitMiss(T.dbl <= 20 ? 'Treffer (50)' : 'Bull (100)')}`;
      }
      return `${head}<div class="tbig">${T.num}</div>${prog(T.part === 1 ? T.num - 10 : T.num - 15, 6)}
        <p class="tinfo">Gesamt <b>${total}</b> · ${beltHtml(total, true)} · Shanghais ${T.sh}</p>${visitDarts(T.cur.map((m) => ['–', 'S', 'D', 'T'][m]))}${dartBtns()}`;
    },
    act(T, a) {
      T.darts++;
      if (T.part === 2) {
        const hit = a === 'hit'; if (hit) T.hits++;
        T.p[1] += hit ? (T.dbl <= 20 ? 50 : 100) : 0; T.log.push({ part: 2, t: T.dbl, hit });
        T.dbl++; if (T.dbl > 21) { T.part = 3; T.num = 15; }
        return;
      }
      const m = +a.slice(1); if (m) T.hits++;
      T.cur.push(m); T.p[T.part - 1] += m * T.num;
      if (T.cur.length === 3) {
        if ([1, 2, 3].every((x) => T.cur.includes(x))) { T.p[T.part - 1] += 100; T.sh++; }
        T.log.push({ part: T.part, n: T.num, d: T.cur }); T.cur = []; T.num++;
        if (T.part === 1 && T.num > 15) T.part = 2;
        else if (T.part === 3 && T.num > 20) return true;
      }
    },
    result(T) {
      const total = T.p[0] + T.p[1] + T.p[2], b = beltFor(total);
      return { score: total, text: `${total} Punkte · Gürtel ${b.name} · Shanghai 10–15: ${T.p[0]}, Doppel: ${T.p[1]}, Shanghai 15–20: ${T.p[2]}`, detail: { parts: T.p, log: T.log } };
    },
  },
};

export function startTraining(mode, opts, { root, onDone, say }) {
  const E = ENGINES[mode];
  const T = { mode, opts, darts: 0, hits: 0, log: [], fav: opts.fav || 0 };
  E.init(T, opts);
  const undoStack = [];
  const finish = () => { say?.('Training beendet'); const r = E.result(T); const M = modeById(mode); onDone({ mode, opts: M.opts ? { [M.opts.key]: opts[M.opts.key] } : undefined, ...r }); };
  const render = () => {
    const M = modeById(mode), sub = M.opts ? M.opts.values.find((v) => String(v[0]) === String(opts[M.opts.key]))?.[1] : '';
    root.innerHTML = `<div class="trainhead"><h2>${esc(M.name)}${sub ? ` <small>${esc(sub)}</small>` : ''}</h2><span class="hint">${esc(opts.playerName || '')}${opts.stage ? ' · ' + esc(opts.stage) : ''}</span></div>
      ${E.view(T)}${T.error ? `<p class="terr">${esc(T.error)}</p>` : ''}
      <div class="actions"><button class="ghost" data-a="undo" ${undoStack.length ? '' : 'disabled'}>↶ Rückgängig</button><button class="ghost" data-a="end">Beenden</button></div>`;
    T.error = '';
  };
  root.onclick = (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'undo') { const s = undoStack.pop(); if (s) { for (const k of Object.keys(T)) delete T[k]; Object.assign(T, JSON.parse(s)); } return render(); }
    if (a === 'end') return T.darts ? finish() : onDone(null);
    const snap = JSON.stringify(T);
    const r = E.act(T, a);
    if (r !== 'keep') undoStack.push(snap);
    if (r === true) return finish();
    render();
  };
  render();
}

// ---------- training paths ----------
// A stage is done when a training (or match) after the previous stage meets its goal.
const S = (mode, goal, text, opts) => ({ mode, goal, text, opts });
const done = () => true;
export const PATHS = [
  {
    id: 'start', name: 'Einsteiger, 4 Wochen', desc: '12 Einheiten, 3 pro Woche: Basis und Doppel, Scoring, Average. Start und Ende mit der JDC Challenge.',
    stages: [
      S('jdc', done, 'Starttest: JDC Challenge spielen'), S('atc', done, 'Around the Clock spielen', { ring: 'S' }), S('score', (s) => s >= 40, 'Score-Training 20: mindestens 40 Punkte', { target: 20 }),
      S('avg102', done, '102-Darts-Average spielen'), S('dblatc', done, 'Doppel rund um die Uhr spielen'), S('score', (s) => s >= 50, 'Score-Training 19: mindestens 50 Punkte', { target: 19 }),
      S('atc', (s) => s <= 70, 'Around the Clock in höchstens 70 Darts', { ring: 'S' }), S('bull500', done, 'Bull 500 spielen'), S('score', (s) => s >= 60, 'Score-Training 20: mindestens 60 Punkte', { target: 20 }),
      S('dblatc', (s) => s <= 100, 'Doppel rund um die Uhr in höchstens 100 Darts'), S('avg102', (s) => s >= 40, '102-Darts-Average: Ø 40 oder mehr'), S('jdc', done, 'Abschlusstest: JDC Challenge spielen'),
    ],
  },
  {
    id: 'doubles', name: 'Doppel-Spezialist', desc: 'Von „überleben“ bis 250 Punkte in Bob\'s 27. Ziel: über 30 % Doppelquote im Spiel.',
    stages: [
      S('dblatc', done, 'Doppel rund um die Uhr spielen'), S('bobs', (s) => s > 0, "Bob's 27 überleben"), S('dblatc', (s) => s <= 70, 'Doppel rund um die Uhr in höchstens 70 Darts'),
      S('bobs', (s) => s >= 100, "Bob's 27: 100 Punkte"), S('co', (s) => s >= 60, 'Checkout 2–40: 60 %', { range: '2-40' }), S('bobs', (s) => s >= 250, "Bob's 27: 250 Punkte"),
      S('dblatc', (s) => s <= 50, 'Doppel rund um die Uhr in höchstens 50 Darts'),
    ],
  },
  {
    id: 'checkout', name: 'Checkout-Meister', desc: 'Vom kleinen Finish bis 170: Wege lernen und unter Druck treffen.',
    stages: [
      S('co', (s) => s >= 70, 'Checkout 2–40: 70 %', { range: '2-40' }), S('co', (s) => s >= 50, 'Checkout 41–100: 50 %', { range: '41-100' }), S('plus80', (s) => s >= 100, '80 plus: Endstand 100'),
      S('catch40', (s) => s >= 40, 'Catch 40: 40 Punkte'), S('ladder121', (s) => s >= 125, '121-Leiter: 125 schaffen'), S('co', (s) => s >= 30, 'Checkout 101–170: 30 %', { range: '101-170' }),
      S('ladder121', (s) => s >= 130, '121-Leiter: 130 schaffen'),
    ],
  },
  {
    id: 'league', name: 'Liga-Vorbereitung', desc: 'Scoring-Training und Matches gegen die KI, Stufe für Stufe. Jede KI-Stufe in einem First-to-3 schlagen.',
    stages: [
      S('score', (s) => s >= 60, 'Score-Training 20: 60 Punkte', { target: 20 }), S('bot', 2, 'KI „Kneipe“ schlagen (First to 3)'), S('avg102', (s) => s >= 45, '102-Darts-Average: Ø 45'),
      S('bot', 3, 'KI „Vereinsspieler“ schlagen (First to 3)'), S('score', (s) => s >= 70, 'Score-Training 19: 70 Punkte', { target: 19 }), S('bot', 4, 'KI „Liga“ schlagen (First to 3)'),
      S('co', (s) => s >= 40, 'Checkout 41–100: 40 %', { range: '41-100' }), S('bot', 5, 'KI „Semi-Pro“ schlagen (First to 3)'),
    ],
  },
];
const optsMatch = (want, t) => !want || Object.entries(want).every(([k, v]) => String(t.opts?.[k] ?? (k === 'ring' ? 'S' : '')) === String(v));
// returns index of the first open stage (stages.length = path finished) and the date each stage was reached
export function pathProgress(path, trs, hist, levelName) {
  let t0 = 0, i = 0;
  for (; i < path.stages.length; i++) {
    const st = path.stages[i];
    let hit;
    if (st.mode === 'bot') {
      const nm = 'KI ' + levelName(st.goal);
      hit = hist.filter((r) => r.date > t0 && r.won && r.finished && (r.opp || '') === nm && (r.legsWon || 0) >= 3).sort((a, b) => a.date - b.date)[0];
    } else hit = trs.filter((t) => t.date > t0 && t.mode === st.mode && optsMatch(st.opts, t) && st.goal(t.score)).sort((a, b) => a.date - b.date)[0];
    if (!hit) break;
    t0 = hit.date;
  }
  return i;
}

// ---------- daily plan ----------
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
export function streak(trs) {
  const days = new Set(trs.map((t) => dayKey(t.date)));
  let n = 0, d = Date.now();
  if (!days.has(dayKey(d))) d -= 864e5; // today not trained yet: streak still counts until midnight
  while (days.has(dayKey(d))) { n++; d -= 864e5; }
  const weekStart = (() => { const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return +x; })();
  const week = new Set(trs.filter((t) => t.date >= weekStart).map((t) => dayKey(t.date))).size;
  return { days: n, week };
}
// three suggestions, aimed at the weakest numbers
export function dailyPlan(trs, sum) {
  const out = [];
  const has = (m) => trs.some((t) => t.mode === m);
  if (!has('jdc')) out.push({ mode: 'jdc', why: 'Einstufung: zeigt, wo du stehst' });
  const coQ = sum.coAttempts >= 10 ? sum.checkouts / sum.coAttempts : null;
  if (coQ !== null && coQ < 0.3) out.push({ mode: 'dblatc', why: `Checkout-Quote im Spiel ${Math.round(coQ * 100)} %` }, { mode: 'bobs', why: 'Doppel unter Druck' });
  if (sum.played && sum.avg < 45) out.push({ mode: 'score', opts: { target: 20 }, why: `Average ${fmt1(sum.avg)}: Scoring stärken` });
  const pool = [{ mode: 'score', opts: { target: 20 }, why: 'Scoring auf der 20' }, { mode: 'co', opts: { range: '41-100' }, why: 'Finishes 41–100' }, { mode: 'dblatc', why: 'Alle Doppel durchgehen' },
    { mode: 'avg102', why: 'Trainings-Average messen' }, { mode: 'atc', opts: { ring: 'S' }, why: 'Präzision über das ganze Board' }, { mode: 'plus80', why: 'Checkouts mit Druck' }, { mode: 'bull500', why: 'Bull-Präzision' }, { mode: 'catch40', why: 'Mittlere Finishes' }];
  const seed = +dayKey(Date.now()).replace(/-/g, '');
  for (let k = 0; out.length < 3 && k < pool.length; k++) {
    const c = pool[(seed + k * 3) % pool.length];
    if (!out.some((o) => o.mode === c.mode)) out.push(c);
  }
  const today = dayKey(Date.now());
  return out.slice(0, 3).map((o) => ({ ...o, done: trs.some((t) => t.mode === o.mode && dayKey(t.date) === today && optsMatch(o.opts, t)) }));
}

// small sparkline of a drill's results
export function sparkline(vals, better) {
  if (vals.length < 2) return '';
  const w = 120, h = 32, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 3 - ((better === 'low' ? hi - v : v - lo) / span) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round"/></svg>`;
}
