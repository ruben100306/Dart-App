// Data-safety test: old data loads, delete goes to trash, backup import merges and can be undone.
// Run: node tests/storage-test.mjs
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i], get length() { return mem.size; },
};
Object.defineProperty(globalThis.localStorage, 'keys', { value: () => [...mem.keys()] });
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('ok  ', m); };

// old-format data as saved by earlier versions
mem.set('dartapp.players', JSON.stringify([{ id: 'pa', name: 'Ruben', color: '#e0393b', created: 1 }, { id: 'pb', name: 'Tom', color: '#22a05a', created: 2 }]));
mem.set('dartapp.history', JSON.stringify([{ id: 'm1-0', pid: 'pa', date: 1, darts: 30, points: 500, avg: 50 }, { id: 'm2-0', pid: 'pb', date: 2, darts: 30, points: 400, avg: 40 }]));
mem.set('dartapp.training', JSON.stringify([{ pid: 'pa', mode: 'atc', score: 40, date: 3 }]));

const S = await import('../js/storage.js');
await S.initStorage();
const P = await import('../js/profiles.js');
assert(P.players().length === 2 && P.history().length === 2, 'old data is read unchanged');

P.deletePlayer('pb');
assert(P.players().length === 1 && P.deletedPlayers().length === 1, 'delete moves player to trash');
assert(P.history().length === 2, 'games of deleted player are kept');
assert(P.activeHistory().length === 1, 'deleted player is hidden from records');
P.restorePlayer('pb');
assert(P.players().length === 2, 'restore brings player back');

const backup = P.exportAll();
const b = JSON.parse(backup);
assert(b['dartapp.players'] && b['dartapp.history'] && b['dartapp.training'], 'backup has players, games, trainings');

const other = { 'dartapp.players': JSON.stringify([{ id: 'pa', name: 'Ruben' }, { id: 'pc', name: 'Anna' }]), 'dartapp.history': JSON.stringify([{ id: 'm1-0', pid: 'pa', date: 1 }, { id: 'x-0', pid: 'pc', date: 9 }]), 'dartapp.training': '[]' };
const r = P.importAll(JSON.stringify(other));
assert(r.addedP === 1 && r.addedH === 1 && P.history().length === 3 && P.players().length === 3, 'import merges without duplicates or losses');
assert(P.canUndoImport() && P.undoImport() && P.players().length === 2 && P.history().length === 2, 'import can be undone');
P.importAll(JSON.stringify(other));
P.addHistory([{ id: 'new-0', pid: 'pa', date: 10 }]);
assert(!P.canUndoImport(), 'undo is blocked once new games were saved');
P.importAll(backup);
assert(P.history().length === 4, 're-importing own backup adds nothing twice');
console.log('storage ok');
