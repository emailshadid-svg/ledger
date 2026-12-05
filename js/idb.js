// Tiny key-value store on top of IndexedDB (this device only).
let dbName = "ledger", dbp = null;

export function init(name) { dbName = name; dbp = null; }

function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction("kv", mode); const st = t.objectStore("kv"); let out;
    Promise.resolve(fn(st)).then(v => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
export const get = key => tx("readonly", st => new Promise(r => { const q = st.get(key); q.onsuccess = () => r(q.result ?? null); }));
export const set = (key, val) => tx("readwrite", st => { st.put(val, key); });
export const del = key => tx("readwrite", st => { st.delete(key); });
export async function wipe() {
  const d = await db(); d.close(); dbp = null;
  await new Promise(res => { const r = indexedDB.deleteDatabase(dbName); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}
