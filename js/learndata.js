// Training data for the neural network: camera pictures of each dart plus the value that really counted.
// Kept in its own IndexedDB database ('dartapp-lern'), separate from players and statistics, so it can
// never get in the way of them. Exported as files that look like the diagnostic export.
const DB = 'dartapp-lern', STORE = 'darts';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    if (typeof indexedDB === 'undefined') return res(null);
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }); s.createIndex('exported', 'exported'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
    r.onblocked = () => res(null);
  });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db(); if (!d) return null;
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), s = t.objectStore(STORE); let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
};
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// one dart: { kind: 'match'|'training', truth: 'T20', truthPos: {x,y}|null, detected, corrected, cams: [{cam, raw, px, cal, before, after}] }
export async function addDarts(list) {
  if (!list.length) return 0;
  try { navigator.storage?.persist?.(); } catch {}
  try {
    await tx('readwrite', (s) => { for (const d of list) s.add({ ...d, t: d.t || new Date().toISOString(), exported: 0 }); });
    return list.length;
  } catch (e) { console.warn('Lerndaten nicht gespeichert', e); return 0; }
}
export async function counts() {
  try {
    return await tx('readonly', async (s) => {
      const all = await req(s.count()), open = await req(s.index('exported').count(0));
      return { all, open };
    }) || { all: 0, open: 0 };
  } catch { return { all: 0, open: 0 }; }
}
// the next batch that was not exported yet (oldest first); marks them as exported
export async function takeBatch(max = 250) {
  const out = [];
  await tx('readwrite', (s) => new Promise((res) => {
    const c = s.index('exported').openCursor(IDBKeyRange.only(0));
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur || out.length >= max) return res();
      out.push(cur.value); cur.update({ ...cur.value, exported: 1 }); cur.continue();
    };
    c.onerror = () => res();
  }));
  return out;
}
export async function deleteExported() {
  return tx('readwrite', (s) => new Promise((res) => {
    let n = 0; const c = s.index('exported').openCursor(IDBKeyRange.only(1));
    c.onsuccess = () => { const cur = c.result; if (!cur) return res(n); cur.delete(); n++; cur.continue(); };
    c.onerror = () => res(n);
  }));
}
// file in the same shape as the diagnostic export (one entry per camera view), plus the dart number
export function toFile(batch, extra = {}) {
  const darts = [];
  batch.forEach((d) => {
    for (const c of d.cams || []) darts.push({ dart: d.id, kind: d.kind, cam: c.cam, detected: d.detected, truth: d.truth, truthPos: d.truthPos || null, corrected: !!d.corrected, t: d.t, raw: c.raw, px: c.px, cal: c.cal, before: c.before, after: c.after });
    if (!d.cams?.length && d.frames) darts.push({ dart: d.id, kind: d.kind, missed: true, truth: d.truth, truthPos: d.truthPos || null, t: d.t, frames: d.frames });
  });
  return { app: 'dartapp', kind: 'lerndaten', date: new Date().toISOString(), ...extra, darts };
}
