// Everything that keeps players and stats safe: backup download/merge-import, undo import,
// trash for deleted players, backup reminder, storage warnings and persistent storage.
import { exportAll, importAll, markBackup, lastBackup, canUndoImport, undoImport, preImport, deletedPlayers, restorePlayer, purgePlayer, history } from './profiles.js';
import { onStorageProblem, requestPersist, persistState, usage, hasIdb, getJSON, setJSON } from './storage.js';

let ui = null;
const DAY = 864e5;
const fmtDay = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function initSafety(helpers) {
  ui = helpers;
  const { $ } = ui;
  $('bkExport').onclick = () => downloadBackup();
  $('bkImport').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = importAll(await f.text());
      ui.toast(`Sicherung zusammengeführt: ${r.addedP} Spieler, ${r.addedH} Spiele, ${r.addedT} Trainings neu`, 4000);
      ui.refresh();
    } catch (err) { ui.toast('Laden fehlgeschlagen: ' + err.message, 4000); }
    e.target.value = '';
  };
  let warned = false;
  onStorageProblem(({ kind }) => {
    if (warned) return; warned = true;
    const lost = kind === 'lost';
    ui.modal(`<h2>${lost ? 'Speichern fehlgeschlagen' : 'Gerätespeicher fast voll'}</h2>
      <p>${lost ? 'Der Browser hat das Speichern verweigert. Lade jetzt eine Sicherung herunter, damit nichts verloren geht.' : 'Der schnelle Speicher des Browsers ist voll. Deine Daten liegen sicher im zweiten Speicher (IndexedDB). Eine Sicherung als Datei ist trotzdem eine gute Idee.'}</p>
      <div class="actions"><button class="ghost" id="spLater">Später</button><button class="primary" id="spBk">Sicherung herunterladen</button></div>`, () => {
      $('spLater').onclick = ui.closeModal;
      $('spBk').onclick = () => { downloadBackup(); ui.closeModal(); };
    });
  });
  // ask the browser to keep our data (Chrome/Safari decide silently, Firefox asks)
  requestPersist();
}

