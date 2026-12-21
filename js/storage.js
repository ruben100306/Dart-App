// Central storage for player data. Every value is kept in three places:
//   1. an in-memory cache (all reads are synchronous from here),
//   2. localStorage under the old 'dartapp.*' keys (same format as before, so nothing breaks),
//   3. IndexedDB (much more space, survives a full localStorage).
// Each write bumps a revision per key in both stores; on start the newer copy wins.
// Nothing here ever deletes old data on its own.

const DB_NAME = 'dartapp', STORE = 'kv';
export const MIRRORED = ['dartapp.players', 'dartapp.history', 'dartapp.training', 'dartapp.visits', 'dartapp.lastBackup', 'dartapp.preImport'];
const REVS = 'dartapp.revs';
// big, new keys live only in IndexedDB (localStorage only as fallback without IndexedDB)
const IDB_ONLY = new Set(['dartapp.visits', 'dartapp.preImport']);
export const SCHEMA = 2;

const cache = new Map();
let db = null;
let revs = {}; // revision of the localStorage copy per key
const cur = {}; // newest revision in memory per key
const listeners = new Set();
export const onStorageProblem = (fn) => listeners.add(fn);
const problem = (kind, key, err) => { for (const fn of listeners) try { fn({ kind, key, err }); } catch {} };

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return e; } }

function openDb() {
  return new Promise((res) => {
    if (typeof indexedDB === 'undefined') return res(null);
    let done = false;
    const finish = (v) => { if (!done) { done = true; res(v); } };
    setTimeout(() => finish(null), 2500); // never block the app on a broken IndexedDB
    try {
      const rq = indexedDB.open(DB_NAME, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onsuccess = () => finish(rq.result);
      rq.onerror = () => finish(null);
      rq.onblocked = () => finish(null);
    } catch { finish(null); }
  });
}
function idbGetAll() {
  return new Promise((res) => {
    if (!db) return res(new Map());
    try {
      const out = new Map(), tx = db.transaction(STORE, 'readonly'), os = tx.objectStore(STORE);
      const rq = os.openCursor();
      rq.onsuccess = () => { const c = rq.result; if (c) { out.set(c.key, c.value); c.continue(); } else res(out); };
      rq.onerror = () => res(out);
    } catch { res(new Map()); }
  });
}
function idbPut(key, rec) {
  return new Promise((res) => {
    if (!db) return res(false);
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(rec, key);
      tx.oncomplete = () => res(true);
      tx.onerror = tx.onabort = () => res(false);
    } catch { res(false); }
  });
}

// Load everything once at start. Picks the newer copy of each key and repairs the other store.
export async function initStorage() {
  db = await openDb();
  try { revs = JSON.parse(lsGet(REVS)) || {}; } catch { revs = {}; }
  const idb = await idbGetAll();
  for (const key of MIRRORED) {
    const ls = lsGet(key), lr = revs[key] || 0;
    const ir = idb.get(key);
    cur[key] = Math.max(lr, ir?.rev || 0);
    if (ir && typeof ir.v === 'string' && (ls == null || (ir.rev || 0) > lr)) {
      cache.set(key, ir.v);
      if (ls !== ir.v && !IDB_ONLY.has(key) && lsSet(key, ir.v) === true) revs[key] = ir.rev || 0; // best effort, may be full
    } else if (ls != null) {
      cache.set(key, ls);
      if (!ir || ir.v !== ls) idbPut(key, { v: ls, rev: lr }); // first run: copy old data into IndexedDB
    }
  }
  lsSet(REVS, JSON.stringify(revs));
  if (lsGet('dartapp.schema') == null) lsSet('dartapp.schema', String(SCHEMA));
  return { idb: !!db };
}

export function getRaw(key) { return MIRRORED.includes(key) ? (cache.has(key) ? cache.get(key) : null) : lsGet(key); }
export function getJSON(key, d) { try { const v = JSON.parse(getRaw(key)); return v ?? d; } catch { return d; } }

// Write a value. Returns true if at least one durable store took it.
export function setRaw(key, str) {
  if (!MIRRORED.includes(key)) {
    const r = lsSet(key, str);
    if (r !== true) problem('quota', key, r);
    return r === true;
  }
  cache.set(key, str);
  const rev = (cur[key] = (cur[key] || 0) + 1);
  const lsOk = IDB_ONLY.has(key) && db ? null : lsSet(key, str) === true;
  const ok = lsOk !== false;
  if (lsOk) { revs[key] = rev; lsSet(REVS, JSON.stringify(revs)); }
  idbPut(key, { v: str, rev }).then((iok) => {
    if (!iok && (lsOk === null || !ok)) problem('lost', key);
    else if (!ok) problem('quota', key); // safe in IndexedDB, but localStorage is full
  });
  if (!ok && !db) problem('lost', key);
  return ok || !!db;
}
export const setJSON = (key, v) => setRaw(key, JSON.stringify(v));

// All dartapp.* keys (mirrored ones from the cache), for backups.
export function allKeys() {
  const ks = new Set(MIRRORED.filter((k) => cache.has(k)));
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('dartapp.') && k !== REVS) ks.add(k); } catch {}
  return [...ks];
}

// Ask the browser not to evict our data. Returns 'granted' | 'denied' | 'unsupported'.
export async function requestPersist() {
  try {
    if (!navigator.storage?.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'granted';
    return (await navigator.storage.persist()) ? 'granted' : 'denied';
  } catch { return 'unsupported'; }
}
export async function persistState() {
  try { return navigator.storage?.persisted ? ((await navigator.storage.persisted()) ? 'granted' : 'denied') : 'unsupported'; } catch { return 'unsupported'; }
}
export async function usage() {
  try { const e = await navigator.storage?.estimate?.(); return e || null; } catch { return null; }
}
export const hasIdb = () => !!db;
