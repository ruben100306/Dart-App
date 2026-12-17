// Training games: Around the Clock, Bob's 27, Checkout-Training.
import { checkouts } from './checkout.js';
import { label } from './board.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const MODES = [
  { id: 'atc', name: 'Around the Clock', desc: '1 bis 20 und Bull der Reihe nach treffen. So wenig Darts wie möglich.' },
  { id: 'bobs', name: "Bob's 27", desc: 'Doppel-Training: Start mit 27 Punkten, D1 bis Bull. Fällst du auf 0, ist Schluss.' },
  { id: 'co', name: 'Checkout-Training', desc: 'Zufällige Restwerte auschecken, mit 3 Darts pro Zahl. Zeigt deine Quote.' },
];

export function startTraining(mode, opts, { root, onDone, say }) {
  const T = { mode, opts, darts: 0, hits: 0, log: [] };
  if (mode === 'atc') { T.targets = [...Array(20)].map((_, i) => i + 1).concat(['Bull']); T.i = 0; }
  if (mode === 'bobs') { T.targets = [...Array(20)].map((_, i) => i + 1).concat([25]); T.i = 0; T.score = 27; }
  if (mode === 'co') {
    const [lo, hi] = opts.range || [2, 170];
    T.rounds = 10; T.i = 0; T.ok = 0; T.used = 0;
    T.nums = [];
    while (T.nums.length < T.rounds) { const n = lo + Math.floor(Math.random() * (hi - lo + 1)); if (checkouts(n, 3, 'double', 1).length) T.nums.push(n); }
  }
  const undoStack = [];
  const snap = () => undoStack.push(JSON.stringify(T));
  const finish = () => {
    let score, text;
    if (mode === 'atc') { score = T.darts; text = `${T.darts} Darts für die Runde · Trefferquote ${Math.round((T.hits / T.darts) * 100)} %`; }
    if (mode === 'bobs') { score = Math.max(0, T.score); text = T.score > 0 ? `${T.score} Punkte` : `Bei ${T.targets[T.i] === 25 ? 'Bull' : 'D' + T.targets[T.i]} auf ${T.score} gefallen`; }
    if (mode === 'co') { score = Math.round((T.ok / T.rounds) * 100); text = `${T.ok} von ${T.rounds} gecheckt (${score} %)` + (T.ok ? ` · Ø ${(T.used / T.ok).toFixed(1).replace('.', ',')} Darts pro Finish` : ''); }
    say?.('Training beendet');
    onDone({ mode, score, text, detail: T.log });
  };
  const render = () => {
    let h = `<div class="trainhead"><h2>${esc(MODES.find((m) => m.id === mode).name)}</h2><span class="hint">${esc(opts.playerName || '')}</span></div>`;
    if (mode === 'atc') {
      const t = T.targets[T.i];
      const pre = opts.ring === 'D' ? 'D' : opts.ring === 'T' ? 'T' : '';
      h += `<div class="tbig">${t === 'Bull' ? 'Bull' : pre + t}</div>
        <div class="tprog"><i style="width:${(T.i / T.targets.length) * 100}%"></i></div>
        <p class="tinfo">Ziel ${T.i + 1} von ${T.targets.length} · ${T.darts} Darts · ${T.darts ? Math.round((T.hits / T.darts) * 100) : 0} % Treffer</p>
        <div class="tbtns"><button class="tb hit" data-a="hit">Treffer</button><button class="tb miss" data-a="miss">Daneben</button></div>`;
    }
    if (mode === 'bobs') {
      const n = T.targets[T.i];
      h += `<div class="tbig">${n === 25 ? 'Bull' : 'D' + n}</div><p class="tinfo">Punkte <b>${T.score}</b> · Runde ${T.i + 1} von 21 · Treffer zählen ${n === 25 ? 50 : 2 * n}, kein Treffer kostet ${n === 25 ? 50 : 2 * n}</p>
        <div class="tprog"><i style="width:${(T.i / 21) * 100}%"></i></div>
        <p class="tinfo">Wie viele Darts im Doppel?</p>
        <div class="tbtns four">${[0, 1, 2, 3].map((k) => `<button class="tb ${k ? 'hit' : 'miss'}" data-a="b${k}">${k}</button>`).join('')}</div>`;
    }
    if (mode === 'co') {
      const n = T.nums[T.i], r = checkouts(n, 3, 'double', 2);
      h += `<div class="tbig">${n}</div><div class="route big">${r[0].darts.map((d) => `<span class="${d.m === 2 ? 'd' : ''}">${label(d)}</span>`).join('')}</div>
        ${r[1] ? `<div class="route alt">${r[1].darts.map((d) => `<span>${label(d)}</span>`).join('')}</div>` : ''}
        <div class="tprog"><i style="width:${(T.i / T.rounds) * 100}%"></i></div>
        <p class="tinfo">Zahl ${T.i + 1} von ${T.rounds} · gecheckt ${T.ok}</p>
        <div class="tbtns four"><button class="tb hit" data-a="c1">1 Dart</button><button class="tb hit" data-a="c2">2 Darts</button><button class="tb hit" data-a="c3">3 Darts</button><button class="tb miss" data-a="c0">Nicht geschafft</button></div>`;
    }
    h += `<div class="actions"><button class="ghost" data-a="undo" ${undoStack.length ? '' : 'disabled'}>↶ Rückgängig</button><button class="ghost" data-a="end">Beenden</button></div>`;
    root.innerHTML = h;
  };
  root.onclick = (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'undo') { const s = undoStack.pop(); if (s) Object.assign(T, JSON.parse(s)); return render(); }
    if (a === 'end') return finish();
    snap();
    if (mode === 'atc') {
      T.darts++;
      if (a === 'hit') { T.hits++; T.log.push(T.darts); T.i++; if (T.i >= T.targets.length) return finish(); }
    }
    if (mode === 'bobs') {
      const k = +a.slice(1), n = T.targets[T.i], v = n === 25 ? 50 : 2 * n;
      T.darts += 3; T.hits += k; T.score += k ? k * v : -v; T.log.push(k);
      if (T.score <= 0) return finish();
      T.i++; if (T.i >= T.targets.length) return finish();
    }
    if (mode === 'co') {
      const k = +a.slice(1);
      T.log.push({ n: T.nums[T.i], darts: k });
      if (k) { T.ok++; T.used += k; }
      T.i++; if (T.i >= T.rounds) return finish();
    }
    render();
  };
  render();
}