export async function downloadBackup() {
  const data = exportAll();
  const name = `dartapp-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
  const file = typeof File !== 'undefined' ? new File([data], name, { type: 'application/json' }) : null;
  // on phones and tablets the share sheet can save straight to iCloud / Google Drive
  const touch = matchMedia?.('(pointer:coarse)').matches;
  if (touch && file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Dartapp-Sicherung' }); markBackup(); ui.refresh(); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    markBackup(); ui.refresh();
  } catch { navigator.clipboard?.writeText(data).then(() => { markBackup(); ui.toast('In Zwischenablage kopiert'); }); }
}

// Backup card + trash on the players screen
export async function renderBackupBox() {
  const { $, esc } = ui;
  const lb = lastBackup(), n = history().length;
  const ps = await persistState(), u = await usage();
  const parts = [lb ? `Letzte Sicherung: ${fmtDay(lb.date)}${n > lb.games ? ` · seitdem ${n - lb.games} neue Spiele` : ''}` : 'Noch keine Sicherung erstellt.'];
  parts.push(ps === 'granted' ? 'Dauerhafter Speicher: aktiv' : ps === 'denied' ? 'Dauerhafter Speicher: vom Browser noch nicht freigegeben (als App installieren hilft)' : '');
  if (u?.usage) parts.push(`Belegt: ${(u.usage / 1048576).toFixed(1).replace('.', ',')} MB`);
  if (!hasIdb()) parts.push('Zweitspeicher (IndexedDB) nicht verfügbar');
  $('bkInfo').textContent = parts.filter(Boolean).join(' · ');
  const pre = preImport();
  $('bkUndo').innerHTML = pre && canUndoImport() ? `<p class="hint">Sicherung geladen am ${fmtDay(pre.date)}.</p><button class="ghost" id="bkUndoBtn">Laden rückgängig machen</button>` : '';
  if ($('bkUndoBtn')) $('bkUndoBtn').onclick = () => ui.modal(`<h2>Laden rückgängig machen?</h2><p>Spieler, Spiele und Trainings gehen auf den Stand vor dem Laden zurück. Seitdem wurde nichts Neues gespeichert.</p><div class="actions"><button class="ghost" id="uiNo">Abbrechen</button><button class="primary" id="uiOk">Zurücksetzen</button></div>`, () => {
    $('uiNo').onclick = ui.closeModal;
    $('uiOk').onclick = () => { ui.closeModal(); ui.toast(undoImport() ? 'Stand vor dem Laden wiederhergestellt' : 'Nicht mehr möglich, es wurde inzwischen gespielt'); ui.refresh(); };
  });
  const del = deletedPlayers();
  $('trashBox').classList.toggle('hidden', !del.length);
  $('trashList').innerHTML = del.map((p) => {
    const games = history().filter((r) => r.pid === p.id).length;
    return `<div class="trashrow"><i class="av" style="background:${p.color}">${esc(p.name[0] || '?')}</i><div><b>${esc(p.name)}</b><small>gelöscht am ${fmtDay(p.deleted)} · ${games} Spiele</small></div>
      <button class="primary" data-restore="${p.id}">Wiederherstellen</button><button class="danger small" data-purge="${p.id}">Endgültig löschen</button></div>`;
  }).join('');
  $('trashList').onclick = (e) => {
    const r = e.target.closest('[data-restore]'), x = e.target.closest('[data-purge]');
    if (r) { restorePlayer(r.dataset.restore); ui.toast('Wiederhergestellt'); ui.refresh(); }
    if (x) {
      const p = del.find((q) => q.id === x.dataset.purge); if (!p) return;
      ui.modal(`<h2>${esc(p.name)} endgültig löschen?</h2><p>Alle Spiele und Trainings dieses Spielers sind danach weg. Tipp: Lade vorher eine Sicherung herunter.</p>
        <label class="lbl">Zum Bestätigen den Namen eintippen <input id="pgName" autocomplete="off"></label>
        <div class="actions"><button class="ghost" id="pgNo">Abbrechen</button><button class="ghost" id="pgBk">Erst sichern</button><button class="danger" id="pgOk" disabled>Endgültig löschen</button></div>`, () => {
        $('pgName').oninput = () => ($('pgOk').disabled = $('pgName').value.trim().toLowerCase() !== p.name.toLowerCase());
        $('pgNo').onclick = ui.closeModal;
        $('pgBk').onclick = () => downloadBackup();
        $('pgOk').onclick = () => { purgePlayer(p.id); ui.closeModal(); ui.toast('Endgültig gelöscht'); ui.refresh(); };
      });
    }
  };
}

// Reminder on the start screen
export function renderBackupBanner() {
  const { $ } = ui, el = $('backupBanner');
  const n = history().length, lb = lastBackup(), snooze = getJSON('dartapp.backupSnooze', 0);
  const due = lb ? (n - lb.games >= 10 || (n > lb.games && Date.now() - lb.date > 14 * DAY)) : n >= 5;
  const show = due && Date.now() > snooze;
  el.classList.toggle('hidden', !show);
  if (!show) return;
  el.innerHTML = `<span>💾 ${lb ? `${n - lb.games} neue Spiele seit der letzten Sicherung.` : `${n} Spiele gespeichert, aber noch keine Sicherung.`} Eine Datei schützt eure Statistik, falls der Browser Daten löscht.</span>
    <button class="primary" id="bnSave">Jetzt sichern</button><button class="ghost" id="bnLater">Später</button>`;
  $('bnSave').onclick = () => downloadBackup();
  $('bnLater').onclick = () => { setJSON('dartapp.backupSnooze', Date.now() + 3 * DAY); el.classList.add('hidden'); };
}
